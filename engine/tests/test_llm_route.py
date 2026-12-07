import pytest

from autoeditaff import claude_cli, config, llm

LOCAL = {"provider": "ollama", "model": "qwen3:8b", "url": "http://127.0.0.1:11434"}


def test_claude_answers_when_the_template_says_so(monkeypatch):
    asked = []
    monkeypatch.setattr(claude_cli, "chat_json",
                        lambda cfg, s, u, sc: asked.append(cfg["model"]) or {"ok": 1})
    cfg = {"provider": "claude-cli", "model": "sonnet", "fallback": LOCAL}
    assert llm.chat_json(cfg, "sys", "user", {}, unload=True) == {"ok": 1}
    assert asked == ["sonnet"]


def test_the_local_model_answers_when_claude_is_unavailable(monkeypatch):
    def down(*a):
        raise llm.LLMError("claude CLI failed: not logged in")

    local = []
    monkeypatch.setattr(claude_cli, "chat_json", down)
    monkeypatch.setattr(llm, "_ollama_json",
                        lambda cfg, s, u, sc, unload: local.append(cfg) or {"ok": 2})
    cfg = {"provider": "claude-cli", "model": "sonnet", "think": True, "fallback": LOCAL}
    assert llm.chat_json(cfg, "sys", "user", {}) == {"ok": 2}
    assert local[0]["model"] == "qwen3:8b" and local[0]["think"] is True


def test_without_a_fallback_the_claude_error_is_raised(monkeypatch):
    def down(*a):
        raise llm.LLMError("claude CLI failed")

    monkeypatch.setattr(claude_cli, "chat_json", down)
    with pytest.raises(llm.LLMError):
        llm.chat_json({"provider": "claude-cli", "model": "sonnet"}, "s", "u", {})


def test_main_uses_claude_with_the_local_model_behind_it():
    tpl = config.load_template()
    m = llm.main(tpl)
    assert m["provider"] == "claude-cli" and m["model"] == "sonnet"
    assert m["fallback"]["provider"] == "ollama"


def test_main_is_the_local_model_when_ai_is_set_to_local():
    tpl = {"ai": {"provider": "local"}, "llm": LOCAL}
    assert llm.main(tpl) == LOCAL
    assert llm.main({"llm": LOCAL}) == LOCAL  # old templates without the section
