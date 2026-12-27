"""LOCAL PATCH: native AI (Gemini API / local OpenAI-compatible server) with allow-listed app functions."""

import asyncio
import json

import pytest

from app import agent, native_ai
from app.config import Settings


@pytest.fixture
def cfg(monkeypatch):
    settings = Settings(_env_file=None, cli_provider="gemini_api", gemini_api_key="k", gemini_api_model="gemini-test")
    monkeypatch.setattr(native_ai, "get_settings", lambda: settings)
    monkeypatch.setattr(agent, "get_settings", lambda: settings)
    monkeypatch.setattr(native_ai, "AGENT_CLIS_ALLOWED", False)
    return settings


def _collect(gen):
    async def run():
        return [ev async for ev in gen]

    return asyncio.run(run())


def test_unknown_function_is_refused():
    result = asyncio.run(native_ai.execute_tool("shell", {"cmd": "dir"}))
    assert result == {"error": "Unknown function 'shell'."}


def test_only_app_functions_are_offered():
    names = {t["function"]["name"] for t in native_ai.TOOLS}
    assert names == {
        "tree_search", "tree_path", "tree_nearby", "wiki_search", "wiki_page", "wiki_items",
        "wiki_skills", "gems", "pob_build", "trade_link", "trade_price",
    }


def test_default_gemini_model_is_newest_flash_not_lite():
    models = ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3-flash-preview", "embedding-001"]
    assert native_ai._pick_default_model("gemini_api", models) == "gemini-2.5-flash"
    assert native_ai._pick_default_model("local_api", ["qwen", "llama"]) == "qwen"


def test_trade_spec_reads_stat_type_prefixes():
    spec = native_ai._trade_spec({"stats": ["explicit:+# to maximum Life", "fire resistance"], "evil": 1})
    assert spec["stats"][0] == {"text": "+# to maximum Life", "type": "explicit"}
    assert spec["stats"][1] == "fire resistance"
    assert "evil" not in spec


def test_agent_clis_are_never_planned(cfg, monkeypatch):
    monkeypatch.setattr(agent.shutil, "which", lambda name: f"C:/bin/{name}.exe")
    cfg.cli_provider = "claude"
    cfg.cli_fallback_provider = "codex"
    attempts, _ = agent._plan_cli_attempts("", "fast", "wiki_only")
    assert attempts == []
    cfg.cli_provider = "gemini_api"
    cfg.cli_fallback_provider = "local_api"
    attempts, _ = agent._plan_cli_attempts("", "fast", "wiki_only")
    assert [a["provider"] for a in attempts] == ["gemini_api", "local_api"]
    assert all(a["bin_path"] == "native" for a in attempts)


def test_gemini_without_key_is_not_planned(cfg):
    cfg.gemini_api_key = ""
    cfg.cli_fallback_provider = ""
    attempts, _ = agent._plan_cli_attempts("", "fast", "wiki_only")
    assert attempts == []


def test_cli_runner_refuses_to_start_a_program(cfg):
    events = _collect(agent._run_cli_turn("claude", "C:/bin/claude.exe", "", "hi", 10, None))
    assert events and events[0]["type"] == "_turn_error"


def test_native_turn_calls_a_function_then_answers(cfg, monkeypatch):
    replies = [
        {"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": [
            {"id": "c1", "type": "function", "function": {"name": "gems", "arguments": json.dumps({"query": "Rampage"})}}
        ]}}], "usage": {"prompt_tokens": 10, "completion_tokens": 2}},
        {"choices": [{"message": {"role": "assistant", "content": "Prends Rampage."}}], "usage": {"prompt_tokens": 20, "completion_tokens": 3}},
    ]
    sent = []

    async def fake_post(provider, payload, timeout):
        sent.append(json.loads(json.dumps(payload)))
        return replies[len(sent) - 1]

    async def fake_tool(name, args):
        assert name == "gems" and args == {"query": "Rampage"}
        return {"gems": ["Rampage"]}

    monkeypatch.setattr(native_ai, "_post_chat", fake_post)
    monkeypatch.setattr(native_ai, "execute_tool", fake_tool)
    events = _collect(native_ai.run_native_turn("gemini_api", "", "Quelle gemme ?", 30))
    kinds = [e["type"] for e in events]
    assert kinds == ["status", "token", "_turn_result"]
    assert events[-1]["response"] == "Prends Rampage."
    assert events[-1]["usage"] == {"input_tokens": 30, "output_tokens": 5}
    assert sent[0]["model"] == "gemini-test" and sent[0]["tools"]
    assert sent[1]["messages"][-1]["role"] == "tool" and "Rampage" in sent[1]["messages"][-1]["content"]


