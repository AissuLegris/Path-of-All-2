"""LOCAL PATCH: native AI - the chat without any AI agent CLI.

Path of Assistant calls an OpenAI-compatible chat API itself:

* ``gemini_api``: Google's Gemini API with a free key from Google AI Studio
  (https://generativelanguage.googleapis.com/v1beta/openai/).
* ``local_api``: a model running on the player's own machine (llama.cpp ``llama-server``,
  Ollama, LM Studio...), on any OpenAI-compatible ``/v1`` address.

The model never gets a shell, files or the internet. It can only ask for the functions listed in
``TOOLS``: this module runs them in-process (passive tree, PoE 2 wiki, PoB2 gems, trade search
links) and gives back their JSON. Nothing a model writes is ever executed.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections.abc import AsyncGenerator
from typing import Any

import httpx

from app.config import get_settings

logger = logging.getLogger(__name__)

NATIVE_PROVIDERS = ("gemini_api", "local_api")
# SECURITY PATCH: an agent CLI (a program with a shell: agy, codex, claude, opencode...) is never
# started. Only the test suite turns this on, to test the upstream chat logic with fake CLIs.
AGENT_CLIS_ALLOWED = False
GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"
LOCAL_BASE_URL = "http://127.0.0.1:8080/v1"
MAX_TOOL_ROUNDS = 8
MAX_TOOL_RESULT_CHARS = 12000
_MODELS_CACHE_S = 300.0
_models_cache: dict[str, tuple[float, list[str]]] = {}

NATIVE_TOOL_NOTE = """## Your PoE 2 tools (functions)
You can call the functions given to you: `tree_search`, `tree_path`, `tree_nearby` (passive tree),
`wiki_search`, `wiki_page`, `wiki_items`, `wiki_skills` (poe2wiki.net), `gems` (every gem with its exact
effect, from Path of Building 2), `pob_build` (raw parts of the loaded PoB2 build), `trade_link` and
`trade_price` (pathofexile.com/trade2). Call them instead of guessing; you may call several in a row.
For `tree_path` / `tree_nearby` pass the `Allocated node ids` line of the LOADED BUILD CONTEXT as
`allocated`. Write trade filters and mod text in English PoE 2 terms. Copy a `url` from a tool result
character for character, never write a trade link yourself. You have no other tool: no shell, no files,
no web search."""


def is_native(provider: str | None) -> bool:
    return provider in NATIVE_PROVIDERS


def endpoint(provider: str) -> tuple[str, str]:
    """``(base_url, api_key)`` of a native provider."""
    settings = get_settings()
    if provider == "gemini_api":
        return (settings.gemini_api_base or GEMINI_BASE_URL).rstrip("/"), settings.gemini_api_key.strip()
    return (settings.local_ai_url or LOCAL_BASE_URL).rstrip("/"), settings.local_ai_key.strip()


def is_configured(provider: str) -> bool:
    """Gemini needs its key; a local server only needs its address (the default one counts)."""
    if provider == "gemini_api":
        return bool(get_settings().gemini_api_key.strip())
    return provider == "local_api"


def _headers(api_key: str) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    return headers


def _pick_default_model(provider: str, models: list[str]) -> str:
    """The model to use when none is chosen: Gemini's newest "flash" (not "lite"), else the first."""
    if provider == "gemini_api":
        flash = [m for m in models if "flash" in m and "lite" not in m and "image" not in m and "tts" not in m]
        if flash:
            return _gemini_preference(flash)[0]
    return models[0] if models else ""


def _gemini_preference(models: list[str]) -> list[str]:
    """Best first: stable before preview/experimental (previews are the first to be overloaded),
    then the newest version, then "flash" before "flash-lite"."""

    def key(name: str) -> tuple[int, float, int]:
        m = re.search(r"gemini-(\d+(?:\.\d+)?)", name)
        stable = 0 if ("preview" in name or "exp" in name) else 1
        return (stable, float(m.group(1)) if m else 0.0, 0 if "lite" in name else 1)

    return sorted(models, key=key, reverse=True)


async def fallback_models(provider: str, model: str) -> list[str]:
    """Other text models to try when ``model`` is overloaded (Gemini only, best first)."""
    if provider != "gemini_api":
        return []
    usable = [
        m for m in await list_models(provider)
        if m.startswith("gemini") and "flash" in m and m != model
        and not any(x in m for x in ("image", "tts", "audio", "live", "embedding", "thinking"))
    ]
    return _gemini_preference(usable)[:3]


