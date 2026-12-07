"""Login limiter, session cookie helpers and who-is-this-request."""

from __future__ import annotations

import threading
import time
from typing import Any

from fastapi import Request, Response

from . import users

LEGACY_COOKIE = "aea_session"  # one name for every dashboard on a host, before per-port names
MAX_AGE = 30 * 24 * 3600
PUBLIC = {("POST", "/api/login"), ("GET", "/api/health")}

MAX_FAILS = 5
WINDOW = 60.0
LOCK = 60.0


class Limiter:
    """5 failed logins within 60 s lock that username for 60 s. Never keyed by IP.

    try_acquire() counts an attempt up front (before the slow password check), so parallel
    guesses cannot slip past the limit; a success calls cleared().
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._fails: dict[str, list[float]] = {}
        self._locked: dict[str, float] = {}

    @staticmethod
    def _key(username: str) -> str:
        return username.strip().lower()

    def _is_locked(self, k: str, now: float) -> bool:
        until = self._locked.get(k)
        if until is None:
            return False
        if now >= until:
            self._locked.pop(k, None)
            self._fails.pop(k, None)
            return False
        return True

    def _add(self, k: str, now: float) -> None:
        recent = [t for t in self._fails.get(k, []) if now - t < WINDOW] + [now]
        self._fails[k] = recent
        if len(recent) >= MAX_FAILS:
            self._locked[k] = now + LOCK

    def blocked(self, username: str) -> bool:
        with self._lock:
            return self._is_locked(self._key(username), time.time())

    def try_acquire(self, username: str) -> bool:
        """Reserve one attempt; False when the username is locked."""
        k, now = self._key(username), time.time()
        with self._lock:
            if self._is_locked(k, now):
                return False
            self._add(k, now)
            return True

    def failed(self, username: str) -> None:
        with self._lock:
            self._add(self._key(username), time.time())

    def cleared(self, username: str) -> None:
        k = self._key(username)
        with self._lock:
            self._fails.pop(k, None)
            self._locked.pop(k, None)


limiter = Limiter()


def is_https(request: Request) -> bool:
    return (request.url.scheme == "https"
            or request.headers.get("x-forwarded-proto", "").lower() == "https")


def cookie_name(request: Request) -> str:
    """"aea_session_8000": the session cookie named after this server's own port. Browsers
    share cookies across the ports of one host, so with a single name a second dashboard on
    localhost (a test server, a dev preview) overwrote the real one's login. The port is the
    socket's, so it stays the same behind a dev proxy."""
    server = request.scope.get("server")
    port = server[1] if server and server[1] else request.url.port
    return f"{LEGACY_COOKIE}_{port}" if port else LEGACY_COOKIE


def session_token(request: Request) -> tuple[str | None, bool]:
    """The session token this request carries and whether it came in the old shared cookie."""
    token = request.cookies.get(cookie_name(request))
    if token:
        return token, False
    old = request.cookies.get(LEGACY_COOKIE)
    return old, bool(old)


def set_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(cookie_name(request), token, max_age=MAX_AGE, path="/", httponly=True,
                        samesite="lax", secure=is_https(request))


def clear_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(cookie_name(request), path="/")
    response.delete_cookie(LEGACY_COOKIE, path="/")


def identify(request: Request) -> dict[str, Any] | None:
    """The signed-in user: session cookie first, then the X-Api-Key header. A login still in
    the old shared cookie keeps working and moves to this server's own cookie name."""
    token, legacy = session_token(request)
    if token:
        def slid() -> None:
            request.state.renew_cookie = token
        user = users.user_for_session(token, slid)
        if user:
            if legacy:
                request.state.renew_cookie = token
            return user
    key = request.headers.get("x-api-key")
    if key:
        return users.user_for_api_key(key)
    return None
