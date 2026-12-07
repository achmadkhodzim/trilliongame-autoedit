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

from . import accounts, db
from .scope import Scope, sees_account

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
    "new_takes": ("account", "account_id", "n", "names"),  # account: None = straight in input/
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


def _job_id(link: str | None) -> str | None:
    """The job a `/jobs/<id>` link opens (the id ends at `?`, `/` or the end)."""
    if not link or not link.startswith("/jobs/"):
        return None
    return link[len("/jobs/"):].split("?")[0].split("/")[0] or None


def visible(s: Scope, ev: dict[str, Any], jobs: dict[str, Any] | None = None) -> bool:
    """Whether the scope may see the event: events about a video follow the video's account
    (a video that is gone: owner only), new-take events follow the take's account."""
    if s.all:
        return True
    jid = _job_id(ev.get("link"))
    if jid:
        cache = jobs if jobs is not None else {}
        if jid not in cache:
            cache[jid] = db.get_job(jid)
        job = cache[jid]
        return bool(job) and sees_account(s, job.get("account_id"))
    if ev.get("kind") == "new_takes":
        p = ev.get("params") or {}
        if p.get("account_id"):
            return sees_account(s, p["account_id"])
        if p.get("account"):  # an old event: only the account's name was stored
            a = next((x for x in accounts.list_accounts() if x["name"] == p["account"]), None)
            return bool(a) and sees_account(s, a["id"])
        return s.no_account
    return s.no_account  # no video, no account: owner and admins only


def since(after: int | None, s: Scope | None = None) -> dict[str, Any]:
    """Events after `after`, oldest first. Without an id (a tab just opened): none, only
    where to start. With a scope, only the events it may see."""
    with db.conn() as c:
        last = c.execute("SELECT COALESCE(MAX(id), 0) FROM events").fetchone()[0]
    if after is None or after > last:  # also a database that was reset
        return {"last": last, "events": []}
    rows = _rows("SELECT * FROM events WHERE id > ? ORDER BY id", (after,))
    if s is not None:
        jobs: dict[str, Any] = {}
        rows = [e for e in rows if visible(s, e, jobs)]
    return {"last": last, "events": rows[:50]}


def recent(limit: int = 30, s: Scope | None = None) -> list[dict[str, Any]]:
    """Newest first, for the bell."""
    n = max(1, min(limit, 100))
    if s is None:
        return _rows("SELECT * FROM events ORDER BY id DESC LIMIT ?", (n,))
    jobs: dict[str, Any] = {}
    rows = _rows("SELECT * FROM events ORDER BY id DESC", ())
    return [e for e in rows if visible(s, e, jobs)][:n]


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