async def list_models(provider: str, timeout: float = 15.0) -> list[str]:
    """Model ids the server offers (cached 5 minutes); empty when it cannot be reached."""
    now = time.monotonic()
    cached = _models_cache.get(provider)
    if cached and now - cached[0] < _MODELS_CACHE_S:
        return list(cached[1])
    base, key = endpoint(provider)
    if provider == "gemini_api" and not key:
        return []
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            res = await client.get(f"{base}/models", headers=_headers(key))
            res.raise_for_status()
            data = res.json()
    except Exception as exc:  # noqa: BLE001 - a missing server just means no list
        logger.info("Could not list %s models: %s", provider, exc)
        return []
    models = []
    for entry in data.get("data") or []:
        mid = str(entry.get("id") or "").strip()
        if mid:
            models.append(mid.removeprefix("models/"))
    _models_cache[provider] = (now, models)
    return models


async def resolve_model(provider: str, model: str | None) -> str:
    if model:
        return model
    configured = get_settings().gemini_api_model if provider == "gemini_api" else get_settings().local_ai_model
    if configured:
        return configured
    return _pick_default_model(provider, await list_models(provider))


# --------------------------------------------------------------------------- tools
def _fn(name: str, description: str, properties: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {"type": "object", "properties": properties, "required": required or []},
        },
    }


_S = {"type": "string"}
_I = {"type": "integer"}
_N = {"type": "number"}
_TRADE_PROPS: dict[str, Any] = {
    "category": {"type": "string", "description": "e.g. 'ring', 'boots', 'Two-Handed Sword', 'Talisman'"},
    "rarity": {"type": "string", "enum": ["normal", "magic", "rare", "unique", "nonunique"]},
    "item_name": {"type": "string", "description": "Unique name or exact base type"},
    "stats": {
        "type": "array",
        "items": {"type": "string"},
        "description": "Exact English mod lines, the number is the minimum ('+80 to maximum Life'). "
        "Prefix 'pseudo:' for totals ('pseudo:+60 total maximum Life').",
    },
    "min_pdps": _N, "min_dps": _N, "min_armour": _N, "min_evasion": _N, "min_energy_shield": _N, "min_spirit": _N,
    "max_level": {"type": "integer", "description": "Max required character level"},
    "max_price": _N,
    "price_currency": {"type": "string", "description": "exalted (default), divine, chaos..."},
    "status": {"type": "string", "enum": ["available", "securable", "onlineleague", "online", "any"]},
}

TOOLS: list[dict[str, Any]] = [
    _fn("tree_search", "Search the PoE 2 passive tree nodes by words (name or stats).",
        {"query": _S, "type": {"type": "string", "enum": ["all", "keystone", "notable", "ascendancy", "small"]},
         "class_origin": _S, "ascendancy": _S, "limit": _I}, ["query"]),
    _fn("tree_path", "Shortest route from the character's allocated tree to target nodes: new points and the ordered path.",
        {"allocated": {"type": "string", "description": "The 'Allocated node ids' line of the build context"},
         "start": {"type": "string", "description": "Class or node to start from, only without a loaded build"},
         "targets": {"type": "array", "items": {"type": "string"}}, "class_name": _S, "ascendancy": _S}, ["targets"]),
    _fn("tree_nearby", "Keystones and notables not yet allocated, nearest first, with the new points each needs.",
        {"allocated": _S, "anchor": _S, "max_distance": _I, "stat_filter": _S, "limit": _I, "class_name": _S,
         "ascendancy": _S}),
    _fn("wiki_search", "Search poe2wiki.net.", {"query": _S, "limit": _I}, ["query"]),
    _fn("wiki_page", "Read one poe2wiki.net page by its exact title.", {"title": _S}, ["title"]),
    _fn("wiki_items", "poe2wiki.net item database.", {"name": _S, "item_class": _S, "rarity": _S, "stat": _S, "limit": _I}),
    _fn("wiki_skills", "poe2wiki.net active skill database.", {"name": _S, "weapon": _S, "stat": _S, "limit": _I}),
    _fn("gems", "Skill and support gems with their exact effect, from Path of Building 2. "
        "for_skill lists only the supports that fit that skill.",
        {"name": _S, "for_skill": _S, "query": _S, "type": {"type": "string", "enum": ["all", "skill", "support"]}, "limit": _I}),
    _fn("pob_build", "Raw part of the loaded PoB2 build (Items, Skills, Tree, Config, Build).",
        {"id": {"type": "string", "description": "PoB2 build id from the build context"}, "section": _S}, ["id"]),
    _fn("trade_link", "Ready pathofexile.com/trade2 search URL with these filters.", _TRADE_PROPS),
    _fn("trade_price", "Live price check on the trade site (opt-in, may answer price_check_disabled).", _TRADE_PROPS),
]


