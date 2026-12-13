"""What each role may call. Owner may call everything; a route with no row is owner only."""

from __future__ import annotations

A, U, T = "admin", "uploader", "talent"


def _r(roles: str) -> frozenset[str]:
    return frozenset({"A": A, "U": U, "T": T}[c] for c in roles)


_JOBS = [
    ("POST", "/api/jobs"), ("POST", "/api/inputs/skip"),
    ("GET", "/api/jobs/{jid}"), ("PUT", "/api/jobs/{jid}/cover"), ("PATCH", "/api/jobs/{jid}"),
    ("POST", "/api/jobs/{jid}/rerun"), ("DELETE", "/api/jobs/{jid}/fixes/{fid}"),
    ("GET", "/api/jobs/{jid}/timeline-data"), ("GET", "/api/jobs/{jid}/cut-parts"),
    ("GET", "/api/jobs/{jid}/preview/status"), ("POST", "/api/jobs/{jid}/preview"),
    ("GET", "/api/jobs/{jid}/covers/more"), ("POST", "/api/jobs/{jid}/covers/more"),
    ("POST", "/api/jobs/{jid}/verdicts"),
    ("GET", "/api/jobs/{jid}/preview"), ("POST", "/api/jobs/{jid}/timeline"),
    ("DELETE", "/api/jobs/{jid}/timeline"), ("POST", "/api/jobs/{jid}/cancel"),
    ("GET", "/api/jobs/{jid}/video"), ("POST", "/api/jobs/{jid}/download"),
    ("GET", "/api/jobs/{jid}/download-file"), ("POST", "/api/jobs/{jid}/product"),
    ("POST", "/api/jobs/{jid}/ready"), ("POST", "/api/jobs/{jid}/change-product"),
    ("GET", "/api/jobs/{jid}/product-seen"), ("GET", "/api/jobs/{jid}/thumb/{n}"),
    ("GET", "/api/jobs/{jid}/frame/{n}"), ("GET", "/api/jobs/{jid}/log"),
    ("GET", "/api/jobs/{jid}/timeline"),
    ("GET", "/api/covers/{template}/{path:path}"),
    ("GET", "/api/templates"), ("GET", "/api/bgm"), ("GET", "/api/bgm/{name}"),
    ("GET", "/api/fonts"),
    ("GET", "/api/files"), ("GET", "/api/files/thumb"), ("GET", "/api/files/raw"),
]
_ADMIN = [
    ("POST", "/api/products"), ("PATCH", "/api/products/{pid}"),
    ("DELETE", "/api/products/{pid}"), ("POST", "/api/products/{pid}/photo"),
    ("POST", "/api/products/{pid}/suggest-title"), ("POST", "/api/products/{pid}/rerender-covers"),
    ("POST", "/api/products/{pid}/links"), ("POST", "/api/products/{pid}/refresh-links"),
    ("PATCH", "/api/links/{lid}"), ("DELETE", "/api/links/{lid}"),
    ("POST", "/api/links/{lid}/move"),
    ("POST", "/api/product-imports"), ("DELETE", "/api/product-imports"),
    ("POST", "/api/title-suggestions"), ("DELETE", "/api/title-suggestions"),
    ("DELETE", "/api/title-suggestions/{pid}"),
    ("GET", "/api/shopee/pending"), ("POST", "/api/shopee/product"),
    ("POST", "/api/shopee/fail"), ("POST", "/api/shopee/status"), ("POST", "/api/shopee/retry"),
    ("POST", "/api/shopee/known"), ("POST", "/api/shopee/save"), ("GET", "/api/shopee/saves"),
    ("POST", "/api/shopee/offers"), ("POST", "/api/shopee/offer"),
    ("POST", "/api/shopee/offers/stop"), ("PUT", "/api/jobs/{jid}/account"),
]
_OWNER_ONLY = [
    ("DELETE", "/api/jobs/{jid}"), ("DELETE", "/api/inputs/{name:path}"),
    ("GET", "/api/templates/base"), ("PUT", "/api/templates/{name}"),
    ("DELETE", "/api/templates/{name}"), ("POST", "/api/bgm"), ("POST", "/api/fonts"),
    ("GET", "/api/settings"), ("PUT", "/api/settings"), ("GET", "/api/system"),
    ("POST", "/api/events/test"),
    ("GET", "/api/users"), ("POST", "/api/users"), ("PATCH", "/api/users/{uid}"),
    ("POST", "/api/accounts"), ("PATCH", "/api/accounts/{aid}"),
    ("GET", "/api/research/links"), ("POST", "/api/tasks"), ("PATCH", "/api/tasks/{tid}"),
    ("DELETE", "/api/tasks/{tid}"),
    ("GET", "/api/commission/sources"), ("POST", "/api/commission/sources"),
    ("PATCH", "/api/commission/sources/{sid}"), ("DELETE", "/api/commission/sources/{sid}"),
    ("POST", "/api/commission/upload"), ("GET", "/api/commission/summary"),
]

RULES: list[tuple[str, str, frozenset[str]]] = (
    [("GET", "/api/me", _r("AUT")), ("POST", "/api/logout", _r("AUT")),
     ("PUT", "/api/me/language", _r("AUT")), ("PUT", "/api/me/active-account", _r("AUT"))]
    + [("POST", "/api/me/api-key", _r("A")), ("DELETE", "/api/me/api-key", _r("A"))]
    + [(m, p, _r("AUT")) for m, p in [("GET", "/api/inputs"), ("GET", "/api/jobs"),
                                     ("GET", "/api/accounts"), ("GET", "/api/daybook")]]
    + [("POST", "/api/inputs", _r("T"))]
    + [("GET", "/api/tasks", _r("UT"))]  # Riset produk tasks: talents and uploaders look
    + [(m, p, _r("U")) for m, p in [("GET", "/api/events"), ("GET", "/api/events/recent"),
                                     ("GET", "/api/activity")]]
    + [(m, p, _r("U")) for m, p in [
        ("GET", "/api/upload"), ("GET", "/api/jobs/{jid}/posts"),
        ("PUT", "/api/jobs/{jid}/posts/{platform}"),
        ("DELETE", "/api/jobs/{jid}/posts/{platform}"), ("GET", "/api/jobs/{jid}/downloads"),
        ("POST", "/api/jobs/{jid}/social"), ("POST", "/api/jobs/{jid}/social/copied")]]
    + [(m, p, _r("AU")) for m, p in [
        ("GET", "/api/products"), ("GET", "/api/products/search"),
        ("GET", "/api/products/recent"), ("GET", "/api/products/{pid}/photo"),
        ("GET", "/api/shopee/status"), ("GET", "/api/title-suggestions"),
        ("GET", "/api/product-imports"), ("GET", "/api/links/{lid}/videos"),
        ("GET", "/api/sellers")]]
    + [(m, p, _r("A")) for m, p in _ADMIN]
    + [(m, p, _r("U")) for m, p in _JOBS]
    + [("GET", "/api/jobs/{jid}/thumb/{n}", _r("AU"))]
    + [(m, p, frozenset()) for m, p in _OWNER_ONLY]
)

_TABLE = {(m, p): roles for m, p, roles in RULES}


def allowed(method: str, template: str, role: str) -> bool:
    if role == "owner":
        return True
    method = method.upper()
    if method == "HEAD":
        method = "GET"
    return role in _TABLE.get((method, template), frozenset())
