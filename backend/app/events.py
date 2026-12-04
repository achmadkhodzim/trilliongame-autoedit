"""A feed of finished background tasks (edits, redo notes, product imports, cover titles)
that every open dashboard tab polls and shows as a pop-up.

Kept in memory, newest 200: a tab that was closed only sees what finishes after it opens.
`boot` changes on a backend restart so tabs know the ids started over.
"""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

_events: list[dict[str, Any]] = []
_lock = threading.Lock()
_next = 1
BOOT = str(int(time.time() * 1000))
KEEP = 200


def emit(level: str, title: str, body: str = "", link: str | None = None) -> None:
    """level: success | error | warning | info. `link` is a dashboard path to open."""
    global _next
    with _lock:
        _events.append({"id": _next, "t": time.time(), "level": level, "title": title,
                        "body": body, "link": link})
        _next += 1
        del _events[:-KEEP]


def since(after: int | None, boot: str | None) -> dict[str, Any]:
    """Events after `after`. A tab without an id (just opened) gets none, only where to
    start; a tab from before a restart gets everything since the restart."""
    with _lock:
        last = _next - 1
        if boot != BOOT:
            after = None if boot is None else 0
        if after is None:
            return {"boot": BOOT, "last": last, "events": []}
        return {"boot": BOOT, "last": last, "events": [dict(e) for e in _events if e["id"] > after]}


def job_label(job: dict[str, Any]) -> str:
    """'IMG_6264 · Product name' for a job row."""
    name = Path(str(job.get("video") or job.get("id") or "")).stem or str(job.get("id"))
    prod = (job.get("product_name") or "").strip()
    return f"{name} · {prod[:60]}" if prod else name


def job_event(job: dict[str, Any] | None) -> None:
    """A job stopped: done, failed or waiting for its product."""
    if not job:
        return
    link = f"/jobs/{job['id']}"
    st = job.get("status")
    if st == "done":
        emit("success", "Edit done", job_label(job), link)
    elif st == "failed":
        err = (job.get("error") or "").strip().splitlines()
        emit("error", "Edit failed", f"{job_label(job)}" + (f" — {err[-1][:160]}" if err else ""),
             link)
    elif st == "needs_product":
        emit("warning", "Needs its product", f"{job_label(job)} — paste its Shopee link", link)
