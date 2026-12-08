"""Talking to the autoeditaff Chrome extension, which fills product names and photos.

Shopee product pages only load in a logged-in browser, so the user's own Chrome (with the
extension in `extension/`) opens one product page at a time, reads the name and main photo
from the data the page loads anyway, and posts them here. In memory: the extension's last
heartbeat, and per-product attempts so a page that never yields data is not retried forever.
"""

from __future__ import annotations

import threading
import time
from typing import Any

from . import products as prod

LEASE = 300  # seconds a handed-out product is not handed out again
MAX_FAILS = 3
ONLINE = 90  # heartbeat age that still counts as connected

_lock = threading.Lock()
_status: dict[str, Any] = {"state": None, "message": None, "seen": None, "version": None}
_leased: dict[str, float] = {}
_fails: dict[str, int] = {}
_recent: list[dict[str, Any]] = []
# Links whose product page the dashboard asked to read again (Update data): item id ->
# {"shop_id", "product_id"}. Served after the products that still miss a name or photo.
_refresh: dict[str, dict[str, Any]] = {}
_refresh_total = 0  # pages asked in the current Update data run (left: len(_refresh))


def _incomplete() -> list[dict[str, Any]]:
    from pathlib import Path

    out = []
    for p in prod.list_products():
        photo = p.get("ref_photo") and Path(p["ref_photo"]).exists()
        # the Shopee title too: the cover title suggestion reads the product type from it
        if not p.get("name") or not photo or (p.get("shop_id") and not p.get("title")):
            # one row per product, keyed by the Shopee item id the extension opens and posts
            lk = next((lk for lk in p["links"] if lk["platform"] == "shopee" and lk["active"]
                       and lk.get("item_id") and lk.get("shop_id")), None)
            out.append({"id": lk["item_id"] if lk else p["id"], "product_id": p["id"],
                        "shop_id": lk["shop_id"] if lk else None, "name": p.get("name")})
    return out


def _counts(inc: list[dict[str, Any]]) -> dict[str, int]:
    with _lock:
        refresh = sum(1 for i in _refresh if _fails.get(i, 0) < MAX_FAILS)
        return {
            "left": sum(1 for p in inc if p.get("shop_id")
                        and _fails.get(p["id"], 0) < MAX_FAILS) + refresh,
            "refresh": refresh,
            "missing_shop": sum(1 for p in inc if not p.get("shop_id")),
            "gave_up": sum(1 for p in inc if _fails.get(p["id"], 0) >= MAX_FAILS),
        }


def page_waiting(item_id: str) -> bool:
    """Update data still has to read this item's product page (not failed yet)."""
    with _lock:
        return item_id in _refresh and not _fails.get(item_id)


def pending(lease: bool = True) -> dict[str, Any]:
    """The next product the extension should open (leased for a while), or None; with
    `lease=False` only the counts."""
    inc = _incomplete()
    now = time.time()
    item = None
    if not lease:
        return {"item": None, **_counts(inc)}
    with _lock:
        for p in inc:
            pid = p["id"]
            if (not p.get("shop_id") or _fails.get(pid, 0) >= MAX_FAILS
                    or now - _leased.get(pid, 0) < LEASE):
                continue
            _leased[pid] = now
            item = {"item_id": pid, "shop_id": p["shop_id"],
                    "page": f"https://shopee.co.id/product/{p['shop_id']}/{pid}"}
            break
        if item is None:
            for iid, r in list(_refresh.items()):
                if _fails.get(iid, 0) >= MAX_FAILS:
                    _refresh.pop(iid, None)  # gave up: Update data asks again
                    continue
                if now - _leased.get(iid, 0) < LEASE:
                    continue
                _leased[iid] = now
                item = {"item_id": iid, "shop_id": r["shop_id"], "refresh": True,
                        "page": f"https://shopee.co.id/product/{r['shop_id']}/{iid}"}
                break
    return {"item": item, **_counts(inc)}


def refresh(links: list[dict[str, Any]]) -> int:
    """Queue these Shopee links' product pages to be read again; returns how many joined."""
    global _refresh_total
    n = 0
    with _lock:
        if not _refresh:
            _refresh_total = 0  # a new run
        for lk in links:
            iid, shop = str(lk.get("item_id") or ""), str(lk.get("shop_id") or "")
            if not iid or not shop or iid in _refresh:
                continue
            _refresh[iid] = {"shop_id": shop, "product_id": lk.get("product_id")}
            _fails.pop(iid, None)
            n += 1
        _refresh_total += n
    return n


def done(item_id: str, entry: dict[str, Any] | None, error: str | None = None) -> None:
    with _lock:
        _leased.pop(item_id, None)
        if entry is not None and not entry.get("incomplete"):
            _fails.pop(item_id, None)
            _refresh.pop(item_id, None)
        else:
            _fails[item_id] = _fails.get(item_id, 0) + 1
        _recent.insert(0, {"item_id": item_id, "name": (entry or {}).get("name"),
                           "ok": entry is not None and not entry.get("incomplete"),
                           "error": error, "at": time.time()})
        del _recent[10:]


def retry_all() -> None:
    with _lock:
        _fails.clear()
        _leased.clear()


def heartbeat(state: str, message: str | None, version: str | None) -> None:
    with _lock:
        _status.update(state=state[:40], message=(message or "")[:300] or None,
                       seen=time.time(), version=(version or "")[:20] or None)


def status() -> dict[str, Any]:
    inc = _incomplete()
    with _lock:
        s = dict(_status)
        recent = [dict(r) for r in _recent]
        pages = {"total": _refresh_total, "left": len(_refresh)}
    s["connected"] = bool(s["seen"] and time.time() - s["seen"] < ONLINE)
    return {**s, **_counts(inc), "recent": recent, "pages": pages}