def _node_ids(raw: Any) -> list[str]:
    if isinstance(raw, list):
        raw = ",".join(str(x) for x in raw)
    return [part for part in re.split(r"[,;\s]+", str(raw or "")) if part]


def _trade_spec(args: dict[str, Any]) -> dict[str, Any]:
    from app.tools.trade import STAT_TYPE_ALIASES, STAT_TYPES

    spec = {k: v for k, v in args.items() if k in _TRADE_PROPS and v not in (None, "", [])}
    stats = []
    for raw in spec.pop("stats", []) or []:
        prefix, sep, rest = str(raw).partition(":")
        key = prefix.strip().lower()
        if sep and rest.strip() and (key in STAT_TYPES or key in STAT_TYPE_ALIASES):
            stats.append({"text": rest.strip(), "type": key})
        else:
            stats.append(str(raw))
    if stats:
        spec["stats"] = stats
    return spec


async def execute_tool(name: str, args: dict[str, Any]) -> Any:
    """Run one allow-listed function. Unknown names are refused; nothing else can run."""
    from app.passive_tree import get_passive_tree

    if name == "tree_search":
        return get_passive_tree().search_nodes(
            query=args.get("query"), node_type=args.get("type") or "all", class_origin=args.get("class_origin"),
            ascendancy=args.get("ascendancy"), limit=int(args.get("limit") or 12),
        )
    if name == "tree_path":
        allocated = _node_ids(args.get("allocated"))
        targets = [str(t) for t in args.get("targets") or []]
        if allocated:
            return get_passive_tree().plan_from_allocated(
                allocated, targets, class_name=args.get("class_name"), ascendancy=args.get("ascendancy")
            )
        if args.get("start"):
            return get_passive_tree().for_character(args.get("class_name") or "", args.get("ascendancy") or "").plan_path(
                start=args["start"], targets=targets
            )
        return {"error": "Give allocated (the character's node ids) or start."}
    if name == "tree_nearby":
        allocated = _node_ids(args.get("allocated"))
        common = {"max_distance": int(args.get("max_distance") or 8), "stat_filter": args.get("stat_filter"),
                  "limit": int(args.get("limit") or 12)}
        if allocated:
            return get_passive_tree().find_nearby_unallocated(
                allocated, class_name=args.get("class_name"), ascendancy=args.get("ascendancy"), **common
            )
        if args.get("anchor"):
            return get_passive_tree().for_character(args.get("class_name") or "", args.get("ascendancy") or "").find_nearby_notables(
                anchor=args["anchor"], **common
            )
        return {"error": "Give allocated (the character's node ids) or anchor."}
    if name in ("wiki_search", "wiki_page", "wiki_items", "wiki_skills"):
        from app.tools import wiki

        if name == "wiki_search":
            return await wiki.search_poe2_wiki(str(args.get("query") or ""), limit=int(args.get("limit") or 5))
        if name == "wiki_page":
            return await wiki.get_poe2_wiki_page(str(args.get("title") or ""))
        if name == "wiki_items":
            return await wiki.query_poe2_items(
                name=args.get("name"), item_class=args.get("item_class"), rarity=args.get("rarity"),
                stat_contains=args.get("stat"), limit=int(args.get("limit") or 8),
            )
        return await wiki.query_poe2_skills(
            name=args.get("name"), item_class_restriction=args.get("weapon"), stat_contains=args.get("stat"),
            limit=int(args.get("limit") or 8),
        )
    if name == "gems":
        from app.pob_gems import search_gems

        return await asyncio.to_thread(
            search_gems, args.get("name"), args.get("for_skill"), args.get("query"), args.get("type") or "all",
            max(1, int(args.get("limit") or 40)),
        )
    if name == "pob_build":
        from app.pob_details import build_section

        return await asyncio.to_thread(build_section, str(args.get("id") or ""), args.get("section"))
    if name == "trade_link":
        from app.tools.trade import build_trade_search_link

        return await build_trade_search_link(_trade_spec(args))
    if name == "trade_price":
        from app.tools.trade_price import price_check

        return await price_check(_trade_spec(args))
    return {"error": f"Unknown function '{name}'."}


def _tool_result_text(result: Any) -> str:
    text = json.dumps(result, ensure_ascii=False, default=str)
    if len(text) > MAX_TOOL_RESULT_CHARS:
        text = text[:MAX_TOOL_RESULT_CHARS] + "... (truncated)"
    return text


