"""The dashboard's day view: where every edit stands now, where it stood at the end of a past
moment, and what happened inside a time range. All plain SQL, grouped in Python."""

from __future__ import annotations

import json
import time
from datetime import datetime, timedelta
from typing import Any

from . import db, posts, scope, takes
from .scope import Scope

STAGES = ("new_takes", "editing", "to_review", "failed", "ready",
          "shopee_only", "tiktok_only", "both")
_POSTED = {frozenset({"shopee"}): "shopee_only", frozenset({"tiktok"}): "tiktok_only",
           frozenset({"shopee", "tiktok"}): "both"}
MAX_VIDEOS = 24


def _zero() -> dict[str, int]:
    return dict.fromkeys(STAGES, 0)


def _jobs(s: Scope, account: str | None,
          own: set[str] | None = None) -> list[dict[str, Any]]:
    w = scope.where(s, account)
    if w is None:
        return []
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            "SELECT id, video, video_id, product_id, product_name, status, finished, ready, "
            "created, updated, chosen_thumb, thumbnails FROM jobs WHERE " + w[0], w[1])]
    return [j for j in rows if own is None or takes.rel(j["video"]) in own]


def _posts(ids: set[str]) -> list[dict[str, Any]]:
    """Every post row of jobs in `ids` (job_id, platform, reported_at, not_ok)."""
    out: list[dict[str, Any]] = []
    found = sorted(ids)
    with db.conn() as c:
        for i in range(0, len(found), 500):
            chunk = found[i:i + 500]
            q = ("SELECT job_id, platform, reported_at, not_ok FROM posts WHERE job_id IN ("
                 + ",".join("?" * len(chunk)) + ")")
            out += [dict(r) for r in c.execute(q, chunk)]
    return out


def _n_thumbs(j: dict[str, Any]) -> int:
    try:
        return len(json.loads(j.get("thumbnails") or "[]"))
    except ValueError:
        return 0


def _can_post(j: dict[str, Any]) -> bool:
    """Ready to post by the Upload list's own rule: done, marked ready, with thumbnails."""
    return posts._is_ready({**j, "thumbnails": [0] * _n_thumbs(j)})


def _stage(j: dict[str, Any], posted: set[str], t: float | None) -> str | None:
    """The stage of one job now (t None) or at moment t; None = not counted. Posted stages
    only apply to a finished (done) job; a re-running one is Editing, a failed one Failed."""
    st = j["status"]
    if t is None:
        if st == "failed":
            return "failed"
        if st in ("queued", "running"):
            return "editing"
        if st != "done":
            return None
        if posted:
            return _POSTED.get(frozenset(posted))
        return "ready" if _can_post(j) else "to_review"
    if j["created"] > t or st == "canceled":
        return None
    fin = j["finished"]
    if st == "failed" and fin is not None and fin <= t:
        return "failed"
    if fin is None or fin > t:
        return "editing"
    if st != "done":
        return None
    if posted:
        return _POSTED.get(frozenset(posted))
    return "ready" if j["ready"] is not None and j["ready"] <= t and _can_post(j) else "to_review"


def _new_takes(s: Scope, account: str | None, t: float | None,
               own: set[str] | None = None) -> int:
    listed = [x for x in takes.list_takes() if scope.matches(s, x, account)
              and (own is None or x["name"] in own)]
    if t is None:
        return sum(1 for x in listed if x["jobs"] == 0 and not x["skipped"])
    names = {x["name"] for x in listed}
    with db.conn() as c:
        seen = {r["name"]: (r["first_seen"], r["skipped"])
                for r in c.execute("SELECT name, first_seen, skipped FROM take_arrivals")
                if r["name"] in names}
        made = [(r["video"], r["created"]) for r in c.execute("SELECT video, created FROM jobs")]
    first_job: dict[str, float] = {}
    for v, cr in made:
        k = takes.rel(v)
        first_job[k] = min(cr, first_job.get(k, cr))
    n = 0
    for name, (first, skipped) in seen.items():
        if first <= t and (skipped is None or skipped > t) and first_job.get(name, t + 1) > t:
            n += 1
    return n


def _stages(s: Scope, account: str | None, t: float | None,
            own: set[str] | None = None) -> dict[str, int]:
    jobs = _jobs(s, account, own)
    by_job: dict[str, set[str]] = {}
    for p in _posts({j["id"] for j in jobs}):
        if t is None or p["reported_at"] <= t:
            by_job.setdefault(p["job_id"], set()).add(p["platform"])
    out = _zero()
    for j in jobs:
        k = _stage(j, by_job.get(j["id"], set()), t)
        if k:
            out[k] += 1
    out["new_takes"] = _new_takes(s, account, t, own)
    return out


def stages_now(s: Scope, account: str | None,
               own: set[str] | None = None) -> dict[str, int]:
    return _stages(s, account, None, own)


