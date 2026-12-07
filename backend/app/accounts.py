"""Accounts: a seller identity with its own folder under MEDIA_ROOT/input."""

from __future__ import annotations

import re
import time
from pathlib import Path
from typing import Any

from . import db
from .config import input_dir
from .errors import coded

_FOLDER = re.compile(r"[a-z0-9_-]{1,40}")
_COLS = "id, name, folder, studio, shopee_username, tiktok_username, active, created"


def _row(r: Any) -> dict[str, Any]:
    d = dict(r)
    d["active"] = bool(d["active"])
    return d


def create_account(name: str, folder: str, studio: str = "", shopee_username: str = "",
                   tiktok_username: str = "") -> dict[str, Any]:
    from afstore.products import next_id

    name = (name or "").strip()
    if not name:
        raise coded(ValueError("Name is required"), "name_required")
    folder = folder or ""
    if not _FOLDER.fullmatch(folder):
        raise coded(ValueError("Folder must be 1-40 characters: lowercase letters, digits, "
                               "- or _"), "bad_folder")
    with db.conn() as c:
        if c.execute("SELECT 1 FROM accounts WHERE lower(folder)=?", (folder.lower(),)).fetchone():
            raise coded(ValueError("That folder is already used by another account"),
                        "folder_taken")
        root = input_dir()
        if not any(p.is_dir() and p.name.lower() == folder for p in root.iterdir()):
            (root / folder).mkdir(parents=True, exist_ok=True)
        aid = next_id(c, "A")
        c.execute("INSERT INTO accounts (id, name, folder, studio, shopee_username, "
                  "tiktok_username, active, created) VALUES (?,?,?,?,?,?,1,?)",
                  (aid, name, folder, (studio or "").strip(), (shopee_username or "").strip(),
                   (tiktok_username or "").strip(), time.time()))
        return _row(c.execute(f"SELECT {_COLS} FROM accounts WHERE id=?", (aid,)).fetchone())


def list_accounts(active_only: bool = False) -> list[dict[str, Any]]:
    q = f"SELECT {_COLS} FROM accounts" + (" WHERE active=1" if active_only else "")
    with db.conn() as c:
        return [_row(r) for r in c.execute(q + " ORDER BY created, id").fetchall()]


def get_account(aid: str | None) -> dict[str, Any] | None:
    if not aid:
        return None
    with db.conn() as c:
        r = c.execute(f"SELECT {_COLS} FROM accounts WHERE id=?", (aid,)).fetchone()
    return _row(r) if r else None


def update_account(aid: str, *, name: str | None = None, studio: str | None = None,
                   shopee_username: str | None = None, tiktok_username: str | None = None,
                   active: bool | None = None) -> dict[str, Any]:
    if get_account(aid) is None:
        raise KeyError(aid)
    f: dict[str, Any] = {}
    if name is not None:
        if not name.strip():
            raise coded(ValueError("Name is required"), "name_required")
        f["name"] = name.strip()
    for k, v in (("studio", studio), ("shopee_username", shopee_username),
                 ("tiktok_username", tiktok_username)):
        if v is not None:
            f[k] = v.strip()
    if active is not None:
        f["active"] = 1 if active else 0
    if f:
        with db.conn() as c:
            c.execute(f"UPDATE accounts SET {', '.join(k + '=?' for k in f)} WHERE id=?",
                      [*f.values(), aid])
    return get_account(aid)  # type: ignore[return-value]


def account_for_path(video: str | Path) -> str | None:
    """The account whose folder is the file's parent, one level under input/."""
    try:
        rel = Path(video).resolve().parent.relative_to(input_dir().resolve())
    except ValueError:
        return None
    if len(rel.parts) != 1:
        return None
    with db.conn() as c:
        r = c.execute("SELECT id FROM accounts WHERE lower(folder)=?",
                      (rel.parts[0].lower(),)).fetchone()
    return r[0] if r else None