_TOOL_LABELS = {
    "tree_search": "Recherche dans l'arbre passif",
    "tree_path": "Calcul du chemin dans l'arbre",
    "tree_nearby": "Nœuds proches dans l'arbre",
    "wiki_search": "Recherche sur poe2wiki.net",
    "wiki_page": "Lecture du wiki",
    "wiki_items": "Base d'objets du wiki",
    "wiki_skills": "Base de compétences du wiki",
    "gems": "Gemmes de Path of Building 2",
    "pob_build": "Lecture du build PoB2",
    "trade_link": "Lien de recherche trade",
    "trade_price": "Prix sur le site de trade",
}


# --------------------------------------------------------------------------- chat
class NativeAIError(Exception):
    pass


class OverloadedError(NativeAIError):
    """The model is busy (HTTP 5xx after the retries): another model may answer."""


class SlowModelError(OverloadedError):
    """No answer within the timeout: like an overload, another model may answer faster."""


class EffortRefused(NativeAIError):
    """The server does not accept ``reasoning_effort``: the request is sent again without it."""


RETRY_STATUSES = (500, 502, 503, 504)
GEMINI_CALL_TIMEOUT_S = 60.0
TURN_BUDGET_FACTOR = 3  # a turn may take up to 3 request timeouts (6 min with CLI_TIMEOUT_SECONDS=120)
FINAL_ANSWER_NUDGE = (
    "Time is up for function calls: answer the question now with the information you already have."
)


def _reasoning_effort(provider: str) -> str:
    """Gemini thinks before answering; "low" keeps a chat turn quick (GEMINI_REASONING_EFFORT)."""
    if provider != "gemini_api":
        return ""
    return (getattr(get_settings(), "gemini_reasoning_effort", "low") or "").strip()

RETRY_DELAYS_S = (2.0, 5.0)


async def _post_chat(provider: str, payload: dict[str, Any], timeout_seconds: float) -> dict[str, Any]:
    base, key = endpoint(provider)
    if provider == "gemini_api" and not key:
        raise NativeAIError("GEMINI_API_KEY is missing: add your free Google AI Studio key in backend/.env.")
    for attempt in range(len(RETRY_DELAYS_S) + 1):
        try:
            async with httpx.AsyncClient(timeout=timeout_seconds) as client:
                res = await client.post(f"{base}/chat/completions", headers=_headers(key), json=payload)
        except httpx.TimeoutException as exc:
            raise SlowModelError(
                f"L'IA n'a pas répondu en {int(timeout_seconds)} s (modèle {payload.get('model')}). "
                "Google est sans doute saturé : réessaie plus tard, ou choisis un modèle « lite » dans les Paramètres."
            ) from exc
        except httpx.HTTPError as exc:
            where = "the Gemini API" if provider == "gemini_api" else f"the local AI server at {base}"
            raise NativeAIError(f"Could not reach {where}: {exc}") from exc
        # 500/502/503/504: the server is busy for a moment ("high demand"), wait and send again
        if res.status_code not in RETRY_STATUSES or attempt == len(RETRY_DELAYS_S):
            break
        logger.info("%s answered %s, retrying in %ss", provider, res.status_code, RETRY_DELAYS_S[attempt])
        await asyncio.sleep(RETRY_DELAYS_S[attempt])
    if res.status_code in RETRY_STATUSES:
        raise OverloadedError(
            f"Le modèle {payload.get('model')} est surchargé chez "
            f"{'Google' if provider == 'gemini_api' else 'le serveur local'} (erreur {res.status_code}), "
            f"réessaie dans un moment. Détail : {res.text[:200]}"
        )
    if res.status_code == 400 and "reasoning" in res.text.lower() and "reasoning_effort" in payload:
        raise EffortRefused(res.text[:200])
    if res.status_code == 429:
        raise NativeAIError(f"Rate limit / quota exceeded (429): {res.text[:300]}")
    if res.status_code >= 400:
        raise NativeAIError(f"AI server error {res.status_code}: {res.text[:300]}")
    try:
        return res.json()
    except ValueError as exc:
        raise NativeAIError("The AI server sent an answer that is not JSON.") from exc


