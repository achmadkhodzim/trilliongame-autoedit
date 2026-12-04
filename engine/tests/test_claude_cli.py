import json
import subprocess

import pytest

from autoeditaff import claude_cli, retakes
from autoeditaff.llm import LLMError
from autoeditaff.pipeline import retakes_llm

SCHEMA = {"type": "object", "properties": {"drop": {"type": "array"}}, "required": ["drop"]}


def _run(out: dict, seen: list | None = None):
    def run(cmd, **kw):
        if seen is not None:
            seen.append((cmd, kw))
        return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(out), stderr="")
    return run


def test_structured_answer_and_a_bare_call():
    seen = []
    res = claude_cli.chat_json({"bin": "claude", "model": "sonnet"}, "sys", "the clauses",
                               SCHEMA, run=_run({"is_error": False, "result": "",
                                                 "structured_output": {"drop": [1]}}, seen))
    assert res == {"drop": [1]}
    cmd, kw = seen[0]
    assert kw["input"] == "the clauses"
    assert cmd[cmd.index("--model") + 1] == "sonnet"
    assert cmd[cmd.index("--tools") + 1] == ""          # no tools, a plain question
    assert "--no-session-persistence" in cmd
    assert json.loads(cmd[cmd.index("--json-schema") + 1]) == SCHEMA


def test_the_host_sessions_claude_settings_are_not_passed_on(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "http://host-proxy")
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "x")
    monkeypatch.setenv("PATH_KEEP_ME", "1")
    env = claude_cli.clean_env()
    assert "ANTHROPIC_BASE_URL" not in env and "CLAUDE_CODE_SESSION_ID" not in env
    assert env["PATH_KEEP_ME"] == "1"


def test_not_logged_in_is_an_llm_error():
    with pytest.raises(LLMError, match="Not logged in"):
        claude_cli.chat_json({"bin": "claude"}, "s", "u", SCHEMA,
                             run=_run({"is_error": True, "result": "Not logged in"}))


def test_claude_failure_falls_back_to_the_local_model(monkeypatch):
    def boom(*a, **k):
        raise LLMError("Not logged in")
    monkeypatch.setattr(claude_cli, "chat_json", boom)
    monkeypatch.setattr(retakes, "chat_json", lambda cfg, *a: {"drop": [], "by": cfg["model"]})
    res, who = retakes._chat({"provider": "claude-cli", "model": "sonnet",
                              "fallback": {"model": "qwen3:8b"}}, "s", "u", SCHEMA)
    assert res["by"] == "qwen3:8b" and "Claude unavailable" in who


def test_retake_judge_config():
    tpl = {"llm": {"model": "qwen3:8b"}, "retakes": {"llm": {"provider": "claude-cli"}}}
    assert retakes_llm(tpl) == {"provider": "claude-cli", "fallback": {"model": "qwen3:8b"}}
    assert retakes_llm({"llm": {"model": "q"}, "retakes": {}}) == {"model": "q"}
