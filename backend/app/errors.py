"""Errors the dashboard shows to people, with a stable `code` so it can word them in each
person's language. `detail` stays the English text (API clients, logs, old dashboards).

A response body is `{"detail": "...", "code": "keep_owner", "params": {...}}`; errors
without a code keep FastAPI's plain `{"detail": "..."}`.
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException


class CodedHTTPException(HTTPException):
    def __init__(self, status: int, detail: str, code: str | None = None,
                 params: dict[str, Any] | None = None) -> None:
        super().__init__(status, detail)
        self.code = code
        self.params = params or {}


def body(detail: str, code: str | None, params: dict[str, Any] | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {"detail": detail}
    if code:
        out["code"] = code
        out["params"] = params or {}
    return out


def coded[E: BaseException](exc: E, code: str, **params: Any) -> E:
    """Tag a module error (ValueError, LookupError, ...) with a code; the route turns it
    into an HTTP error with `http()` and the code travels along."""
    exc.code = code  # type: ignore[attr-defined]
    exc.params = params  # type: ignore[attr-defined]
    return exc


def http(status: int, detail: str | BaseException, code: str | None = None,
         **params: Any) -> CodedHTTPException:
    """An HTTP error with a code: from a message, or from an error tagged by `coded()`."""
    if isinstance(detail, BaseException):
        e = detail
        text = str(e.args[0]) if isinstance(e, LookupError) and e.args else str(e)
        return CodedHTTPException(status, text, code or getattr(e, "code", None),
                                  params or getattr(e, "params", None))
    return CodedHTTPException(status, detail, code, params)
