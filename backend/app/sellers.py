"""Seller stats: distinct posted videos per seller and per seller x product."""
from __future__ import annotations

from typing import Any

from . import db
from . import products as prod
from .scope import Scope, sees_account


def seller_key(platform: str, shop_id: str | None, seller: str | None) -> str:
    """`platform:shop_id`, else `platform:name:<trimmed lowercased seller>`, else none."""
    if shop_id:
        return f"{platform}:{shop_id}"
    name = (seller or "").strip().lower()
    return f"{platform}:name:{name}" if name else f"{platform}:none"


def seller_videos(s: Scope | None = None, account: str | None = None) -> dict[str, dict[str, Any]]:
    """{key: {"videos", "last_post", "products": {product_id: {"videos", "last_post"}}}}, each
    video (job) counted once per seller and once per seller x the link's product. Scope and
    `account` filter as posts.link_stats does."""
    meta: dict[str, tuple[str, str]] = {}  # link id -> (seller key, product id)
    for p in prod.list_products():
        for lk in p.get("links") or []:
            meta[lk["id"]] = (seller_key(lk.get("platform") or "", lk.get("shop_id"),
                                         lk.get("seller")), p["id"])
    with db.conn() as c:
        rows = c.execute(
            "SELECT pl.link_id, p.job_id, p.account_id, p.reported_at "
            "FROM post_links pl JOIN posts p ON p.id = pl.post_id").fetchall()
    jobs: dict[tuple[str, str | None], dict[str, float | None]] = {}
    for r in rows:
        if r["link_id"] not in meta:
            continue
        aid = r["account_id"]
        if s is not None and not sees_account(s, aid):
            continue
        if account not in (None, "", "all") and (aid or "none") != account:
            continue
        key, pid = meta[r["link_id"]]
        for slot in ((key, None), (key, pid)):
            d = jobs.setdefault(slot, {})
            d[r["job_id"]] = max(d.get(r["job_id"]) or 0, r["reported_at"] or 0) or None
    out: dict[str, dict[str, Any]] = {}
    for (key, pid), d in sorted(jobs.items(), key=lambda kv: (kv[0][0], kv[0][1] or "")):
        last = max((v or 0 for v in d.values()), default=0) or None
        entry = {"videos": len(d), "last_post": last}
        if pid is None:
            out.setdefault(key, {"products": {}}).update(entry)
        else:
            out.setdefault(key, {"products": {}})["products"][pid] = entry
    return out