def test_quota_error_is_reported_as_quota(cfg, monkeypatch):
    async def fake_post(provider, payload, timeout):
        raise native_ai.NativeAIError("Rate limit / quota exceeded (429): RESOURCE_EXHAUSTED")

    monkeypatch.setattr(native_ai, "_post_chat", fake_post)
    events = _collect(native_ai.run_native_turn("gemini_api", "", "x", 30))
    assert events[-1]["type"] == "_turn_error"
    assert agent._is_quota_error(events[-1]["message"])


def test_native_system_prompt_offers_functions_not_a_shell():
    prompt = agent._build_system_prompt("wiki_only", "gemini_api")
    assert "## Your PoE 2 tools (functions)" in prompt
    assert "poe2_tool" not in prompt and "NEVER modify" not in prompt


def test_an_overloaded_model_is_replaced_by_another_flash(cfg, monkeypatch):
    """Gemini 503 "high demand": after the retries, the turn goes on with another model."""
    cfg.gemini_api_model = ""
    tried = []

    async def fake_models(provider, timeout=15.0):
        return ["gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"]

    async def fake_post(provider, payload, timeout):
        tried.append(payload["model"])
        if payload["model"] == "gemini-2.5-flash":
            raise native_ai.OverloadedError("Le modèle est surchargé (erreur 503)")
        return {"choices": [{"message": {"role": "assistant", "content": "ok"}}]}

    monkeypatch.setattr(native_ai, "list_models", fake_models)
    monkeypatch.setattr(native_ai, "_post_chat", fake_post)
    events = _collect(native_ai.run_native_turn("gemini_api", "", "x", 30))
    assert tried == ["gemini-2.5-flash", "gemini-2.5-flash-lite"]
    assert events[-1]["type"] == "_turn_result" and events[-1]["response"] == "ok"


def test_stable_models_come_before_previews():
    models = ["gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.5-flash-lite"]
    assert native_ai._pick_default_model("gemini_api", models) == "gemini-2.5-flash"


def test_past_the_turn_budget_the_ai_must_answer_without_functions(cfg, monkeypatch):
    sent = []

    async def fake_post(provider, payload, timeout):
        sent.append(json.loads(json.dumps(payload)))
        assert timeout >= 30  # every request gets the full timeout
        return {"choices": [{"message": {"role": "assistant", "content": "réponse"}}]}

    monkeypatch.setattr(native_ai, "_post_chat", fake_post)
    monkeypatch.setattr(native_ai, "TURN_BUDGET_FACTOR", 0)
    events = _collect(native_ai.run_native_turn("gemini_api", "", "x", 120))
    assert events[-1]["response"] == "réponse"
    assert "tools" not in sent[0]
    assert sent[0]["messages"][-1]["content"] == native_ai.FINAL_ANSWER_NUDGE
    assert sent[0]["reasoning_effort"] == "low"


def test_a_server_refusing_reasoning_effort_gets_the_request_without_it(cfg, monkeypatch):
    sent = []

    async def fake_post(provider, payload, timeout):
        sent.append(dict(payload))
        if "reasoning_effort" in payload:
            raise native_ai.EffortRefused("unknown field reasoning_effort")
        return {"choices": [{"message": {"role": "assistant", "content": "ok"}}]}

    monkeypatch.setattr(native_ai, "_post_chat", fake_post)
    events = _collect(native_ai.run_native_turn("gemini_api", "", "x", 120))
    assert events[-1]["response"] == "ok" and len(sent) == 2 and "reasoning_effort" not in sent[1]


def test_a_model_that_does_not_answer_in_time_is_replaced(cfg, monkeypatch):
    cfg.gemini_api_model = ""
    tried = []

    async def fake_models(provider, timeout=15.0):
        return ["gemini-3.8-flash", "gemini-3.8-flash-lite"]

    async def fake_post(provider, payload, timeout):
        tried.append((payload["model"], timeout))
        if payload["model"] == "gemini-3.8-flash":
            raise native_ai.SlowModelError("pas de réponse en 60 s")
        return {"choices": [{"message": {"role": "assistant", "content": "ok"}}]}

    monkeypatch.setattr(native_ai, "list_models", fake_models)
    monkeypatch.setattr(native_ai, "_post_chat", fake_post)
    events = _collect(native_ai.run_native_turn("gemini_api", "", "x", 120))
    assert tried == [("gemini-3.8-flash", 60.0), ("gemini-3.8-flash-lite", 60.0)]
    assert events[-1]["response"] == "ok"
