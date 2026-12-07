"""Which accounts a member may see. The owner sees everything; everyone else sees the accounts
the owner gave them. Videos without an account are for the owner and for admins who hold
at least one account."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from . import accounts, db
from .errors import coded


@dataclass(frozen=True)
class Scope:
    all: bool
    accounts: frozenset[str]
    no_account: bool


def accounts_of(uid: str) -> list[str]:
    with db.conn() as c:
        return [r[0] for r in c.execute(
            "SELECT account_id FROM user_accounts WHERE user_id=? ORDER BY account_id", (uid,))]


def scope_of(user: dict[str, Any]) -> Scope:
    role = user.get("role")
    if role == "owner":
        return Scope(True, frozenset(a["id"] for a in accounts.list_accounts()), True)
    held = frozenset(accounts_of(user["id"]))
    return Scope(False, held, role == "admin" and bool(held))


def sees_account(s: Scope, account_id: str | None) -> bool:
    if not account_id:
        return s.no_account
    return s.all or account_id in s.accounts


def sees_job(s: Scope, job: dict[str, Any]) -> bool:
    return sees_account(s, job.get("account_id"))


def matches(s: Scope, job: dict[str, Any], account: str | None) -> bool:
    """The `account` query: absent or "all" = everything visible, "none" = videos without
    an account, an account id = that account."""
    if not sees_job(s, job):
        return False
    if account in (None, "", "all"):
        return True
    if account == "none":
        return not job.get("account_id")
    return job.get("account_id") == account


def where(s: Scope, account: str | None = None) -> tuple[str, list[str]] | None:
    """The SQL twin of `matches` over jobs.account_id: (clause, params), or None when nothing
    can match. Lets lists filter before their row limit."""
    none_sql = "(account_id IS NULL OR account_id = '')"
    if account in (None, "", "all"):
        parts: list[str] = []
        params: list[str] = []
        if s.all:
            parts.append("(account_id IS NOT NULL AND account_id != '')")
        elif s.accounts:
            held = sorted(s.accounts)
            parts.append(f"account_id IN ({','.join('?' * len(held))})")
            params = held
        if s.no_account:
            parts.append(none_sql)
        return (f"({' OR '.join(parts)})", params) if parts else None
    if account == "none":
        return (none_sql, []) if s.no_account else None
    return ("account_id = ?", [account]) if sees_account(s, account) else None


def set_accounts(uid: str, ids: list[str]) -> list[str]:
    ids = sorted(set(ids))
    for i in ids:
        if accounts.get_account(i) is None:
            raise coded(ValueError(f"Unknown account: {i}"), "unknown_account", account=i)
    with db.conn() as c:
        c.execute("DELETE FROM user_accounts WHERE user_id=?", (uid,))
        c.executemany("INSERT INTO user_accounts (user_id, account_id) VALUES (?,?)",
                      [(uid, i) for i in ids])
        c.execute("UPDATE users SET active_account=NULL WHERE id=? AND active_account IS NOT NULL "
                  "AND active_account NOT IN (SELECT account_id FROM user_accounts "
                  "WHERE user_id=?)", (uid, uid))
    return ids


def _usable(user: dict[str, Any], account_id: str) -> bool:
    a = accounts.get_account(account_id)
    if a is None or not a["active"]:
        return False
    return user.get("role") == "owner" or account_id in accounts_of(user["id"])


def active_account(user: dict[str, Any]) -> str | None:
    with db.conn() as c:
        r = c.execute("SELECT active_account FROM users WHERE id=?", (user["id"],)).fetchone()
    aid = r[0] if r else None
    return aid if aid and _usable(user, aid) else None


def set_active(user: dict[str, Any], account_id: str | None) -> str | None:
    if account_id is not None and not _usable(user, account_id):
        raise coded(ValueError("That account is not yours"), "account_not_yours")
    with db.conn() as c:
        c.execute("UPDATE users SET active_account=? WHERE id=?", (account_id, user["id"]))
    return account_id