def stages_at(t: float, s: Scope, account: str | None,
              own: set[str] | None = None) -> dict[str, int]:
    # Known gap: rebuilt from today's rows. A job re-edited since (finished moved forward) or a
    # post deleted/changed since shows as it is now; a deleted job vanishes from the past too,
    # and a take deleted from disk is not counted.
    return _stages(s, account, t, own)


def _local_midnight(d: datetime) -> float:
    return d.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


def _counts(jobs: list[dict[str, Any]], prs: list[dict[str, Any]], frm: float,
            to: float) -> dict[str, int]:
    return {"edited": sum(1 for j in jobs if j["status"] == "done"
                          and j["finished"] is not None and frm <= j["finished"] < to),
            "marked_ready": sum(1 for j in jobs if j["ready"] is not None
                                and frm <= j["ready"] < to),
            "shopee": sum(1 for p in prs if p["platform"] == "shopee" and not p["not_ok"]
                          and frm <= p["reported_at"] < to),
            "tiktok": sum(1 for p in prs if p["platform"] == "tiktok" and not p["not_ok"]
                          and frm <= p["reported_at"] < to)}


def totals(frm: float, to: float, s: Scope, account: str | None,
           own: set[str] | None = None) -> dict[str, int]:
    jobs = _jobs(s, account, own)
    return _counts(jobs, _posts({j["id"] for j in jobs}), frm, to)


def per_day(to: float, s: Scope, account: str | None, n: int = 14,
            own: set[str] | None = None) -> list[dict[str, Any]]:
    jobs = _jobs(s, account, own)
    prs = _posts({j["id"] for j in jobs})
    last = datetime.fromtimestamp(to - 1).date()
    out = []
    for i in range(n - 1, -1, -1):
        d = last - timedelta(days=i)
        a = _local_midnight(datetime.combine(d, datetime.min.time()))
        b = _local_midnight(datetime.combine(d + timedelta(days=1), datetime.min.time()))
        c = _counts(jobs, prs, a, b)
        out.append({"day": d.isoformat(), "edited": c["edited"], "shopee": c["shopee"],
                    "tiktok": c["tiktok"]})
    return out


def by_product(frm: float, to: float, s: Scope, account: str | None,
               now: float | None = None,
               own: set[str] | None = None) -> list[dict[str, Any]]:
    now = time.time() if now is None else now
    jobs = _jobs(s, account, own)
    prs = _posts({j["id"] for j in jobs})
    posts_of: dict[str, list[dict[str, Any]]] = {}
    for p in prs:
        posts_of.setdefault(p["job_id"], []).append(p)
    rows: dict[str | None, dict[str, Any]] = {}
    for j in jobs:
        mine = posts_of.get(j["id"], [])
        c = _counts([j], mine, frm, to)
        stage_now = _stage(j, {p["platform"] for p in mine}, None)
        then = None
        if to <= now:
            then = _stage(j, {p["platform"] for p in mine if p["reported_at"] <= to}, to)
        touched = c["edited"] or c["shopee"] or c["tiktok"]
        key = j["product_id"] or None
        if not touched and stage_now != "ready" and then != "ready":
            continue
        r = rows.setdefault(key, {
            "product_id": key, "product_name": j["product_name"], "edited": 0, "shopee": 0,
            "tiktok": 0, "to_post_now": 0, "to_post_then": None if to > now else 0,
            "_videos": []})
        r["product_name"] = r["product_name"] or j["product_name"]
        r["edited"] += c["edited"]
        r["shopee"] += c["shopee"]
        r["tiktok"] += c["tiktok"]
        r["to_post_now"] += stage_now == "ready"
        if r["to_post_then"] is not None:
            r["to_post_then"] += then == "ready"
        if touched:
            r["_videos"].append(j)
    out = []
    for r in rows.values():
        if not (r["edited"] or r["shopee"] or r["tiktok"]):
            continue
        vids = sorted(r.pop("_videos"), key=lambda j: j["updated"], reverse=True)[:MAX_VIDEOS]
        states = posts.upload_states([j["id"] for j in vids])
        r["videos"] = [{"id": j["id"], "video_id": j["video_id"], "n_thumbs": _n_thumbs(j),
                        "chosen_thumb": j["chosen_thumb"], "updated": j["updated"],
                        "upload_state": states[j["id"]]} for j in vids]
        out.append(r)
    out.sort(key=lambda r: (-(r["edited"] + r["shopee"] + r["tiktok"]),
                            (r["product_name"] or "").lower()))
    return out


def daybook(frm: float, to: float, s: Scope, account: str | None,
            own: set[str] | None = None) -> dict[str, Any]:
    now = time.time()
    return {"now": stages_now(s, account, own),
            "then": stages_at(to, s, account, own) if to <= now else None,
            "totals": totals(frm, to, s, account, own),
            "days": per_day(to, s, account, own=own),
            "products": by_product(frm, to, s, account, now, own)}
