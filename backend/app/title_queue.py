"""Cover title suggestions for many products, made in the background one at a time.

The Products page queues products (one or a selection), polls the list, and the user picks
a title for each ready product one by one; a picked or skipped product leaves the list.
Kept in memory: a backend restart forgets the list.
"""

from __future__ import annotations

import re
import threading
import time
from typing import Any

from . import events, products, worker

_items: list[dict[str, Any]] = []
_lock = threading.Lock()
_thread: threading.Thread | None = None


def items() -> list[dict[str, Any]]:
    with _lock:
        return [dict(i) for i in _items]


def add(ids: list[str]) -> list[dict[str, Any]]:
    """Queue products (one already waiting or working is not queued twice; a ready or
    failed one is asked again)."""
    global _thread
    with _lock:
        for pid in ids:
            pid = str(pid).strip()
            if not pid or any(i["id"] == pid and i["state"] in ("waiting", "working")
                              for i in _items):
                continue
            _items[:] = [i for i in _items if i["id"] != pid]
            _items.append({"id": pid, "state": "waiting", "title": None, "options": [],
                           "error": None, "queued": time.time()})
        if _thread is None:  # set back to None (under the lock) when the runner goes idle
            _thread = threading.Thread(target=_run, name="title-suggest", daemon=True)
            _thread.start()
    return items()


def remove(pid: str) -> list[dict[str, Any]]:
    """Done with a product (picked, kept or skipped). A waiting one is dropped too."""
    with _lock:
        _items[:] = [i for i in _items if i["id"] != pid or i["state"] == "working"]
    return items()


def clear() -> list[dict[str, Any]]:
    """Forget everything not being worked on right now."""
    with _lock:
        _items[:] = [i for i in _items if i["state"] == "working"]
    return items()


def _next() -> dict[str, Any] | None:
    global _thread
    with _lock:
        for i in _items:
            if i["state"] == "waiting":
                i["state"] = "working"
                return i
        _thread = None
    return None


def _run() -> None:
    while (item := _next()) is not None:
        try:
            r = worker.run_engine_sync(["title", item["id"]], timeout=180)
            upd = {"state": "ready", "title": r.get("title"),
                   "options": list(r.get("options") or [r.get("title")])}
        except Exception as e:  # noqa: BLE001 - shown on the row
            msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
            upd = {"state": "failed", "error": re.sub(r"^\w+(Error|Exception): ", "", msg)[:300]}
        with _lock:
            item.update(upd)
        p = products.get(item["id"]) or {}
        name = (p.get("name") or item["id"])[:80]
        if upd["state"] == "ready":
            events.emit("success", "Cover title ready", f"{name} — pick one", "/products",
                        "title_ready", {"name": name})
        else:
            events.emit("error", "Cover title failed", f"{name} — {upd['error']}", "/products",
                        "title_failed", {"name": name, "error": upd["error"]})
