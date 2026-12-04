"""Reading a redo note in the background (the local LLM can take a minute when the queue
is using it). The Redo tab polls `status`; the result is the job's note_fixes.json.
Kept in memory: a backend restart forgets a note being read (the user sends it again).
"""

from __future__ import annotations

import re
import threading
import time
from typing import Any

from . import worker

_state: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()


def status(jid: str) -> dict[str, Any] | None:
    """{state: reading|failed, note, started, error} or None when nothing is going on."""
    with _lock:
        s = _state.get(jid)
        return dict(s) if s else None


def start(jid: str, note: str) -> bool:
    """Start reading; False when this job's note is already being read."""
    with _lock:
        if (_state.get(jid) or {}).get("state") == "reading":
            return False
        _state[jid] = {"state": "reading", "note": note, "started": time.time(), "error": None}
    threading.Thread(target=_run, args=(jid, note), name=f"note-{jid}", daemon=True).start()
    return True


def clear(jid: str) -> None:
    """Forget a failed read (a running one finishes on its own)."""
    with _lock:
        if (_state.get(jid) or {}).get("state") == "failed":
            _state.pop(jid, None)


def _run(jid: str, note: str) -> None:
    try:
        worker.run_engine_sync(["note-fixes", "--job", jid, "--note", note], timeout=600)
        with _lock:
            _state.pop(jid, None)
    except Exception as e:  # noqa: BLE001 - shown on the Redo tab
        msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
        with _lock:
            _state[jid] = {"state": "failed", "note": note, "started": time.time(),
                           "error": re.sub(r"^\w+(Error|Exception): ", "", msg)[:300]}
