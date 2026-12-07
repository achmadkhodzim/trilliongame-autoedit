"""A feed of finished background tasks (edits, redo notes, product imports, cover titles).
Every open dashboard tab polls it for pop-ups; the bell lists the recent ones.

Stored in SQLite (newest 500), so the bell keeps its history across restarts.

Each event has a `kind` and `params`, so the dashboard words it in each person's language.
`title` and `body` stay the English text: the fallback for rows written before kinds
existed and for a kind the dashboard does not know yet.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from . import db

KEEP = 500

# kind -> the params it carries (the dashboard's `events` dictionary words each one)
KINDS: dict[str, tuple[str, ...]] = {
    "edit_done": ("label",),
    "edit_failed": ("label", "error"),
    "needs_product": ("label",),
    "note_failed": ("label", "error"),
    "note_read": ("label", "fixes"),  # fixes: count, -1 when unknown
    "product_added": ("name", "incomplete"),
    "product_add_failed": ("url", "error"),
    "product_read": ("name", "incomplete"),
    "title_ready": ("name",),
    "title_failed": ("name", "error"),
    "new_takes": ("account", "n", "names"),  # account: None = straight in input/
    "research_saved": ("name", "warning"),
    "research_failed": ("item_id", "error"),
    "test": (),
}


def emit(level: str, title: str, body: str = "", link: str | None = None,
         kind: str | None = None, params: dict[str, Any] | None = None) -> None:
    """level: success | error | warning | info. `link` is a dashboard path to open.
    `kind` (one of KINDS) names the message and `params` fill it in; `title`/`body` are
    the same message in English."""
    if kind is not None and kind not in KINDS:
        raise ValueError(f"unknown event kind: {kind}")
    with db.conn() as c:
        c.execute("INSERT INTO events (t, level, title, body, link, kind, params) "
                  "VALUES (?,?,?,?,?,?,?)",
                  (time.time(), level, title, body, link, kind,
                   json.dumps(params or {}, ensure_ascii=False)))
        c.execute("DELETE FROM events WHERE id <= (SELECT MAX(id) FROM events) - ?", (KEEP,))


def _row(r: Any) -> dict[str, Any]:
    d = dict(r)
    try:
        d["params"] = json.loads(d.get("params") or "{}")
    except ValueError:
        d["params"] = {}
    return d


def _rows(sql: str, args: tuple[Any, ...]) -> list[dict[str, Any]]:
    with db.conn() as c:
        return [_row(r) for r in c.execute(sql, args).fetchall()]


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
    label = job_label(job)
    if st == "done":
        emit("success", "Edit done", label, link, "edit_done", {"label": label})
    elif st == "failed":
        lines = (job.get("error") or "").strip().splitlines()
        err = lines[-1][:160] if lines else ""
        emit("error", "Edit failed", label + (f" — {err}" if err else ""), link,
             "edit_failed", {"label": label, "error": err})
    elif st == "needs_product":
        emit("warning", "Needs its product", f"{label} — paste its Shopee link", link,
             "needs_product", {"label": label})
