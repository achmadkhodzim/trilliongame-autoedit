"""Login limiter, session cookie helpers and who-is-this-request."""

from __future__ import annotations

import time
from typing import Any

from fastapi import Request, Response

from . import users

COOKIE = "aea_session"
MAX_AGE = 30 * 24 * 3600
PUBLIC = {("POST", "/api/login"), ("GET", "/api/health")}

MAX_FAILS = 5
WINDOW = 60.0
LOCK = 60.0


class Limiter:
    """5 failed logins within 60 s lock that username for 60 s. Never keyed by IP."""

    def __init__(self) -> None:
        self._fails: dict[str, list[float]] = {}
        self._locked: dict[str, float] = {}

    @staticmethod
    def _key(username: str) -> str:
        return username.strip().lower()

    def blocked(self, username: str) -> bool:
        k = self._key(username)
        until = self._locked.get(k)
        if until is None:
            return False
        if time.time() >= until:
            self._locked.pop(k, None)
            self._fails.pop(k, None)
            return False
        return True

    def failed(self, username: str) -> None:
        k, now = self._key(username), time.time()
        recent = [t for t in self._fails.get(k, []) if now - t < WINDOW] + [now]
        self._fails[k] = recent
        if len(recent) >= MAX_FAILS:
            self._locked[k] = now + LOCK

    def cleared(self, username: str) -> None:
        k = self._key(username)
        self._fails.pop(k, None)
        self._locked.pop(k, None)


limiter = Limiter()


def is_https(request: Request) -> bool:
    return (request.url.scheme == "https"
            or request.headers.get("x-forwarded-proto", "").lower() == "https")


def set_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(COOKIE, token, max_age=MAX_AGE, path="/", httponly=True,
                        samesite="lax", secure=is_https(request))


def clear_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE, path="/")


def identify(request: Request) -> dict[str, Any] | None:
    """The signed-in user: session cookie first, then the X-Api-Key header."""
    token = request.cookies.get(COOKIE)
    if token:
        user = users.user_for_session(token)
        if user:
            return user
    key = request.headers.get("x-api-key")
    if key:
        return users.user_for_api_key(key)
    return None
