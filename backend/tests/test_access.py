"""Which role may call which route, and what talent get to see."""

import pytest
from fastapi.testclient import TestClient

from app import access, accounts, auth, db, main, users
from app.main import app
from tests.test_posts import grant_all

pytestmark = pytest.mark.real_auth


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    (tmp_path / "input").mkdir(exist_ok=True)
    return tmp_path


@pytest.fixture
def clients(media):
    out = {}
    for role in ("owner", "admin", "uploader", "talent"):
        u = users.create_user(f"{role}1", "rahasia123", role)
        c = TestClient(app)
        assert c.post("/api/login", json={"username": u["username"],
                                          "password": "rahasia123"}).status_code == 200
        out[role] = c
    return out


def test_every_api_route_has_a_rule():
    ruled = {(m, t) for m, t, _ in access.RULES}
    missing = [(m, r.path) for r in main.app.routes if r.path.startswith("/api/")
               for m in getattr(r, "methods", ()) if m != "HEAD" and (m, r.path) not in ruled
               and (m, r.path) not in auth.PUBLIC]
    assert missing == []


def test_unruled_routes_are_owner_only():
    assert access.allowed("GET", "/api/not-yet", "owner")
    assert not access.allowed("GET", "/api/not-yet", "admin")


@pytest.mark.parametrize("role,method,url,code", [
    ("talent", "GET", "/api/products", 403),
    ("talent", "POST", "/api/jobs", 403),
    ("uploader", "POST", "/api/products/P0001/links", 403),
    ("uploader", "DELETE", "/api/jobs/j1", 403),
    ("uploader", "POST", "/api/shopee/save", 403),
    ("talent", "POST", "/api/shopee/known", 403),
    ("admin", "POST", "/api/jobs/j1/download", 403),
    ("admin", "GET", "/api/jobs/j1/downloads", 403),
    ("talent", "GET", "/api/jobs/j1/downloads", 403),
    ("admin", "GET", "/api/settings", 403),
    ("uploader", "GET", "/api/settings", 403),
])
def test_roles_are_refused_what_they_cant_do(clients, role, method, url, code):
    r = clients[role].request(method, url, json={})
    assert r.status_code == code and r.json()["detail"] == "Your role can't do this"


def test_talent_see_only_their_own_takes_and_edits(clients, media):
    aid = accounts.create_account("Akun 1", "akun1")["id"]
    grant_all()  # members see only the accounts they hold
    clients["talent"].post("/api/inputs", data={"account_id": aid},
                           files=[("files", ("mine.mp4", b"x", "video/mp4"))])
    (media / "input" / "other.mp4").write_bytes(b"x")  # copied on the PC: no uploader
    assert [i["name"] for i in clients["talent"].get("/api/inputs").json()] == ["akun1/mine.mp4"]
    assert {i["name"] for i in clients["owner"].get("/api/inputs").json()} == {
        "akun1/mine.mp4", "other.mp4"}
    db.insert_job(id="a", video=str(media / "input" / "akun1" / "mine.mp4"), status="queued",
                  account_id=aid)
    db.insert_job(id="b", video=str(media / "input" / "other.mp4"), status="queued")
    assert [j["id"] for j in clients["talent"].get("/api/jobs").json()] == ["a"]


def test_uploader_cannot_upload_takes(clients):
    r = clients["uploader"].post("/api/inputs", files=[("files", ("a.mp4", b"x", "video/mp4"))])
    assert r.status_code == 403 and r.json()["detail"] == "Your role can't do this"


def test_admin_and_uploader_see_takes_and_jobs_of_their_accounts(clients, media):
    aid = accounts.create_account("Akun 1", "akun1")["id"]
    grant_all()  # members see only the accounts they hold
    (media / "input" / "akun1").mkdir(exist_ok=True)
    (media / "input" / "akun1" / "other.mp4").write_bytes(b"x")
    db.insert_job(id="z", video=str(media / "input" / "akun1" / "other.mp4"), status="queued",
                  account_id=aid)
    for role in ("admin", "uploader"):
        r = clients[role].get("/api/inputs")
        assert r.status_code == 200 and [i["name"] for i in r.json()] == ["akun1/other.mp4"]
        r = clients[role].get("/api/jobs")
        assert r.status_code == 200 and [j["id"] for j in r.json()] == ["z"]


def test_rows_that_must_allow_do_allow(clients):
    assert clients["uploader"].post("/api/jobs/nope/ready", json={}).status_code != 403
    assert clients["admin"].post("/api/products/nope/links", json={}).status_code != 403


def test_failed_upload_keeps_the_earlier_takes_visible(clients):
    aid = accounts.create_account("Akun 1", "akun1")["id"]
    grant_all()
    r = clients["talent"].post("/api/inputs", data={"account_id": aid}, files=[
        ("files", ("good.mp4", b"x", "video/mp4")), ("files", ("bad.txt", b"x", "text/plain"))])
    assert r.status_code == 400
    assert [i["name"] for i in clients["talent"].get("/api/inputs").json()] == ["akun1/good.mp4"]


def test_admin_can_read_thumbnails(clients):
    assert clients["admin"].get("/api/jobs/j1/thumb/0").status_code != 403
    assert clients["talent"].get("/api/jobs/j1/thumb/0").status_code == 403


def test_head_follows_get(clients):
    assert access.allowed("HEAD", "/api/jobs/{jid}", "uploader")
    assert not access.allowed("HEAD", "/api/settings", "uploader")
    assert clients["uploader"].head("/api/jobs/j1/video").status_code != 403


def test_only_known_non_api_routes_exist():
    others = sorted(r.path for r in main.app.routes
                    if not r.path.startswith("/api/") and hasattr(r, "methods"))
    mounts = sorted(r.path for r in main.app.routes if not hasattr(r, "methods")
                    and not r.path.startswith("/api/"))
    docs = {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}
    # /ca.cer: the local CA's public certificate, which a phone installs before it can log in
    assert set(others) - docs <= {"/{path:path}", "/ca.cer"}
    assert set(mounts) <= {"/assets"}
    assert not [r for r in main.app.routes if type(r).__name__ == "APIWebSocketRoute"
                or "websocket" in type(r).__name__.lower()]
