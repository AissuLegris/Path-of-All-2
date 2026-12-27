"""Diagnostic of the native AI (Gemini API / local server): how long each kind of request takes.

Run from the backend folder: ``.venv\\Scripts\\python.exe scripts\\diagnostic_ia.py``
(or double-click ``diagnostic-ia.vbs``). The API key is read like the app does and never printed.
"""

from __future__ import annotations

import asyncio
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx  # noqa: E402

from app import native_ai  # noqa: E402
from app.app_settings import apply_saved_cli_choices  # noqa: E402
from app.config import get_settings  # noqa: E402

TIMEOUT_S = 150.0


def short(text: str, n: int = 160) -> str:
    return " ".join(str(text).split())[:n]


async def ask(provider: str, model: str, *, tools: bool, effort: str | None, question: str) -> str:
    base, key = native_ai.endpoint(provider)
    payload: dict = {"model": model, "messages": [{"role": "user", "content": question}], "temperature": 0.3}
    if tools:
        payload["tools"] = native_ai.TOOLS
        payload["tool_choice"] = "auto"
    if effort:
        payload["reasoning_effort"] = effort
    t0 = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_S) as client:
            res = await client.post(f"{base}/chat/completions", headers=native_ai._headers(key), json=payload)
    except httpx.TimeoutException:
        return f"PAS DE REPONSE apres {TIMEOUT_S:.0f} s"
    except httpx.HTTPError as exc:
        return f"ERREUR RESEAU apres {time.monotonic() - t0:.1f} s : {short(exc)}"
    dt = time.monotonic() - t0
    if res.status_code != 200:
        return f"HTTP {res.status_code} en {dt:.1f} s : {short(res.text)}"
    data = res.json()
    msg = ((data.get("choices") or [{}])[0].get("message")) or {}
    usage = data.get("usage") or {}
    calls = [c.get("function", {}).get("name") for c in msg.get("tool_calls") or []]
    what = f"appel de fonction {calls}" if calls else f"texte : {short(msg.get('content') or '', 80)}"
    return f"OK en {dt:.1f} s ({usage.get('prompt_tokens', '?')} jetons lus, {usage.get('completion_tokens', '?')} ecrits) - {what}"


async def main() -> None:
    apply_saved_cli_choices()
    s = get_settings()
    providers = [p for p in (s.cli_provider, s.fallback_cli_provider() or "") if native_ai.is_native(p)]
    print(f"IA principale : {s.cli_provider} | secours : {s.fallback_cli_provider() or 'aucune'}")
    if not providers:
        print("Aucune IA native choisie (Parametres > Gemini ou IA locale).")
        return
    for provider in providers:
        print(f"\n=== {provider} ===")
        if provider == "gemini_api":
            print(f"Cle Gemini : {'presente' if s.gemini_api_key.strip() else 'ABSENTE'}")
        t0 = time.monotonic()
        models = await native_ai.list_models(provider)
        print(f"Liste des modeles : {len(models)} en {time.monotonic() - t0:.1f} s")
        print("  " + ", ".join(m for m in models if "gemini" in m or provider == "local_api")[:900])
        chosen = await native_ai.resolve_model(provider, s.selected_models.get(provider) or "")
        others = [m for m in await native_ai.fallback_models(provider, chosen) if "lite" in m][:1]
        effort = native_ai._reasoning_effort(provider) or None
        for model in [chosen, *others]:
            print(f"\n-- modele {model} --")
            print("1. Question simple, sans fonctions, reflexion", effort or "par defaut", ":")
            print("   " + await ask(provider, model, tools=False, effort=effort, question="Reponds juste : OK"))
            print("2. Avec les 11 fonctions de l'appli :")
            print("   " + await ask(
                provider, model, tools=True, effort=effort,
                question="Trouve le passif notable Ricochet de l'arbre passif de PoE 2 avec tree_search.",
            ))
            if provider == "gemini_api" and model == chosen:
                print("3. Question simple, reflexion par defaut (sans reglage) :")
                print("   " + await ask(provider, model, tools=False, effort=None, question="Reponds juste : OK"))


if __name__ == "__main__":
    asyncio.run(main())
