"""A feed of finished background tasks (edits, redo notes, product imports, cover titles).
Every open dashboard tab polls it for pop-ups; the bell lists the recent ones.

Stored in SQLite (newest 500), so the bell keeps its history across restarts.
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from . import db

KEEP = 500


def emit(level: str, title: str, body: str = "", link: str | None = None) -> None:
    """level: success | error | warning | info. `link` is a dashboard path to open."""
    with db.conn() as c:
        c.execute("INSERT INTO events (t, level, title, body, link) VALUES (?,?,?,?,?)",
                  (time.time(), level, title, body, link))
        c.execute("DELETE FROM events WHERE id <= (SELECT MAX(id) FROM events) - ?", (KEEP,))


def _rows(sql: str, args: tuple[Any, ...]) -> list[dict[str, Any]]:
    with db.conn() as c:
        return [dict(r) for r in c.execute(sql, args).fetchall()]


def since(after: int | None) -> dict[str, Any]:
    """Events after `after`, oldest first. Without an id (a tab just opened): none, only
    where to start."""
    with db.conn() as c:
        last = c.execute("SELECT COALESCE(MAX(id), 0) FROM events").fetchone()[0]
    if after is None or after > last:  # also a database that was reset
        return {"last": last, "events": []}
    return {"last": last, "events": _rows(
        "SELECT * FROM events WHERE id > ? ORDER BY id LIMIT 50", (after,))}


def recent(limit: int = 30) -> list[dict[str, Any]]:
    """Newest first, for the bell."""
    return _rows("SELECT * FROM events ORDER BY id DESC LIMIT ?", (max(1, min(limit, 100)),))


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
