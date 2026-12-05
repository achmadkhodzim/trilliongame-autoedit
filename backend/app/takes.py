"""Takes: video files in input/ or directly inside an account folder under input/."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from . import accounts, db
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


def list_takes() -> list[dict[str, Any]]:
    used: dict[str, int] = {}
    for j in db.list_jobs(1000):
        k = rel(j["video"])
        used[k] = used.get(k, 0) + 1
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
    found.sort(key=lambda x: x[0].stat().st_mtime, reverse=True)
    out = []
    for p, a in found:
        st, name = p.stat(), rel(p)
        out.append({"name": name, "account_id": a["id"] if a else None,
                    "account_name": a["name"] if a else None,
                    "size_mb": round(st.st_size / 1e6, 1), "modified": st.st_mtime,
                    "jobs": used.get(name, 0)})
    return out
