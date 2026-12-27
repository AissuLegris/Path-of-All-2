"""Tests for the local security patch: no AI CLI is launched and no auto-approval flag remains."""

import asyncio
from pathlib import Path
from unittest.mock import patch

from app.config import Settings

AGENT_SRC = (Path(__file__).resolve().parent.parent / "app" / "agent.py").read_text(encoding="utf-8")


def test_default_provider_is_none():
    s = Settings(_env_file=None)
    assert s.cli_provider == "none"
    assert s.active_cli_bin() == ""
    assert s.fallback_cli_provider() is None


def test_none_ignores_fallback():
    s = Settings(_env_file=None, cli_provider="none", cli_fallback_provider="claude")
    assert s.fallback_cli_provider() is None


def test_no_auto_approval_flags_left():
    code_lines = [ln for ln in AGENT_SRC.splitlines() if not ln.strip().startswith("#")]
    code = "\n".join(code_lines)
    for flag in (
        '"--dangerously-skip-permissions"',
        '"--yolo"',
        '"--force"',
        '"--allow-all-tools"',
        '"--dangerously-allow-all"',
    ):
        assert flag not in code, flag


def test_none_never_spawns_a_process():
    from app import agent

    s = Settings(_env_file=None, cli_provider="none", cli_fallback_provider="claude")

    async def collect():
        return [ev async for ev in agent.stream_poe2_chat(history=[{"role": "user", "content": "hi"}])]

    with patch.object(agent, "get_settings", return_value=s), patch(
        "asyncio.create_subprocess_exec"
    ) as spawn:
        events = asyncio.run(collect())
        reply = asyncio.run(agent.run_cli_oneshot("translate this"))
    spawn.assert_not_called()
    assert events and events[0]["type"] == "error"
    assert "désactivé" in events[0]["message"]
    assert reply is None
