"""Riset produk (owner only): every seller link as one flat row with its Shopee numbers, the
reading of an earlier day (for the trend), the videos made with it and its open task."""

from __future__ import annotations

from typing import Any

from afstore import products as store

from . import posts, tasks
from . import products as prod
from .scope import Scope


def rows(s: Scope | None, account: str | None = None) -> list[dict[str, Any]]:
    use = posts.link_stats(s, account)
    open_tasks = tasks.open_for_links(account)
    with prod.db() as c:
        products = store.list_products(c)
        prev = store.previous_stats(c)
    out: list[dict[str, Any]] = []
    for p in products:
        for lk in p.get("links") or []:
            u = posts.stats_fields(use.get(lk["id"], {}))
            before = prev.get(lk["item_id"] or "")
            out.append({
                **{k: lk.get(k) for k in ("id", "product_id", "platform", "url", "seller",
                                          "item_id", "shop_id", "active", "created", "image",
                                          "item_title", "stats", "stats_at")},
                "product_name": p.get("name"),
                "prev_sold_month": before[0].get("sold_month") if before else None,
                "prev_at": before[1] if before else None,
                "videos": u.get("videos", 0), "posts": u.get("posts", 0),
                "last_post": u.get("last_post"),
                "task": open_tasks.get(lk["id"]),
            })
    return out
