"""Low-res preview copy of a job's original take for the timeline editor, made on demand in
the background. `status` is derived from files (preview.json must match the source's mtime),
so only a failure message is kept in memory.
"""

from __future__ import annotations

import json
import re
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from . import worker
from .config import work_dir

_making: set[str] = set()
_failed: dict[str, str] = {}
_lock = threading.Lock()


def _source(jid: str) -> Path | None:
    try:
        p = json.loads((work_dir() / jid / "probe.json").read_text(encoding="utf-8")).get("path")
    except (OSError, ValueError, AttributeError):
        return None
    return Path(p) if p else None


def _ready(jid: str, src: Path) -> bool:
    d = work_dir() / jid
    if not (d / "preview.mp4").exists():
        return False
    try:
        meta = json.loads((d / "preview.json").read_text(encoding="utf-8"))
        return float(meta["mtime"]) == src.stat().st_mtime
    except (OSError, ValueError, KeyError, TypeError):
        return False


def status(jid: str) -> dict[str, Any]:
    """{state: none|making|ready|failed|no_source, error}."""
    src = _source(jid)
    if src is None or not src.exists():
        return {"state": "no_source", "error": None}
    with _lock:
        if jid in _making:
            return {"state": "making", "error": None}
        err = _failed.get(jid)
    if _ready(jid, src):
        return {"state": "ready", "error": None}
    if err is not None:
        return {"state": "failed", "error": err}
    return {"state": "none", "error": None}


def start(jid: str, run: Callable[..., Any] = worker.run_engine_sync) -> bool:
    """Start making the preview; False when it is already being made or there is no source."""
    if status(jid)["state"] in ("making", "no_source"):
        return False
    with _lock:
        if jid in _making:
            return False
        _making.add(jid)
        _failed.pop(jid, None)
    threading.Thread(target=_run, args=(jid, run), name=f"preview-{jid}", daemon=True).start()
    return True


def _run(jid: str, run: Callable[..., Any]) -> None:
    try:
        run(["preview", "--job", jid], timeout=600)
    except Exception as e:  # noqa: BLE001 - shown in the timeline editor
        msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
        with _lock:
            _failed[jid] = re.sub(r"^\w+(Error|Exception): ", "", msg)[:300]
    finally:
        with _lock:
            _making.discard(jid)