async def run_native_turn(
    provider: str,
    model: str,
    prompt: str,
    timeout_seconds: int,
    use_tools: bool = True,
) -> AsyncGenerator[dict[str, Any], None]:
    """One chat turn in the event protocol of the CLI runners (token, status, _turn_result, _turn_error)."""
    try:
        model = await resolve_model(provider, model)
        if not model:
            raise NativeAIError(
                "No AI model found: set GEMINI_API_MODEL / LOCAL_AI_MODEL in backend/.env, "
                "or check that the server is running."
            )
        messages: list[dict[str, Any]] = [{"role": "user", "content": prompt}]
        if use_tools and NATIVE_TOOL_NOTE not in prompt:
            messages.insert(0, {"role": "system", "content": NATIVE_TOOL_NOTE})
        usage = {"input_tokens": 0, "output_tokens": 0}
        spare_models: list[str] | None = None  # other models, looked up on the first overload
        # Each request gets the full timeout; past the turn budget the AI must answer with what it has.
        started = time.monotonic()
        budget = float(max(30, timeout_seconds)) * TURN_BUDGET_FACTOR
        # A Gemini Flash answer normally takes seconds: past GEMINI_CALL_TIMEOUT_S another model is tried.
        # A local model on a home GPU can be slow, it keeps the whole timeout.
        per_call = float(max(30, timeout_seconds))
        if provider == "gemini_api":
            per_call = min(per_call, GEMINI_CALL_TIMEOUT_S)
        logger.info("%s turn with %s: prompt of %d characters", provider, model, len(prompt))
        effort = _reasoning_effort(provider)
        for _round in range(MAX_TOOL_ROUNDS + 1):
            payload: dict[str, Any] = {"model": model, "messages": messages, "temperature": 0.3}
            if effort:
                payload["reasoning_effort"] = effort
            elapsed = time.monotonic() - started
            last_round = _round >= MAX_TOOL_ROUNDS or elapsed > budget - per_call
            if use_tools and not last_round:
                payload["tools"] = TOOLS
                payload["tool_choice"] = "auto"
            elif use_tools:
                messages.append({"role": "user", "content": FINAL_ANSWER_NUDGE})
            t0 = time.monotonic()
            while True:
                try:
                    data = await _post_chat(provider, payload, per_call)
                    break
                except EffortRefused:
                    effort = ""
                    payload.pop("reasoning_effort", None)
                except OverloadedError:
                    if spare_models is None:
                        spare_models = await fallback_models(provider, model)
                    if not spare_models:
                        raise
                    model = spare_models.pop(0)
                    payload["model"] = model
                    yield {"type": "status", "tool": "model", "label": f"Modèle lent ou surchargé, essai avec {model}..."}
            logger.info(
                "%s round %d answered in %.1fs (%s prompt tokens)",
                provider, _round + 1, time.monotonic() - t0, (data.get("usage") or {}).get("prompt_tokens", "?"),
            )
            u = data.get("usage") or {}
            usage["input_tokens"] += int(u.get("prompt_tokens") or 0)
            usage["output_tokens"] += int(u.get("completion_tokens") or 0)
            choice = (data.get("choices") or [{}])[0]
            message = choice.get("message") or {}
            calls = message.get("tool_calls") or []
            if not calls:
                text = str(message.get("content") or "").strip()
                if not text:
                    raise NativeAIError("The AI returned an empty answer.")
                yield {"type": "token", "text": text}
                yield {
                    "type": "_turn_result",
                    "response": text,
                    "usage": usage,
                    "streamed_any_delta": True,
                    "conversation_id": "",
                }
                return
            # The assistant message goes back as it came (Gemini 3 needs its thought signatures)
            messages.append({k: v for k, v in message.items() if v is not None})
            for call in calls:
                fn = call.get("function") or {}
                name = str(fn.get("name") or "")
                try:
                    args = json.loads(fn.get("arguments") or "{}")
                    if not isinstance(args, dict):
                        args = {}
                except ValueError:
                    args = {}
                yield {"type": "status", "tool": name, "label": _TOOL_LABELS.get(name, name) + "..."}
                try:
                    result = await execute_tool(name, args)
                except Exception as exc:  # noqa: BLE001 - the model gets the error and can try again
                    logger.info("Native AI tool %s failed: %s", name, exc)
                    result = {"error": f"{type(exc).__name__}: {exc}"}
                messages.append(
                    {"role": "tool", "tool_call_id": call.get("id") or name, "name": name, "content": _tool_result_text(result)}
                )
        raise NativeAIError("L'IA a enchaîné les fonctions sans donner de réponse.")
    except NativeAIError as exc:
        yield {"type": "_turn_error", "message": str(exc), "streamed_any_delta": False}
    except Exception as exc:  # noqa: BLE001
        logger.warning("Native AI turn failed", exc_info=True)
        yield {"type": "_turn_error", "message": f"AI error: {exc}", "streamed_any_delta": False}
