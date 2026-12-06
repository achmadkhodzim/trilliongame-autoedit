"""Adding Shopee links to the product library in the background, one at a time.

The Products page posts a batch of links and polls the list, so progress survives leaving
the page. Kept in memory: a backend restart forgets finished rows and unstarted links.
"""

from __future__ import annotations

import re
import threading
import time
from typing import Any

from . import events, worker

_items: list[dict[str, Any]] = []
_lock = threading.Lock()
_thread: threading.Thread | None = None


def items() -> list[dict[str, Any]]:
    with _lock:
        return [dict(i) for i in _items]


def add(urls: list[str]) -> list[dict[str, Any]]:
    """Queue links (duplicates of a waiting/running link are ignored; a finished or failed
    one is queued again)."""
    global _thread
    with _lock:
        for u in urls:
            u = u.strip()
            if not u or any(i["url"] == u and i["state"] in ("waiting", "adding")
                            for i in _items):
                continue
            _items[:] = [i for i in _items if i["url"] != u]
            _items.append({"url": u, "state": "waiting", "id": None, "name": None,
                           "incomplete": False, "error": None, "queued": time.time()})
        if _thread is None:  # set back to None (under the lock) when the runner goes idle
            _thread = threading.Thread(target=_run, name="product-import", daemon=True)
            _thread.start()
    return items()


def clear() -> list[dict[str, Any]]:
    """Forget finished and failed rows."""
    with _lock:
        _items[:] = [i for i in _items if i["state"] in ("waiting", "adding")]
    return items()


def _next() -> dict[str, Any] | None:
    """The next waiting row (marked adding), or None after marking the runner idle."""
    global _thread
    with _lock:
        for i in _items:
            if i["state"] == "waiting":
                i["state"] = "adding"
                return i
        _thread = None
    return None


def _run() -> None:
    while (item := _next()) is not None:
        try:
            p = worker.run_engine_sync(["product", item["url"]], timeout=240)
            upd = {"state": "added", "id": p.get("id"), "name": p.get("name"),
                   "incomplete": bool(p.get("incomplete"))}
        except Exception as e:  # noqa: BLE001 - shown on the row
            msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
            msg = re.sub(r"^\w+(Error|Exception): ", "", msg)
            upd = {"state": "failed", "error": msg[:300]}
        with _lock:
            item.update(upd)
        if upd["state"] == "added":
            name = (upd["name"] or upd["id"] or item["url"])[:120]
            events.emit("warning" if upd["incomplete"] else "success", "Product added",
                        name + (" — name or photo missing" if upd["incomplete"] else ""),
                        "/products", "product_added",
                        {"name": name, "incomplete": upd["incomplete"]})
        else:
            url = item["url"][:80]
            events.emit("error", "Couldn't add product", f"{url} — {upd['error']}",
                        "/products", "product_add_failed", {"url": url, "error": upd["error"]})
