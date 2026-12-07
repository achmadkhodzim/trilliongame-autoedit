"""Login, cookie, limiter and the every-request-needs-a-login middleware."""

import time

import pytest
from fastapi.testclient import TestClient

from app import auth, db, users
from app.main import app

pytestmark = pytest.mark.real_auth


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    users.create_user("rina", "rahasia123", "uploader")
    return TestClient(app)


def test_api_needs_a_login(api):
    assert api.get("/api/jobs").status_code == 401
    assert api.get("/api/health").status_code == 200


def test_media_urls_need_a_login_too(api):
    for url in ("/api/jobs/x/video", "/api/jobs/x/download-file", "/api/products/P0001/photo",
                "/api/files/raw?path=x", "/api/jobs/x/thumb/1", "/api/covers/t/a.jpg",
                "/api/events"):
        assert api.get(url).status_code == 401, url


def test_login_sets_an_httponly_cookie_and_me_works(api):
    r = api.post("/api/login", json={"username": "rina", "password": "rahasia123"})
    assert r.status_code == 200 and r.json()["role"] == "uploader"
    c = r.headers["set-cookie"]
    assert "aea_session_80=" in c and "HttpOnly" in c
    assert "samesite=lax" in c.lower() and "Secure" not in c
    assert api.get("/api/me").json()["username"] == "rina"


def test_wrong_password_is_401(api):
    r = api.post("/api/login", json={"username": "rina", "password": "nope-nope"})
    assert r.status_code == 401 and r.json()["detail"] == "Wrong username or password"


def test_cookie_is_secure_behind_https(api):
    r = api.post("/api/login", json={"username": "rina", "password": "rahasia123"},
                 headers={"X-Forwarded-Proto": "https"})
    assert "Secure" in r.headers["set-cookie"]


def test_logout_ends_the_session(api):
    api.post("/api/login", json={"username": "rina", "password": "rahasia123"})
    assert api.post("/api/logout").json() == {"ok": True}
    assert api.get("/api/me").status_code == 401


def test_five_wrong_passwords_lock_only_that_username(api):
    for _ in range(5):
        r = api.post("/api/login", json={"username": "rina", "password": "nope-nope"})
        assert r.status_code == 401
    r = api.post("/api/login", json={"username": "Rina", "password": "rahasia123"})
    assert r.status_code == 429
    assert r.json()["detail"] == "Too many tries. Wait a minute and try again."
    users.create_user("ana", "rahasia123", "admin")
    r = api.post("/api/login", json={"username": "ana", "password": "rahasia123"})
    assert r.status_code == 200


def test_api_key_header_logs_in(api):
    u = users.create_user("ana", "rahasia123", "admin")
    key = users.new_api_key(u["id"])
    assert api.get("/api/me", headers={"X-Api-Key": key}).json()["id"] == u["id"]
    assert api.get("/api/me", headers={"X-Api-Key": "aea_wrong"}).status_code == 401


def test_options_requests_are_not_blocked(api):
    assert api.options("/api/jobs").status_code != 401


def test_limiter_unlocks_after_a_minute(monkeypatch):
    lim = auth.Limiter()
    for _ in range(5):
        lim.failed("x")
    assert lim.blocked("x")
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now + 61)
    assert not lim.blocked("x")


def test_sixth_inflight_attempt_is_refused():
    lim = auth.Limiter()
    assert [lim.try_acquire("Rina") for _ in range(5)] == [True] * 5
    assert not lim.try_acquire("rina")
    lim.cleared("rina")
    assert lim.try_acquire("rina")


def test_active_session_cookie_is_renewed_but_not_for_api_keys(api, monkeypatch):
    from app import users as u
    api.post("/api/login", json={"username": "rina", "password": "rahasia123"})
    assert "set-cookie" not in api.get("/api/me").headers
    monkeypatch.setattr(u, "_SLIDE_EVERY", 0)
    r = api.get("/api/me")
    c = r.headers["set-cookie"]
    assert "aea_session_80=" in c and "HttpOnly" in c and "Max-Age=2592000" in c
    assert "samesite=lax" in c.lower() and "Secure" not in c
    key = u.new_api_key(u.create_user("ana", "rahasia123", "admin")["id"])
    fresh = TestClient(app)
    assert "set-cookie" not in fresh.get("/api/me", headers={"X-Api-Key": key}).headers


def test_the_cookie_is_named_after_the_server_port(api):
    """A test dashboard on another localhost port must not use (or overwrite) this one's login:
    browsers share cookies across ports."""
    token = users.new_session(users.find_username("rina")["id"])
    other = TestClient(app, cookies={"aea_session_8010": token})
    assert other.get("/api/me").status_code == 401
    own = TestClient(app, cookies={"aea_session_80": token})
    assert own.get("/api/me").json()["username"] == "rina"


def test_a_login_in_the_old_shared_cookie_moves_to_the_port_name(api):
    token = users.new_session(users.find_username("rina")["id"])
    c = TestClient(app, cookies={"aea_session": token})
    r = c.get("/api/me")
    assert r.json()["username"] == "rina"
    assert "aea_session_80=" in r.headers["set-cookie"]
    assert c.cookies.get("aea_session_80") == token


def test_logout_ends_the_session_and_clears_both_cookies(api):
    api.post("/api/login", json={"username": "rina", "password": "rahasia123"})
    token = api.cookies.get("aea_session_80")
    api.cookies.set("aea_session", "stale")
    r = api.post("/api/logout")
    cleared = r.headers.get_list("set-cookie")
    assert any(h.startswith("aea_session_80=") for h in cleared)
    assert any(h.startswith("aea_session=") for h in cleared)
    assert users.user_for_session(token) is None
    assert api.get("/api/me").status_code == 401


def test_identify_runs_off_the_event_loop(api, monkeypatch):
    import asyncio
    seen = []
    real = auth.identify

    def spy(request):
        try:
            asyncio.get_running_loop()
            seen.append(True)
        except RuntimeError:
            seen.append(False)
        return real(request)
    monkeypatch.setattr(auth, "identify", spy)
    api.get("/api/health")
    api.get("/api/jobs")
    assert seen and seen[-1] is False


def test_login_and_language_replies_have_the_me_shape(api):
    """The web seeds its ['me'] cache with these replies; a partial user (no `accounts`)
    crashed the account picker right after logging in."""
    r = api.post("/api/login", json={"username": "rina", "password": "rahasia123"})
    me = api.get("/api/me").json()
    assert r.json() == me
    assert {"accounts", "active_account", "sees_no_account", "has_api_key"} <= me.keys()
    r = api.put("/api/me/language", json={"language": "id"})
    assert r.status_code == 200 and r.json() == api.get("/api/me").json()
    assert r.json()["language"] == "id"
