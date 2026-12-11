"""Who took which video and where it went: download records, upload reports (one per
video and platform, with the seller links they carried), link counts and the Upload list."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from afstore.products import platform_of

from . import accounts, db, filenames
from . import products as prod
from .errors import coded
from .scope import Scope, sees_account

PLATFORMS = ("shopee", "tiktok")
DEFAULT_LIMITS: dict[str, int | None] = {"shopee": 6, "tiktok": None}
NOT_OK_PLATFORMS = ("tiktok",)  # where an uploader can report "checked, not fit to post here"
REASON_MAX = 1000


def record_download(job_id: str, user_id: str, file_name: str) -> None:
    with db.conn() as c:
        c.execute("INSERT INTO downloads (job_id, user_id, file_name, at) VALUES (?,?,?,?)",
                  (job_id, user_id, file_name, time.time()))


def downloads_of(job_id: str) -> list[dict[str, Any]]:
    """Newest first."""
    with db.conn() as c:
        rows = c.execute(
            "SELECT d.user_id, u.display_name, u.username, d.file_name, d.at FROM downloads d "
            "LEFT JOIN users u ON u.id = d.user_id WHERE d.job_id=? ORDER BY d.at DESC, d.id DESC",
            (job_id,)).fetchall()
    return [{"user_id": r["user_id"],
             "display_name": r["display_name"] or r["username"] or r["user_id"],
             "file_name": r["file_name"], "at": r["at"]} for r in rows]


def limits() -> dict[str, int | None]:
    saved = db.get_setting("link_limits", None) or {}
    return {**DEFAULT_LIMITS, **{k: v for k, v in saved.items() if k in PLATFORMS}}


def get_posts(job_id: str) -> dict[str, dict[str, Any]]:
    with db.conn() as c:
        rows = c.execute(
            "SELECT p.*, COALESCE(NULLIF(ru.display_name, ''), ru.username) AS rname, "
            "a.name AS aname FROM posts p LEFT JOIN users ru ON ru.id = p.reported_by "
            "LEFT JOIN accounts a ON a.id = p.account_id WHERE p.job_id=? ORDER BY p.id",
            (job_id,)).fetchall()
        out: dict[str, dict[str, Any]] = {}
        for r in rows:
            ids = [x["link_id"] for x in c.execute(
                "SELECT link_id FROM post_links WHERE post_id=? ORDER BY rowid", (r["id"],))]
            out[r["platform"]] = {
                "video_url": r["video_url"], "link_ids": ids, "account_id": r["account_id"],
                "account_name": r["aname"], "reported_by": r["reported_by"],
                "reported_by_name": r["rname"] or r["reported_by"], "reported_at": r["reported_at"],
                "updated_by": r["updated_by"], "updated_at": r["updated_at"],
                "ok": not r["not_ok"], "reason": r["reason"] if r["not_ok"] else None}
    return out


def _may_change(row: Any, user: dict[str, Any]) -> bool:
    return user.get("role") == "owner" or row["reported_by"] == user["id"]


def _denied() -> PermissionError:
    return coded(PermissionError("Only the reporter or the owner can change this report"),
                 "report_not_yours")


def _is_ready(job: dict[str, Any]) -> bool:
    return bool(job.get("status") == "done" and job.get("ready") and (job.get("thumbnails") or []))


def _link_ids(c: Any, row: Any) -> set[str]:
    """The seller links a report carries now (none when there is no report)."""
    if row is None:
        return set()
    return {r["link_id"] for r in c.execute("SELECT link_id FROM post_links WHERE post_id=?",
                                            (row["id"],))}


def _check_new_links(link_ids: list[str], ok: set[str], carried: set[str],
                     platform: str) -> None:
    """Only newly added links must be active links on this platform, of any product (one video
    can carry links of two products: OMG Lipcream and its Ombre). Links the report already
    carries stay, even once turned off, moved to another product or gone."""
    bad = [x for x in link_ids if x not in ok and x not in carried]
    if bad:
        raise coded(ValueError(f"not an active {platform} link: {bad[0]}"),
                    "link_not_active", platform=platform)


def reports_carrying(c: Any, link_ids: list[str]) -> int:
    """How many upload reports carry any of these seller links. `c` is any connection to the
    dashboard database (the product store shares it)."""
    if not link_ids:
        return 0
    marks = ",".join("?" * len(link_ids))
    return c.execute(f"SELECT COUNT(DISTINCT post_id) FROM post_links WHERE link_id IN ({marks})",
                     link_ids).fetchone()[0]


def _clean_reason(platform: str, reason: str) -> str:
    if platform not in NOT_OK_PLATFORMS:
        raise coded(ValueError(f"{platform} reports are always posts"), "only_tiktok_not_ok")
    text = (reason or "").strip()  # line breaks kept: a list of reasons reads fine
    if not text:
        raise coded(ValueError("Write why it can't be posted"), "reason_required")
    if len(text) > REASON_MAX:
        raise coded(ValueError(f"Keep the reason under {REASON_MAX} characters"),
                    "reason_too_long", n=REASON_MAX)
    return text


def save_post(job: dict[str, Any], platform: str, video_url: str, link_ids: list[str],
              user: dict[str, Any], ok: bool = True, reason: str = "") -> dict[str, Any]:
    """A posted report (the video's link and its seller links), or with `ok=False` a "checked, not
    fit to post on TikTok" report that keeps the uploader's reason and carries no link."""
    if platform not in PLATFORMS:
        raise ValueError("unknown platform")
    if not job.get("account_id"):
        raise coded(LookupError("Set an account first"), "set_account_first")
    note = None if ok else _clean_reason(platform, reason)
    if not ok:
        video_url, link_ids = "", []
    url = (video_url or "").strip()
    with db.conn() as c:
        row = c.execute("SELECT id, reported_by FROM posts WHERE job_id=? AND platform=?",
                        (job["id"], platform)).fetchone()
        carried = _link_ids(c, row)
    if row is not None and not _may_change(row, user):
        raise _denied()
    if row is None and not _is_ready(job):
        raise coded(LookupError("Mark the edit ready first"), "mark_ready_first")
    if ok and platform_of(url) != platform:
        raise coded(ValueError(f"the video link must be a {platform} link"),
                    "video_link_platform", platform=platform)
    if len(set(link_ids)) != len(link_ids):
        raise coded(ValueError("a seller link is listed twice"), "seller_link_twice")
    limit = limits()[platform]
    if limit is not None and len(link_ids) > limit:
        raise coded(ValueError(f"at most {limit} {platform} seller links"),
                    "too_many_seller_links", n=limit, platform=platform)
    active = {lk["id"] for p in prod.list_products() for lk in p.get("links", [])
          if lk["active"] and lk["platform"] == platform}
    _check_new_links(link_ids, active, carried, platform)
    now = time.time()
    with db.conn() as c:
        row = c.execute("SELECT id, reported_by FROM posts WHERE job_id=? AND platform=?",
                        (job["id"], platform)).fetchone()  # again, inside the write lock
        if row is not None and not _may_change(row, user):
            raise _denied()
        _check_new_links(link_ids, active, _link_ids(c, row), platform)
        if row is None:
            pid = c.execute(
                "INSERT INTO posts (job_id, platform, video_url, reported_by, reported_at, "
                "account_id, not_ok, reason) VALUES (?,?,?,?,?,?,?,?)",
                (job["id"], platform, url, user["id"], now, job["account_id"], int(not ok),
                 note)).lastrowid
        else:
            pid = row["id"]
            c.execute("UPDATE posts SET video_url=?, updated_by=?, updated_at=?, not_ok=?, "
                      "reason=? WHERE id=?", (url, user["id"], now, int(not ok), note, pid))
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


def link_stats(s: Scope | None = None,
               account: str | None = None) -> dict[str, dict[str, Any]]:
    """Posted videos per seller link: {link_id: {"posts": n, "videos": distinct videos,
    "last_post": newest reported_at,
    "by_account": [{"account_id", "name", "n"}, most first]}}. With a scope, only reports of
    accounts it sees count; `account` narrows to one account id, "none" (no account)."""
    with db.conn() as c:
        rows = c.execute(
            "SELECT pl.link_id, p.account_id, a.name, COUNT(*) AS n, "
            "COUNT(DISTINCT p.job_id) AS vids, "
            "MAX(p.reported_at) AS last "
            "FROM post_links pl JOIN posts p ON p.id = pl.post_id "
            "LEFT JOIN accounts a ON a.id = p.account_id "
            "GROUP BY pl.link_id, p.account_id").fetchall()
    out: dict[str, dict[str, Any]] = {}
    for r in rows:
        aid = r["account_id"]
        if s is not None and not sees_account(s, aid):
            continue
        if account not in (None, "", "all") and (aid or "none") != account:
            continue
        st = out.setdefault(r["link_id"], {"posts": 0, "videos": 0, "last_post": None,
                                           "by_account": []})
        st["posts"] += r["n"]
        st["videos"] += r["vids"]  # one account per job: the sum stays distinct
        st["last_post"] = max(st["last_post"] or 0, r["last"] or 0) or None
        st["by_account"].append({"account_id": aid, "name": r["name"] or aid or "", "n": r["n"]})
    for st in out.values():
        st["by_account"].sort(key=lambda a: (-a["n"], a["name"]))
    return out


def stats_fields(st: dict[str, Any]) -> dict[str, Any]:
    """A link's post fields (0 / None / [] when unused)."""
    return {"posts": st.get("posts", 0), "videos": st.get("videos", 0),
            "last_post": st.get("last_post"),
            "by_account": st.get("by_account", [])}


def with_link_stats(product: dict[str, Any], stats: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """A copy of the product whose links carry `posts`, `last_post` and `by_account`."""
    out = dict(product)
    out["links"] = [{**lk, **stats_fields(stats.get(lk["id"], {}))}
                    for lk in product.get("links") or []]
    return out


def download_summaries(job_ids: list[str]) -> dict[str, dict[str, Any]]:
    """{job_id: {count, last_by, last_at}} in one query per 500 videos."""
    out: dict[str, dict[str, Any]] = {}
    with db.conn() as c:
        for i in range(0, len(job_ids), 500):
            chunk = job_ids[i:i + 500]
            marks = ",".join("?" * len(chunk))
            q = ("SELECT d.job_id, d.user_id, u.display_name, u.username, d.at FROM downloads d "
                 f"LEFT JOIN users u ON u.id = d.user_id WHERE d.job_id IN ({marks}) "
                 "ORDER BY d.at ASC, d.id ASC")
            for r in c.execute(q, chunk):  # oldest first, so the last row of a job is the newest
                s = out.setdefault(r["job_id"], {"count": 0, "last_by": None, "last_at": None})
                s.update(count=s["count"] + 1,
                         last_by=r["display_name"] or r["username"] or r["user_id"],
                         last_at=r["at"])
    return out


def upload_videos(jobs: list[dict[str, Any]], account: str | None = None,
                  state: str | None = None) -> list[dict[str, Any]]:
    """Jobs (newest first) that are ready or have any report, as Upload list rows."""
    states = upload_states([j["id"] for j in jobs])
    keep = [j for j in jobs if (_is_ready(j) or states[j["id"]] != "ready")
            and (not account or j.get("account_id") == account)
            and (not state or states[j["id"]] == state)]
    ids = [j["id"] for j in keep]
    dl = download_summaries(ids)
    accts = {a["id"]: a["name"] for a in accounts.list_accounts()}
    return [{"id": j["id"], "video_id": j.get("video_id"), "product_id": j.get("product_id"),
             "product_name": j.get("product_name"), "account_id": j.get("account_id"),
             "account_name": accts.get(j.get("account_id") or ""), "state": states[j["id"]],
             "status": j.get("status"), "download_name": filenames.download_name(j),
             "ready": bool(j.get("ready")), "has_cover": bool(j.get("thumbnails")),
             "downloads": dl.get(j["id"], {"count": 0, "last_by": None, "last_at": None}),
             "posts": get_posts(j["id"]),
             "video_name": Path(j["video"]).name, "n_thumbs": len(j.get("thumbnails") or []),
             "chosen_thumb": j.get("chosen_thumb"), "updated": j.get("updated"),
             "created": j.get("created"), "ready_at": j.get("ready")} for j in keep]


def videos_for_link(link_id: str, s: Scope | None = None,
                    account: str | None = None) -> list[dict[str, Any]]:
    """The posted videos that carry a seller link, newest report first: one row per video and
    platform. With a scope, only reports of accounts it sees; `account` narrows like link_stats."""
    with db.conn() as c:
        rows = c.execute(
            "SELECT p.job_id, p.platform, p.video_url, p.account_id, p.reported_at, "
            "COALESCE(NULLIF(ru.display_name, ''), ru.username, p.reported_by) AS rname, "
            "a.name AS aname, j.product_id, j.product_name, j.video, j.video_id, j.thumbnails, "
            "j.chosen_thumb, j.updated "
            "FROM post_links pl JOIN posts p ON p.id = pl.post_id "
            "LEFT JOIN jobs j ON j.id = p.job_id LEFT JOIN users ru ON ru.id = p.reported_by "
            "LEFT JOIN accounts a ON a.id = p.account_id WHERE pl.link_id=? "
            "ORDER BY p.reported_at DESC, p.id DESC", (link_id,)).fetchall()
    return [{"job_id": r["job_id"], "platform": r["platform"], "video_url": r["video_url"],
             "account_id": r["account_id"], "account_name": r["aname"],
             "reported_at": r["reported_at"], "reported_by_name": r["rname"],
             "product_id": r["product_id"], "product_name": r["product_name"],
             "video_name": Path(r["video"]).name if r["video"] else None,
             "video_id": r["video_id"], "n_thumbs": len(json.loads(r["thumbnails"] or "[]")),
             "chosen_thumb": r["chosen_thumb"], "updated": r["updated"]}
            for r in rows if (s is None or sees_account(s, r["account_id"]))
            and (account in (None, "", "all") or (r["account_id"] or "none") == account)]
