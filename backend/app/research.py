"""Shopee research items from the Chrome helper: look up which are already linked and save the
numbers (sales, commission) onto a product link.

An item that is not on any product becomes a new product (engine `product-page`) in the
background, one at a time. Items sent as one group (target "group", the same `group` key) become
ONE new product: the first is made into it, the others wait and are then linked to it. Kept in
memory like `imports.py`: a restart forgets finished rows and unstarted items.
"""

from __future__ import annotations

import re
import threading
import time
from typing import Any

from afstore import products as store

from . import events, worker
from .products import db

_items: list[dict[str, Any]] = []
_jobs: dict[str, dict[str, Any]] = {}  # item_id -> the save request of a waiting/adding row
_lock = threading.Lock()
_thread: threading.Thread | None = None


def known(item_ids: list[str]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    with db() as c:
        for iid in item_ids:
            lk = store.link_for_item(c, iid)
            if lk:
                p = store.get_product(c, lk["product_id"])
                out[iid] = {"product_id": lk["product_id"],
                            "product_name": p["name"] if p else None}
    return out


def _finish(c: Any, item: dict[str, Any]) -> None:
    """Seller (only where empty), photo, listing title and the latest numbers of a linked item."""
    lk = store.link_for_item(c, item["item_id"])
    if lk and item.get("seller"):
        c.execute("UPDATE product_links SET seller=? WHERE id=? AND (seller IS NULL OR seller='')",
                  (item["seller"], lk["id"]))
        c.commit()
    store.save_item_image(c, item["item_id"], item.get("image"))
    store.save_item_title(c, item["item_id"], item.get("name"))
    store.save_item_stats(c, item["item_id"], item.get("stats") or {},
                          at=item.get("captured_at") or time.time())


def _result(iid: str, state: str, pid: str | None = None, error: str | None = None
            ) -> dict[str, Any]:
    return {"item_id": iid, "state": state, "product_id": pid, "error": error}


def _open(iid: str) -> bool:
    """Call under _lock: the item is already waiting or being made into a product."""
    return iid in _jobs or any(i["item_id"] == iid and i["state"] in ("waiting", "adding")
                               for i in _items)


def _queue(it: dict[str, Any], leader: str | None = None) -> None:
    """Call under _lock: a row for the item; a group's follower rows name their leader."""
    iid = it["item_id"]
    _items[:] = [i for i in _items if i["item_id"] != iid]
    row = {"item_id": iid, "name": it.get("name"), "state": "waiting", "product_id": None,
           "error": None, "queued": time.time()}
    if leader:
        row["leader"] = leader
    _items.append(row)


def save(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    global _thread
    results: list[dict[str, Any]] = []
    groups: dict[str, list[dict[str, Any]]] = {}
    with db() as c:
        for it in items:
            iid, shop = it["item_id"], it["shop_id"]
            held = store.link_for_item(c, iid)
            if held:
                try:
                    _finish(c, it)
                    results.append(_result(iid, "updated", held["product_id"]))
                except Exception as e:  # noqa: BLE001 - this item only
                    results.append(_result(iid, "failed", held["product_id"], _one_line(e)))
            elif it.get("target") == "existing":
                pid = it.get("product_id")
                if not pid:
                    results.append(_result(iid, "failed", None, "no product chosen"))
                elif not store.get_product(c, pid):
                    results.append(_result(iid, "failed", pid, f"unknown product {pid}"))
                else:
                    try:
                        store.add_link(c, pid, f"https://shopee.co.id/product/{shop}/{iid}",
                                       item_id=iid, shop_id=shop)
                        _finish(c, it)
                        results.append(_result(iid, "linked", pid))
                    except store.LinkExists as e:
                        results.append(_result(iid, "updated", e.product_id))
                    except Exception as e:  # noqa: BLE001 - this item only
                        results.append(_result(iid, "failed", pid, _one_line(e)))
            elif it.get("target") == "group" and it.get("group"):
                groups.setdefault(str(it["group"]), []).append(it)
                results.append(_result(iid, "queued"))
            else:
                with _lock:
                    if not _open(iid):
                        _queue(it)
                        _jobs[iid] = it
                results.append(_result(iid, "queued"))
    with _lock:
        for members in groups.values():
            fresh = [it for it in members if not _open(it["item_id"])]
            if not fresh:
                continue
            lead, rest = fresh[0], fresh[1:]
            _queue(lead)
            for f in rest:
                _queue(f, leader=lead["item_id"])
            _jobs[lead["item_id"]] = {**lead, "followers": rest}
    with _lock:
        if _jobs and _thread is None:  # set back to None (under the lock) when idle
            _thread = threading.Thread(target=_run, name="research-save", daemon=True)
            _thread.start()
    return results


def saves() -> list[dict[str, Any]]:
    with _lock:
        return [dict(i) for i in _items]


def _next() -> dict[str, Any] | None:
    global _thread
    with _lock:
        for i in _items:
            if i["state"] == "waiting" and not i.get("leader"):
                i["state"] = "adding"
                return i
        _thread = None
    return None


def _one_line(e: Exception) -> str:
    msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
    return re.sub(r"^\w+(Error|Exception): ", "", msg)[:300]


def _process(row: dict[str, Any]) -> dict[str, Any]:
    it = _jobs[row["item_id"]]
    args = ["product-page", it["item_id"], "--shop", it["shop_id"]]
    # the owner names helper-made products with the Shopee title they picked, not an AI name
    for flag, v in (("--title", it.get("name")), ("--name", it.get("name")),
                    ("--image", it.get("image"))):
        if v:
            args += [flag, v]
    p = worker.run_engine_sync(args, timeout=240)
    upd: dict[str, Any] = {"state": "added", "product_id": p.get("id")}
    try:
        with db() as c:
            _finish(c, it)
    except Exception as e:  # noqa: BLE001 - the product exists; say the numbers didn't save
        upd["error"] = f"product added, numbers not saved: {_one_line(e)}"[:300]
    return upd


def _join(f: dict[str, Any], lead: dict[str, Any]) -> dict[str, Any]:
    """A group follower after its leader: linked to the leader's new product, or failed with it."""
    pid = lead.get("product_id")
    if lead.get("state") != "added" or not pid:
        why = lead.get("error") or "no product id"
        return {"state": "failed", "error": f"the group's new product failed: {why}"[:300]}
    try:
        with db() as c:
            try:
                store.add_link(c, pid, f"https://shopee.co.id/product/{f['shop_id']}/{f['item_id']}",
                               item_id=f["item_id"], shop_id=f["shop_id"])
            except store.LinkExists as e:  # linked meanwhile: its numbers go where it is
                pid = e.product_id
            _finish(c, f)
        return {"state": "added", "product_id": pid, "joined": True}
    except Exception as e:  # noqa: BLE001 - this item only
        return {"state": "failed", "product_id": pid, "error": _one_line(e)}


def _run() -> None:
    global _thread
    try:
        while (row := _next()) is not None:
            followers = _jobs[row["item_id"]].get("followers") or []
            try:
                upd = _process(row)
            except Exception as e:  # noqa: BLE001 - shown on the row
                upd = {"state": "failed", "error": _one_line(e)}
            with _lock:
                row.update(upd)
                _jobs.pop(row["item_id"], None)
            for f in followers:
                fupd = _join(f, upd)
                with _lock:
                    for i in _items:
                        if i["item_id"] == f["item_id"] and i.get("leader") == row["item_id"]:
                            i.update(fupd)
            try:
                if upd["state"] == "added":
                    warn = (upd.get("error") or "")[:120]
                    events.emit("warning" if warn else "success", "Product saved from Shopee",
                                (warn or row["name"] or "")[:120], "/products", "research_saved",
                                {"name": (row["name"] or "")[:120], "warning": warn})
                else:
                    events.emit("error", "Couldn't save product",
                                f"{row['item_id']} — {upd['error']}", "/products",
                                "research_failed", {"item_id": row["item_id"],
                                                    "error": upd["error"]})
            except Exception:  # noqa: BLE001, S110 - a notification must not stop the queue
                pass
    finally:
        with _lock:
            if _thread is threading.current_thread():
                _thread = None
