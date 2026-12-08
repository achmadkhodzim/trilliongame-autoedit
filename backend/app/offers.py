"""Commission for saved products: the dashboard asks, the Chrome helper reads.

The dashboard's "Update data" lists Shopee links whose affiliate offer was never read (or the
links of the products picked). The helper takes them with its next `GET /api/shopee/pending`,
reads each offer page in its own offer queue (one tab, one page at a time) and posts every
result to `POST /api/shopee/offer`. A list handed out and not answered within LEASE is handed
out again (the helper skips ids already in its queue). In memory like `research.py`: a restart
forgets the list.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any

from afstore import products as store

from .products import db

LEASE = 900  # seconds a handed-out item waits for its answer before it is handed out again
OPEN = ("waiting", "sent")

_rows: dict[str, dict[str, Any]] = {}  # item_id -> {item_id, product_id, state, at}
_lock = threading.Lock()


def needs_offer(link: dict[str, Any]) -> bool:
    """An active Shopee link with an item id whose offer was never read."""
    s = link.get("stats") or {}
    return (link.get("platform") == "shopee" and bool(link.get("active"))
            and bool(link.get("item_id")) and s.get("commission") is None
            and s.get("commission_pct") is None and not s.get("no_offer"))


def needs_sales(link: dict[str, Any]) -> bool:
    """An active Shopee link without sales numbers (read from its product page)."""
    s = link.get("stats") or {}
    return (link.get("platform") == "shopee" and bool(link.get("active"))
            and s.get("sold_month") is None and s.get("sold_total") is None)


def _links(product_ids: list[str] | None) -> list[dict[str, Any]]:
    with db() as c:
        products = store.list_products(c)
    if product_ids is None:
        return [lk for p in products for lk in p["links"] if needs_offer(lk)]
    want = set(product_ids)
    return [lk for p in products if p["id"] in want for lk in p["links"]
            if lk.get("platform") == "shopee" and lk.get("active") and lk.get("item_id")]


def request(product_ids: list[str] | None) -> dict[str, Any]:
    """Queue the offers to read: every link that never had one, or every link of these
    products (read again even when known). Items already waiting are not counted twice."""
    links = _links(product_ids)
    now = time.time()
    with _lock:
        if not any(r["state"] in OPEN for r in _rows.values()):
            _rows.clear()  # a new run: the last run's results leave the progress line
        added = 0
        for lk in links:
            iid = str(lk["item_id"])
            if iid in _rows and _rows[iid]["state"] in OPEN:
                continue
            _rows[iid] = {"item_id": iid, "product_id": lk["product_id"], "state": "waiting",
                          "at": now}
            added += 1
    return {"added": added, **progress()}


def hand_out(hold: Callable[[str], bool] = lambda _iid: False) -> list[str]:
    """Item ids for the helper: those waiting, and those sent too long ago without an answer;
    `hold(item_id)` keeps one back (its product page is read first)."""
    now = time.time()
    out = []
    with _lock:
        for r in _rows.values():
            if hold(r["item_id"]):
                continue
            if r["state"] == "waiting" or (r["state"] == "sent" and now - r["at"] >= LEASE):
                r.update(state="sent", at=now)
                out.append(r["item_id"])
    return out


def result(item_id: str, stats: dict[str, Any] | None, seller: str | None,
           captured_at: float | None, error: str | None = None) -> dict[str, Any]:
    """The helper's answer for one offer page: its numbers, or why there were none."""
    state = "failed"
    if error is None and stats is not None:
        clean = {k: stats.get(k) for k in ("creators", "commission", "commission_pct")}
        clean["no_offer"] = bool(stats.get("no_offer"))
        with db() as c:
            lk = store.link_for_item(c, item_id)
            if lk:
                if seller:
                    c.execute("UPDATE product_links SET seller=? WHERE id=? "
                              "AND (seller IS NULL OR seller='')", (seller[:200], lk["id"]))
                    c.commit()
                store.save_item_stats(c, item_id, clean, at=captured_at or time.time())
        state = "no_offer" if clean["no_offer"] else "done"
    with _lock:
        r = _rows.get(item_id)
        if r:
            r.update(state=state, at=time.time(), error=error)
    return progress()


def stop(item_ids: list[str] | None = None) -> dict[str, Any]:
    """The helper's Stop (these ids, or all): not handed out again."""
    with _lock:
        for r in _rows.values():
            if r["state"] in OPEN and (item_ids is None or r["item_id"] in item_ids):
                r.update(state="stopped", at=time.time())
    return progress()


def progress() -> dict[str, int]:
    with _lock:
        rows = list(_rows.values())
    count = {s: sum(1 for r in rows if r["state"] == s)
             for s in ("waiting", "sent", "done", "no_offer", "failed", "stopped")}
    return {"total": len(rows), **count}
