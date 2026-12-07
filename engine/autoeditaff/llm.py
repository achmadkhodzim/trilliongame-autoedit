"""JSON-schema chat: Claude on the user's plan (claude-cli), local Ollama, or an
OpenAI-compatible API. The template's `ai:` section picks who answers the pipeline's
questions (cut review, product type, cover tagline, titles); `llm:` is the local model,
used when `ai.provider` is "local" and as the fallback when Claude is unavailable."""

from __future__ import annotations

import json
import os
import sys
from typing import Any

import httpx


class LLMError(RuntimeError):
    pass


def main(tpl: dict[str, Any]) -> dict[str, Any]:
    """The config for the pipeline's AI questions: Claude (`ai:`) with the local `llm:` model
    as its fallback, or just `llm:` when `ai.provider` is "local" or the section is missing."""
    ai = tpl.get("ai") or {}
    if ai.get("provider") != "claude-cli":
        return tpl["llm"]
    return {**ai, "fallback": tpl["llm"]}


def chat_json(cfg: dict[str, Any], system: str, user: str, schema: dict[str, Any],
              unload: bool = False) -> Any:
    """JSON answer from the configured provider: 'claude-cli' (Claude on the user's plan,
    then `fallback` if Claude fails), 'ollama' (local, default) or 'openai' (any
    OpenAI-compatible API: base_url, model, key from the env var api_key_env)."""
    provider = cfg.get("provider", "ollama")
    if provider == "claude-cli":
        from . import claude_cli

        try:
            return claude_cli.chat_json(cfg, system, user, schema)
        except LLMError as e:
            fb = cfg.get("fallback")
            if not fb:
                raise
            print(f"[llm] Claude unavailable ({str(e)[:120]}); {fb.get('model')} answers",
                  file=sys.stderr, flush=True)
            return chat_json({**fb, "think": cfg.get("think", fb.get("think", False))},
                             system, user, schema, unload=unload)
    if provider == "openai":
        return _openai_json(cfg, system, user, schema)
    return _ollama_json(cfg, system, user, schema, unload)


def _ollama_json(cfg: dict[str, Any], system: str, user: str, schema: dict[str, Any],
                 unload: bool) -> Any:
    body = {
        "model": cfg["model"],
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "format": schema,
        "stream": False,
        "think": bool(cfg.get("think", False)),
        "options": {"temperature": cfg.get("temperature", 0.2)},
    }
    if unload:
        body["keep_alive"] = 0  # free VRAM for the vision models
    try:
        r = httpx.post(f"{cfg['url'].rstrip('/')}/api/chat", json=body, timeout=300)
        r.raise_for_status()
    except httpx.HTTPError as e:
        raise LLMError(f"Ollama request failed ({cfg['url']}, {cfg['model']}): {e}") from e
    content = r.json()["message"]["content"]
    try:
        return json.loads(content)
    except json.JSONDecodeError as e:
        raise LLMError(f"LLM returned non-JSON: {content[:200]}") from e


def _openai_json(cfg: dict[str, Any], system: str, user: str, schema: dict[str, Any]) -> Any:
    key = os.environ.get(cfg.get("api_key_env", "OPENAI_API_KEY"), "")
    if not key:
        raise LLMError(f"no API key: set {cfg.get('api_key_env', 'OPENAI_API_KEY')} in .env")
    model = cfg["model"]
    body: dict[str, Any] = {
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "response_format": {"type": "json_schema",
                            "json_schema": {"name": "answer", "schema": schema}},
    }
    # reasoning models (o-series, gpt-5) only take the default temperature
    if not model.startswith(("o1", "o3", "o4", "gpt-5")):
        body["temperature"] = cfg.get("temperature", 0.2)
    url = cfg.get("base_url", "https://api.openai.com/v1").rstrip("/") + "/chat/completions"
    try:
        r = httpx.post(url, json=body, headers={"Authorization": f"Bearer {key}"}, timeout=300)
        r.raise_for_status()
    except httpx.HTTPStatusError as e:
        raise LLMError(f"OpenAI request failed ({model}): {e.response.status_code} "
                       f"{e.response.text[:200]}") from e
    except httpx.HTTPError as e:
        raise LLMError(f"OpenAI request failed ({model}): {e}") from e
    content = r.json()["choices"][0]["message"]["content"] or ""
    try:
        return json.loads(content)
    except json.JSONDecodeError as e:
        raise LLMError(f"LLM returned non-JSON: {content[:200]}") from e


def product_category(cfg: dict[str, Any], product: str) -> dict[str, Any]:
    """Map an (often Indonesian) product name to short English detector prompts."""
    schema = {
        "type": "object",
        "properties": {
            "category": {"type": "string"},
            "prompts": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["category", "prompts"],
    }
    system = ("You turn product names from Indonesian online shops into short English "
              "object-detector labels. Answer in JSON only.")
    user = (f'Product: "{product}"\n'
            "Give the generic physical object category (1-3 English words, e.g. 'bottle', "
            "'face serum bottle', 'phone case', 'sneaker') and 1-3 short alternative labels "
            "for what the object looks like on camera.")
    # Unload right away: the vision models need the VRAM next (16 GB card).
    return chat_json(cfg, system, user, schema, unload=True)
