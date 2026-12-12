"""Link tasks (Riset produk): the owner asks for N videos with a seller link, for one account or
for every account. Talents and uploaders see the open tasks of the accounts they hold. Progress
counts itself: distinct videos reported with the link since the task was made (reports marked
"not fit to post" carry no link, so they never count). A task is done, for good, the first time
progress reaches its target; changing the target opens it again until it is reached."""

from __future__ import annotations

import sqlite3
import time
from typing import Any

from . import accounts, db
from . import products as prod
from .errors import coded
from .scope import Scope, sees_account

TARGET_MAX = 999
NOTE_MAX = 200


def _links() -> dict[str, dict[str, Any]]:
    """Every seller link by id, with its product's id and name."""
    return {lk["id"]: {**lk, "product_name": p.get("name")}
            for p in prod.list_products() for lk in p.get("links") or []}


def _target(v: Any) -> int:
    if not isinstance(v, int) or isinstance(v, bool) or not 1 <= v <= TARGET_MAX:
        raise coded(ValueError(f"The target must be 1-{TARGET_MAX} videos"), "task_target",
                    n=TARGET_MAX)
    return v


def _note(v: str | None) -> str:
    text = (v or "").strip()
    if len(text) > NOTE_MAX:
        raise coded(ValueError(f"Keep the note under {NOTE_MAX} characters"), "task_note",
                    n=NOTE_MAX)
    return text


def _progress(c: sqlite3.Connection, t: sqlite3.Row) -> int:
    q = ("SELECT COUNT(DISTINCT p.job_id) FROM post_links pl JOIN posts p ON p.id = pl.post_id "
         "WHERE pl.link_id=? AND p.reported_at >= ? AND p.not_ok = 0")
    args: list[Any] = [t["link_id"], t["created"]]
    if t["account_id"]:
        q += " AND p.account_id = ?"
        args.append(t["account_id"])
    return int(c.execute(q, args).fetchone()[0])


def _all() -> list[dict[str, Any]]:
    """Every task with its progress and link; a task reaching its target is closed here."""
    links = _links()
    names = {a["id"]: a["name"] for a in accounts.list_accounts()}
    out: list[dict[str, Any]] = []
    now = time.time()
    with db.conn() as c:
        for t in c.execute("SELECT * FROM link_tasks").fetchall():
            n = _progress(c, t)
            closed = t["closed_at"]
            if closed is None and n >= t["target"]:
                closed = now
                c.execute("UPDATE link_tasks SET closed_at=? WHERE id=?", (closed, t["id"]))
            lk = links.get(t["link_id"])
            out.append({
                "id": t["id"], "link_id": t["link_id"], "account_id": t["account_id"],
                "account_name": names.get(t["account_id"]) if t["account_id"] else None,
                "target": t["target"], "note": t["note"] or "", "created": t["created"],
                "progress": n, "done": closed is not None, "closed_at": closed,
                "title": t["title"], "product_name": t["product_name"],
                "link": None if lk is None else {
                    "url": lk["url"], "platform": lk["platform"], "seller": lk.get("seller"),
                    "active": bool(lk["active"]),
                    "item_title": lk.get("item_title"), "image": lk.get("image")},
                "product": None if lk is None else {"id": lk["product_id"],
                                                    "name": lk["product_name"]},
            })
    return out


