"""Minimal Ollama chat client with JSON-schema output."""

from __future__ import annotations

import json
from typing import Any

import httpx


class LLMError(RuntimeError):
    pass


def chat_json(cfg: dict[str, Any], system: str, user: str, schema: dict[str, Any],
              unload: bool = False) -> Any:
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
