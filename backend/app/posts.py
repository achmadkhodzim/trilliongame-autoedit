"""Download records (and, later, upload reports): who took which video."""

from __future__ import annotations

import time
from typing import Any

from afstore.products import platform_of

from . import db
from . import products as prod

PLATFORMS = ("shopee", "tiktok")
DEFAULT_LIMITS: dict[str, int | None] = {"shopee": 6, "tiktok": None}


def record_download(job_id: str, user_id: str, file_name: str) -> None:
    with db.conn() as c:
        c.execute("INSERT INTO downloads (job_id, user_id, file_name, at) VALUES (?,?,?,?)",
                  (job_id, user_id, file_name, time.time()))


def downloads_of(job_id: str) -> list[dict[str, Any]]:
    """Newest first."""
    with db.conn() as c:
        rows = c.execute(
            "SELECT d.user_id, u.display_name, d.file_name, d.at FROM downloads d "
            "LEFT JOIN users u ON u.id = d.user_id WHERE d.job_id=? ORDER BY d.at DESC, d.id DESC",
            (job_id,)).fetchall()
    return [{"user_id": r["user_id"], "display_name": r["display_name"] or r["user_id"],
             "file_name": r["file_name"], "at": r["at"]} for r in rows]


def limits() -> dict[str, int | None]:
    saved = db.get_setting("link_limits", None) or {}
    return {**DEFAULT_LIMITS, **{k: v for k, v in saved.items() if k in PLATFORMS}}


def get_posts(job_id: str) -> dict[str, dict[str, Any]]:
    with db.conn() as c:
        rows = c.execute(
            "SELECT p.*, ru.display_name AS rname FROM posts p "
            "LEFT JOIN users ru ON ru.id = p.reported_by WHERE p.job_id=? ORDER BY p.id",
            (job_id,)).fetchall()
        out: dict[str, dict[str, Any]] = {}
        for r in rows:
            ids = [x["link_id"] for x in c.execute(
                "SELECT link_id FROM post_links WHERE post_id=? ORDER BY rowid", (r["id"],))]
            out[r["platform"]] = {
                "video_url": r["video_url"], "link_ids": ids, "reported_by": r["reported_by"],
                "reported_by_name": r["rname"] or r["reported_by"], "reported_at": r["reported_at"],
                "updated_by": r["updated_by"], "updated_at": r["updated_at"]}
    return out


def _may_change(row: Any, user: dict[str, Any]) -> bool:
    return user.get("role") == "owner" or row["reported_by"] == user["id"]


def _denied() -> PermissionError:
    return PermissionError("Only the reporter or the owner can change this report")


def _is_ready(job: dict[str, Any]) -> bool:
    return bool(job.get("status") == "done" and job.get("ready") and (job.get("thumbnails") or []))


def save_post(job: dict[str, Any], platform: str, video_url: str, link_ids: list[str],
              user: dict[str, Any]) -> dict[str, Any]:
    if platform not in PLATFORMS:
        raise ValueError("unknown platform")
    if not job.get("account_id"):
        raise LookupError("Set an account first")
    url = (video_url or "").strip()
    with db.conn() as c:
        row = c.execute("SELECT id, reported_by FROM posts WHERE job_id=? AND platform=?",
                        (job["id"], platform)).fetchone()
    if row is not None and not _may_change(row, user):
        raise _denied()
    if row is None and not _is_ready(job):
        raise LookupError("Mark the edit ready first")
    if platform_of(url) != platform:
        raise ValueError(f"the video link must be a {platform} link")
    if len(set(link_ids)) != len(link_ids):
        raise ValueError("a seller link is listed twice")
    limit = limits()[platform]
    if limit is not None and len(link_ids) > limit:
        raise ValueError(f"at most {limit} {platform} seller links")
    p = prod.get(job.get("product_id") or "") or {}
    ok = {lk["id"] for lk in p.get("links", []) if lk["active"] and lk["platform"] == platform}
    bad = [x for x in link_ids if x not in ok]
    if bad:
        raise ValueError(f"not an active {platform} link of this product: {bad[0]}")
    now = time.time()
    with db.conn() as c:
        row = c.execute("SELECT id, reported_by FROM posts WHERE job_id=? AND platform=?",
                        (job["id"], platform)).fetchone()  # again, inside the write lock
        if row is not None and not _may_change(row, user):
            raise _denied()
        if row is None:
            pid = c.execute(
                "INSERT INTO posts (job_id, platform, video_url, reported_by, reported_at) "
                "VALUES (?,?,?,?,?)", (job["id"], platform, url, user["id"], now)).lastrowid
        else:
            pid = row["id"]
            c.execute("UPDATE posts SET video_url=?, updated_by=?, updated_at=? WHERE id=?",
                      (url, user["id"], now, pid))
            c.execute("DELETE FROM post_links WHERE post_id=?", (pid,))
        c.executemany("INSERT INTO post_links (post_id, link_id) VALUES (?,?)",
                      [(pid, x) for x in link_ids])
    return get_posts(job["id"])[platform]


def delete_post(job_id: str, platform: str, user: dict[str, Any]) -> None:
    with db.conn() as c:
        row = c.execute("SELECT id, reported_by FROM posts WHERE job_id=? AND platform=?",
                        (job_id, platform)).fetchone()
        if row is None:
            return
        if not _may_change(row, user):
            raise _denied()
        c.execute("DELETE FROM post_links WHERE post_id=?", (row["id"],))
        c.execute("DELETE FROM posts WHERE id=?", (row["id"],))


def _state(platforms: set[str]) -> str:
    if platforms >= set(PLATFORMS):
        return "both"
    return next(iter(platforms)) if platforms else "ready"


def upload_states(job_ids: list[str]) -> dict[str, str]:
    """One query per 500 videos; videos without reports are 'ready'."""
    found: dict[str, set[str]] = {}
    with db.conn() as c:
        for i in range(0, len(job_ids), 500):
            chunk = job_ids[i:i + 500]
            marks = ",".join("?" * len(chunk))
            q = f"SELECT job_id, platform FROM posts WHERE job_id IN ({marks})"
            for r in c.execute(q, chunk):
                found.setdefault(r["job_id"], set()).add(r["platform"])
    return {j: _state(found.get(j, set())) for j in job_ids}


def upload_state(job_id: str) -> str:
    return upload_states([job_id])[job_id]


def has_posts(job_id: str) -> bool:
    with db.conn() as c:
        return c.execute("SELECT 1 FROM posts WHERE job_id=?", (job_id,)).fetchone() is not None
