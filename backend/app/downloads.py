"""The download copy of a finished edit (cover as the first frames, then the edit), made by
the engine on the first Download and kept in the job's work dir until the render or the
chosen cover changes."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

from . import worker
from .config import work_dir

_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _lock(jid: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(jid, threading.Lock())


def name(job: dict[str, Any]) -> str:
    return f"{job.get('file_name') or job['id']}.mp4"


def file_path(jid: str) -> Path:
    return work_dir() / jid / "download.mp4"


def _source(output: Path, cover: Path) -> dict[str, Any]:
    return {"output": str(output), "output_mtime": output.stat().st_mtime,
            "cover": str(cover), "cover_mtime": cover.stat().st_mtime}


def prepare(job: dict[str, Any], output: Path, cover: Path) -> Path:
    """Build the download (or reuse it when made from this render and this cover). A second
    caller for the same job waits for the first and reuses its file."""
    jid = job["id"]
    out = file_path(jid)
    meta = out.with_name("download.json")
    with _lock(jid):
        src = _source(output, cover)
        if out.exists() and meta.exists():
            try:
                if json.loads(meta.read_text(encoding="utf-8")) == src:
                    return out
            except json.JSONDecodeError:
                pass
        out.parent.mkdir(parents=True, exist_ok=True)
        worker.run_engine_sync(["download", "--job", jid, "--cover", str(cover),
                                "--out", str(out)], timeout=600)
        meta.write_text(json.dumps(src), encoding="utf-8")
        return out
