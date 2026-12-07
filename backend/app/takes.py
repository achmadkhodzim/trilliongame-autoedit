"""Takes: video files in input/ or directly inside an account folder under input/."""

from __future__ import annotations

import threading
import time
import traceback
from pathlib import Path
from typing import Any

from . import accounts, db, events
from .config import VIDEO_EXT, input_dir


def rel(p: str | Path) -> str:
    """The take's name relative to input/, with '/'. A path outside input/ gives its file name."""
    p = Path(p)
    try:
        return p.resolve().relative_to(input_dir().resolve()).as_posix()
    except ValueError:
        return p.name


def folder_dir(folder: str) -> Path:
    """The on-disk directory of an account folder (matched case-insensitively)."""
    root = input_dir()
    for d in root.iterdir():
        if d.is_dir() and d.name.lower() == folder.lower():
            return d
    return root / folder


def resolve(name: str) -> Path:
    """The file a take name stands for. Doesn't require it to exist."""
    if not name or "\\" in name or ":" in name or name.startswith("/"):
        raise ValueError(f"bad take name: {name}")
    parts = name.split("/")
    if len(parts) > 2 or any(x in ("", ".", "..") for x in parts):
        raise ValueError(f"bad take name: {name}")
    if Path(parts[-1]).suffix.lower() not in VIDEO_EXT:
        raise ValueError(f"unsupported file type: {name}")
    if len(parts) == 1:
        return input_dir() / parts[0]
    if not any(a["folder"].lower() == parts[0].lower() for a in accounts.list_accounts()):
        raise ValueError(f"not an account folder: {parts[0]}")
    return folder_dir(parts[0]) / parts[1]


def _found() -> list[tuple[Path, dict[str, Any] | None]]:
    """Every take on disk with its account (None: straight in input/)."""
    places: list[tuple[Path, dict[str, Any] | None]] = [(input_dir(), None)]
    for a in accounts.list_accounts():
        d = folder_dir(a["folder"])
        if d.is_dir():
            places.append((d, a))
    found = []
    for d, a in places:
        for p in d.iterdir():
            if p.is_file() and p.suffix.lower() in VIDEO_EXT:
                found.append((p, a))
    return found


def _job_counts() -> dict[str, int]:
    used: dict[str, int] = {}
    for j in db.list_jobs(1000):
        k = rel(j["video"])
        used[k] = used.get(k, 0) + 1
    return used


SCANNED = "takes_scanned"  # setting: the first scan ran (it records what is there, quietly)


def scan(now: float | None = None) -> list[dict[str, Any]]:
    """Note when each take on disk was first seen and forget takes that are gone (one that
    comes back is new again). Returns the new takes nobody uploaded from the dashboard and
    that have no edit yet, which get a bell notification per account. The very first scan
    gives the takes already there their file time instead and reports none."""
    now = time.time() if now is None else now
    found = _found()
    on_disk = {rel(p): (p, a) for p, a in found}
    first = not db.get_setting(SCANNED, False)
    with db.conn() as c:
        known = {r[0] for r in c.execute("SELECT name FROM take_arrivals")}
        uploaded = {r[0] for r in c.execute("SELECT name FROM takes")}
        added = [n for n in on_disk if n not in known]
        for n in added:
            t = min(on_disk[n][0].stat().st_mtime, now) if first else now
            c.execute("INSERT OR IGNORE INTO take_arrivals (name, first_seen) VALUES (?,?)", (n, t))
        gone = [n for n in known if n not in on_disk]
        c.executemany("DELETE FROM take_arrivals WHERE name=?", [(n,) for n in gone])
    if first:
        db.set_setting(SCANNED, True)
        return []
    if not added:
        return []
    used = _job_counts()
    new = [{"name": n, "account_name": a["name"] if a else None,
            "account_id": a["id"] if a else None}
           for n in added if n not in uploaded and not used.get(n)
           for _, a in [on_disk[n]]]
    by: dict[tuple[str | None, str | None], list[str]] = {}
    for t in new:
        by.setdefault((t["account_name"], t["account_id"]), []).append(Path(t["name"]).stem)
    for (acc, acc_id), stems in by.items():
        where = f" in {acc}" if acc else " in input/"
        title = (f"New take{where}" if len(stems) == 1 else f"{len(stems)} new takes{where}")
        body = ", ".join(stems[:5]) + (f" +{len(stems) - 5}" if len(stems) > 5 else "")
        events.emit("info", title, body, "/", "new_takes",
                    {"account": acc, "account_id": acc_id, "n": len(stems),
                     "names": body})
    return new


def set_skipped(names: list[str], skip: bool, now: float | None = None) -> int:
    """Take takes off the to-edit queue (or put them back). Their files stay."""
    now = time.time() if now is None else now
    scan(now)  # a take that just arrived gets its row first
    with db.conn() as c:
        n = 0
        for name in names:
            n += c.execute("UPDATE take_arrivals SET skipped=? WHERE name=?",
                           (now if skip else None, name)).rowcount
    return n


def list_takes() -> list[dict[str, Any]]:
    scan()
    used = _job_counts()
    with db.conn() as c:
        seen = {r[0]: (r[1], r[2]) for r in c.execute(
            "SELECT name, first_seen, skipped FROM take_arrivals")}
    found = _found()
    found.sort(key=lambda x: x[0].stat().st_mtime, reverse=True)
    out = []
    for p, a in found:
        st, name = p.stat(), rel(p)
        arrived, skipped = seen.get(name, (st.st_mtime, None))
        out.append({"name": name, "account_id": a["id"] if a else None,
                    "account_name": a["name"] if a else None,
                    "size_mb": round(st.st_size / 1e6, 1), "modified": st.st_mtime,
                    "arrived": arrived, "skipped": bool(skipped),
                    "jobs": used.get(name, 0)})
    return out


WATCH_EVERY = 15  # seconds


def start_watch() -> None:
    """Scan the input folders in the background, so new takes reach the bell even when no
    dashboard is open."""
    def loop() -> None:
        while True:
            try:
                scan()
            except Exception:  # noqa: BLE001 - a folder mid-copy or gone: try again later
                traceback.print_exc()
            time.sleep(WATCH_EVERY)

    threading.Thread(target=loop, name="take-watch", daemon=True).start()
