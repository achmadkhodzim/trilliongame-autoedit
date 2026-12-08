"""Find other covers: the engine adds covers from moments not offered yet (about 15-30 s),
in the background. Only the outcome of the last search per job is kept, in memory."""

from __future__ import annotations

import re
import threading
from collections.abc import Callable
from typing import Any

from . import db, worker

_state: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()


def status(jid: str) -> dict[str, Any]:
    """{state: idle|making|done|failed, added, total, error}."""
    with _lock:
        s = _state.get(jid)
    return dict(s) if s else {"state": "idle", "added": None, "total": None, "error": None}


def start(jid: str, run: Callable[..., Any] = worker.run_engine_sync) -> bool:
    """Start a search; False while one runs for the job or the job is not a finished edit
    (a running edit rewrites its covers)."""
    j = db.get_job(jid)
    if not j or j["status"] != "done":
        return False
    with _lock:
        if (_state.get(jid) or {}).get("state") == "making":
            return False
        _state[jid] = {"state": "making", "added": None, "total": None, "error": None}
    threading.Thread(target=_run, args=(jid, run), name=f"covers-{jid}", daemon=True).start()
    return True


def _run(jid: str, run: Callable[..., Any]) -> None:
    try:
        res = run(["more-covers", "--job", jid], timeout=300)
        worker.sync_from_summary(jid)  # the job's cover list (and `updated`, for the images)
        out = {"state": "done", "added": res.get("added"), "total": res.get("total"),
               "error": None}
    except Exception as e:  # noqa: BLE001 - shown next to the button
        msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
        out = {"state": "failed", "added": None, "total": None,
               "error": re.sub(r"^\w+(Error|Exception): ", "", msg)[:300]}
    with _lock:
        _state[jid] = out
