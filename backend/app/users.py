"""Team members: passwords, login sessions and API keys. Secrets are stored hashed only."""

from __future__ import annotations

import base64
import getpass
import hashlib
import hmac
import secrets
import sqlite3
import sys
import time
from collections.abc import Callable
from typing import Any

from . import db
from .errors import coded

ROLES = ("owner", "admin", "uploader", "talent")
LANGUAGES = ("en", "id")  # dashboard UI languages: English, Bahasa Indonesia
SESSION_DAYS = 30
MIN_PASSWORD = 8
_SLIDE_EVERY = 600  # seconds between session writes
_N, _R, _P = 2**14, 8, 1
_UNSET: Any = object()


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def _scrypt(pw: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    return hashlib.scrypt(pw.encode("utf-8"), salt=salt, n=n, r=r, p=p,
                          maxmem=128 * n * r * 2 + 2**20, dklen=32)


def hash_password(pw: str) -> str:
    salt = secrets.token_bytes(16)
    return f"scrypt${_N}${_R}${_P}${_b64(salt)}${_b64(_scrypt(pw, salt, _N, _R, _P))}"


def check_password(pw: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt, want = stored.split("$")
        if scheme != "scrypt":
            return False
        got = _scrypt(pw, base64.b64decode(salt), int(n), int(r), int(p))
        return hmac.compare_digest(got, base64.b64decode(want))
    except (ValueError, TypeError):
        return False


def _sha(v: str) -> str:
    return hashlib.sha256(v.encode("utf-8")).hexdigest()


def _user(r: sqlite3.Row | None) -> dict[str, Any] | None:
    if r is None:
        return None
    d = dict(r)
    d.pop("password_hash", None)
    d["active"] = bool(d["active"])
    return d


_COLS = "id, username, display_name, role, active, created, language"


def create_user(username: str, password: str, role: str,
                display_name: str | None = None) -> dict[str, Any]:
    from afstore.products import next_id

    username = (username or "").strip()
    if not username:
        raise coded(ValueError("Username is required"), "username_required")
    if role not in ROLES:
        raise coded(ValueError(f"Unknown role: {role}"), "unknown_role", role=role)
    if len(password or "") < MIN_PASSWORD:
        raise coded(ValueError(f"Password needs at least {MIN_PASSWORD} characters"),
                    "password_short", min=MIN_PASSWORD)
    pw = hash_password(password)
    with db.conn() as c:
        if c.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            raise coded(ValueError("That username is taken"), "username_taken")
        uid = next_id(c, "U")
        c.execute("INSERT INTO users (id, username, display_name, password_hash, role, active, "
                  "created) VALUES (?,?,?,?,?,1,?)",
                  (uid, username, (display_name or "").strip() or None, pw, role, time.time()))
        return _user(c.execute(f"SELECT {_COLS} FROM users WHERE id=?", (uid,)).fetchone())  # type: ignore[return-value]


def get_user(uid: str) -> dict[str, Any] | None:
    with db.conn() as c:
        return _user(c.execute(f"SELECT {_COLS} FROM users WHERE id=?", (uid,)).fetchone())


def list_users() -> list[dict[str, Any]]:
    with db.conn() as c:
        rows = c.execute(f"SELECT {_COLS} FROM users ORDER BY id").fetchall()
    return [_user(r) for r in rows]  # type: ignore[misc]


def has_active_owner() -> bool:
    with db.conn() as c:
        return c.execute("SELECT 1 FROM users WHERE role='owner' AND active=1 LIMIT 1"
                         ).fetchone() is not None


def find_username(name: str) -> dict[str, Any] | None:
    with db.conn() as c:
        return _user(c.execute(f"SELECT {_COLS} FROM users WHERE username=?",
                               ((name or "").strip(),)).fetchone())


def update_user(uid: str, *, display_name: Any = _UNSET, role: Any = _UNSET,
                active: Any = _UNSET, password: Any = _UNSET) -> dict[str, Any]:
    sets: dict[str, Any] = {}
    if display_name is not _UNSET:
        sets["display_name"] = (display_name or "").strip() or None
    if role is not _UNSET:
        if role not in ROLES:
            raise coded(ValueError(f"Unknown role: {role}"), "unknown_role", role=role)
        sets["role"] = role
    if active is not _UNSET:
        sets["active"] = 1 if active else 0
    if password is not _UNSET:
        if len(password or "") < MIN_PASSWORD:
            raise coded(ValueError(f"Password needs at least {MIN_PASSWORD} characters"),
                        "password_short", min=MIN_PASSWORD)
        sets["password_hash"] = hash_password(password)
    with db.conn() as c:
        if not c.execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone():
            raise coded(ValueError("Unknown member"), "unknown_member")
        leaves = sets.get("role", "owner") != "owner" or sets.get("active", 1) == 0
        if leaves and c.execute("SELECT 1 FROM users WHERE id=? AND role='owner' AND active=1",
                                (uid,)).fetchone() and not c.execute(
                "SELECT 1 FROM users WHERE id<>? AND role='owner' AND active=1",
                (uid,)).fetchone():
            raise coded(ValueError("Keep at least one active owner"), "keep_owner")
        if sets:
            c.execute(f"UPDATE users SET {','.join(f'{k}=?' for k in sets)} WHERE id=?",
                      [*sets.values(), uid])
        if "password_hash" in sets or sets.get("active") == 0:
            c.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
            c.execute("DELETE FROM api_keys WHERE user_id=?", (uid,))
        elif sets.get("role", "owner") not in ("owner", "admin"):
            c.execute("DELETE FROM api_keys WHERE user_id=?", (uid,))
        return _user(c.execute(f"SELECT {_COLS} FROM users WHERE id=?", (uid,)).fetchone())  # type: ignore[return-value]


def set_language(uid: str, language: str) -> dict[str, Any]:
    """The dashboard language this member picked (en or id)."""
    if language not in LANGUAGES:
        raise coded(ValueError(f"Unknown language: {language}"), "unknown_language")
    with db.conn() as c:
        if not c.execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone():
            raise coded(ValueError("Unknown member"), "unknown_member")
        c.execute("UPDATE users SET language=? WHERE id=?", (language, uid))
        return _user(c.execute(f"SELECT {_COLS} FROM users WHERE id=?", (uid,)).fetchone())  # type: ignore[return-value]


_DUMMY = hash_password("not-a-real-password")


def authenticate(username: str, password: str) -> dict[str, Any] | None:
    with db.conn() as c:
        r = c.execute("SELECT * FROM users WHERE username=?",
                      ((username or "").strip(),)).fetchone()
    # always run one scrypt so unknown names take as long as wrong passwords
    ok = check_password(password or "", r["password_hash"] if r else _DUMMY)
    if r is None or not ok or not r["active"]:
        return None
    return _user(r)


def new_session(uid: str) -> str:
    token = secrets.token_urlsafe(32)
    now = time.time()
    with db.conn() as c:
        c.execute("INSERT INTO sessions (token_hash, user_id, created, expires, last_seen) "
                  "VALUES (?,?,?,?,?)", (_sha(token), uid, now, now + SESSION_DAYS * 86400, now))
    return token


def user_for_session(token: str, on_slide: Callable[[], None] | None = None
                     ) -> dict[str, Any] | None:
    if not token:
        return None
    h, now = _sha(token), time.time()
    with db.conn() as c:
        s = c.execute("SELECT * FROM sessions WHERE token_hash=?", (h,)).fetchone()
        if s is None:
            return None
        if s["expires"] <= now:
            c.execute("DELETE FROM sessions WHERE token_hash=?", (h,))
            return None
        u = _user(c.execute(f"SELECT {_COLS} FROM users WHERE id=?", (s["user_id"],)).fetchone())
        if u is None or not u["active"]:
            return None
        if now - s["last_seen"] >= _SLIDE_EVERY:
            c.execute("UPDATE sessions SET expires=?, last_seen=? WHERE token_hash=?",
                      (now + SESSION_DAYS * 86400, now, h))
            if on_slide:
                on_slide()
        return u


def end_session(token: str) -> None:
    with db.conn() as c:
        c.execute("DELETE FROM sessions WHERE token_hash=?", (_sha(token or ""),))


def new_api_key(uid: str) -> str:
    key = "aea_" + secrets.token_urlsafe(24)[:32]
    with db.conn() as c:
        c.execute("DELETE FROM api_keys WHERE user_id=?", (uid,))
        c.execute("INSERT INTO api_keys (key_hash, user_id, created) VALUES (?,?,?)",
                  (_sha(key), uid, time.time()))
    return key


def user_for_api_key(key: str) -> dict[str, Any] | None:
    if not key:
        return None
    with db.conn() as c:
        r = c.execute("SELECT user_id FROM api_keys WHERE key_hash=?", (_sha(key),)).fetchone()
        if r is None:
            return None
        u = _user(c.execute(f"SELECT {_COLS} FROM users WHERE id=?", (r["user_id"],)).fetchone())
    return u if u and u["active"] and u["role"] in ("owner", "admin") else None


def has_api_key(uid: str) -> bool:
    with db.conn() as c:
        return c.execute("SELECT 1 FROM api_keys WHERE user_id=?", (uid,)).fetchone() is not None


def revoke_api_key(uid: str) -> None:
    with db.conn() as c:
        c.execute("DELETE FROM api_keys WHERE user_id=?", (uid,))


def record_take(name: str, uid: str) -> None:
    with db.conn() as c:
        c.execute("INSERT INTO takes (name, uploaded_by, at) VALUES (?,?,?) ON CONFLICT(name) "
                  "DO UPDATE SET uploaded_by=excluded.uploaded_by, at=excluded.at",
                  (name, uid, time.time()))


def takes_of(uid: str) -> set[str]:
    with db.conn() as c:
        return {r[0] for r in c.execute("SELECT name FROM takes WHERE uploaded_by=?", (uid,))}


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) != 2 or args[0] != "create-owner":
        print("Usage: python -m app.users create-owner USERNAME", file=sys.stderr)
        return 2
    name = args[1]
    db.init()
    pw = getpass.getpass("Password: ")
    if pw != getpass.getpass("Password again: "):
        print("The passwords do not match.", file=sys.stderr)
        return 1
    try:
        create_user(name, pw, "owner")
    except ValueError as e:
        print(str(e), file=sys.stderr)
        return 1
    print(f"Owner {name} created.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
