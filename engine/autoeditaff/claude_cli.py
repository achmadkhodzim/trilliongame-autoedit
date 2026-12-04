"""JSON answers from Claude through the Claude Code CLI (`claude -p`), on the user's Claude
plan instead of a paid API key. Log in once in a terminal: `claude`, then /login.

The call runs with no tools, no MCP servers, no project settings or CLAUDE.md, and is not
saved as a session: it is a plain question with a JSON-schema answer.
"""

from __future__ import annotations

import glob
import json
import os
import shutil
import subprocess
import tempfile
from typing import Any

from .llm import LLMError


def find_bin(cfg: dict[str, Any]) -> str:
    """`bin` from the template, else `claude` on PATH, else the copy bundled with the Claude
    desktop app (newest version)."""
    if cfg.get("bin"):
        return str(cfg["bin"])
    found = shutil.which("claude")
    if found:
        return found
    pattern = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Claude-Data", "*",
                           "claude-code", "*", "*", "claude.exe")
    bundled = sorted(glob.glob(pattern), key=os.path.getmtime)
    if bundled:
        return bundled[-1]
    raise LLMError("Claude Code CLI not found: install it or set retakes.llm.bin")


def clean_env() -> dict[str, str]:
    """This process may run under a Claude Code session (the desktop app starts the
    dashboard from one): its ANTHROPIC_*/CLAUDE* settings would make the CLI act as that
    session instead of using the user's own login, so they are left out."""
    return {k: v for k, v in os.environ.items()
            if not k.upper().startswith(("ANTHROPIC_", "CLAUDE"))}


def chat_json(cfg: dict[str, Any], system: str, user: str, schema: dict[str, Any],
              unload: bool = False, run: Any = None) -> Any:
    """Same contract as llm.chat_json. `run` replaces subprocess.run (tests)."""
    cmd = [find_bin(cfg), "-p", "--model", str(cfg.get("model", "sonnet")),
           "--output-format", "json", "--json-schema", json.dumps(schema),
           "--system-prompt", system, "--tools", "", "--strict-mcp-config",
           "--disable-slash-commands", "--no-session-persistence", "--setting-sources", ""]
    try:
        with tempfile.TemporaryDirectory() as cwd:  # no project CLAUDE.md
            p = (run or subprocess.run)(cmd, input=user, capture_output=True, text=True,
                                        encoding="utf-8", cwd=cwd, env=clean_env(),
                                        timeout=cfg.get("timeout", 300))
    except (OSError, subprocess.TimeoutExpired) as e:
        raise LLMError(f"claude CLI failed: {e}") from e
    try:
        d = json.loads(p.stdout)
    except json.JSONDecodeError as e:
        raise LLMError(f"claude CLI gave no JSON: {(p.stdout or p.stderr)[:200]}") from e
    if d.get("is_error"):
        raise LLMError(f"claude CLI: {str(d.get('result') or d.get('api_error'))[:200]}")
    if isinstance(d.get("structured_output"), dict):
        return d["structured_output"]
    try:
        return json.loads(d.get("result") or "")
    except json.JSONDecodeError as e:
        raise LLMError(f"claude CLI answer is not JSON: {str(d.get('result'))[:200]}") from e
