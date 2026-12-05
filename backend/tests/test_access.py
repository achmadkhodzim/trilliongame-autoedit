"""Which role may call which route, and what talent get to see."""

import pytest
from fastapi.testclient import TestClient

from app import access, auth, db, main, users
from app.main import app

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
        out[role] = TestClient(app, headers={"X-Api-Key": users.new_api_key(u["id"])})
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
    ("admin", "POST", "/api/jobs/j1/download", 403),
    ("admin", "GET", "/api/settings", 403),
    ("uploader", "GET", "/api/settings", 403),
])
def test_roles_are_refused_what_they_cant_do(clients, role, method, url, code):
    r = clients[role].request(method, url, json={})
    assert r.status_code == code and r.json()["detail"] == "Your role can't do this"


def test_talent_see_only_their_own_takes_and_edits(clients, media):
    clients["talent"].post("/api/inputs", files=[("files", ("mine.mp4", b"x", "video/mp4"))])
    (media / "input" / "other.mp4").write_bytes(b"x")  # copied on the PC: no uploader
    assert [i["name"] for i in clients["talent"].get("/api/inputs").json()] == ["mine.mp4"]
    assert {i["name"] for i in clients["owner"].get("/api/inputs").json()} == {
        "mine.mp4", "other.mp4"}
    db.insert_job(id="a", video=str(media / "input" / "mine.mp4"), status="queued")
    db.insert_job(id="b", video=str(media / "input" / "other.mp4"), status="queued")
    assert [j["id"] for j in clients["talent"].get("/api/jobs").json()] == ["a"]