def _order(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Open tasks first, newest first; then done ones, latest finished first."""
    return sorted(rows, key=lambda t: (t["done"], -(t["closed_at"] or 0), -t["created"],
                                       t["id"]))


def listing(s: Scope | None, account: str | None = None, done: bool = False,
            owner: bool = False) -> list[dict[str, Any]]:
    """The tasks a caller sees: an account they hold or every account (`account_id` NULL),
    narrowed by the `account` query like other lists ("none": every-account tasks only).
    Members get open tasks of links that exist and are on; the owner gets done ones too."""
    out = []
    for t in _all():
        aid = t["account_id"]
        if aid and s is not None and not sees_account(s, aid):
            continue
        if account not in (None, "", "all") and aid and aid != account:
            continue
        if not owner and (t["link"] is None or not t["link"]["active"] or t["done"]):
            continue  # a removed or turned-off link can't go on new reports
        if owner and t["done"] and not done:
            continue
        out.append(t)
    return _order(out)


def open_for_links(account: str | None) -> dict[str, dict[str, Any]]:
    """{link_id: open task} for the research page: the task of `account`, else the
    every-account one (with no account: the every-account one, else any open one)."""
    out: dict[str, dict[str, Any]] = {}
    rank: dict[str, int] = {}
    one = account not in (None, "", "all", "none")
    for t in _order([t for t in _all() if not t["done"]]):
        aid = t["account_id"]
        if one and aid and aid != account:
            continue
        r = 0 if (aid == account if one else not aid) else 1
        if t["link_id"] not in out or r < rank[t["link_id"]]:
            out[t["link_id"]] = {k: t[k] for k in ("id", "target", "progress", "account_id",
                                                     "account_name", "note")}
            rank[t["link_id"]] = r
    return out


def _next_id(c: sqlite3.Connection) -> str:
    n = c.execute("SELECT MAX(CAST(SUBSTR(id, 2) AS INTEGER)) FROM link_tasks").fetchone()[0]
    return f"T{(n or 0) + 1:04d}"


def _get(tid: str) -> dict[str, Any]:
    t = next((t for t in _all() if t["id"] == tid), None)
    if t is None:
        raise coded(LookupError("task not found"), "task_not_found")
    return t


def make(link_ids: list[str], target: int, account_id: str | None, note: str | None,
         by: str) -> list[dict[str, Any]]:
    """A task per link; a link that already has an open task for the same account gets that
    task's target (and the note, when one is given) instead of a second task."""
    target = _target(target)
    text = _note(note)
    links = _links()
    if not link_ids or len(set(link_ids)) != len(link_ids) or any(
            x not in links or not links[x]["active"] for x in link_ids):
        raise coded(ValueError("Pick seller links that exist and are on"), "task_link")
    if account_id and accounts.get_account(account_id) is None:
        raise coded(ValueError("unknown account"), "task_account")
    account_id = account_id or None
    now = time.time()
    ids: list[str] = []
    with db.conn() as c:
        for lid in link_ids:
            row = c.execute("SELECT id FROM link_tasks WHERE link_id=? AND account_id IS ? "
                            "AND closed_at IS NULL", (lid, account_id)).fetchone()
            if row:
                c.execute("UPDATE link_tasks SET target=?, note=COALESCE(NULLIF(?, ''), note) "
                          "WHERE id=?", (target, text, row["id"]))
                ids.append(row["id"])
                continue
            tid = _next_id(c)
            lk = links[lid]
            c.execute("INSERT INTO link_tasks (id, link_id, account_id, target, note, title, "
                      "product_name, created, created_by) VALUES (?,?,?,?,?,?,?,?,?)",
                      (tid, lid, account_id, target, text, lk.get("item_title") or lk.get("seller"),
                       lk["product_name"], now, by))
            ids.append(tid)
    by_id = {t["id"]: t for t in _all()}
    return [by_id[i] for i in ids]


def update(tid: str, target: int | None = None, note: str | None = None) -> dict[str, Any]:
    _get(tid)
    with db.conn() as c:
        if target is not None:
            c.execute("UPDATE link_tasks SET target=?, closed_at=NULL WHERE id=?",
                      (_target(target), tid))
        if note is not None:
            c.execute("UPDATE link_tasks SET note=? WHERE id=?", (_note(note), tid))
    return _get(tid)


def delete(tid: str) -> None:
    _get(tid)
    with db.conn() as c:
        c.execute("DELETE FROM link_tasks WHERE id=?", (tid,))
