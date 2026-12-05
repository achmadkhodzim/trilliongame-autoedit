"""Members page API (owner only) and extension API keys."""
# ruff: noqa: E501

import pytest
from fastapi.testclient import TestClient

from app import db, users
from app.main import app

pytestmark = pytest.mark.real_auth


@pytest.fixture
def login(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    users.create_user("akhoz", "rahasia123", "owner")

    def _login(username, password):
        c = TestClient(app)
        r = c.post("/api/login", json={"username": username, "password": password})
        assert r.status_code == 200, r.text
        return c

    return _login


@pytest.fixture
def owner(login):
    return login("akhoz", "rahasia123")


def test_owner_adds_and_lists_members(owner):
    r = owner.post("/api/users", json={"username": "rina", "password": "rahasia123", "role": "talent"})
    assert r.status_code == 200 and r.json()["role"] == "talent"
    assert {u["username"] for u in owner.get("/api/users").json()} == {"akhoz", "rina"}
    assert owner.post("/api/users", json={"username": "x", "password": "short", "role": "talent"}).status_code == 400


def test_deactivating_logs_out_everywhere(owner, login):
    uid = owner.post("/api/users", json={"username": "rina", "password": "rahasia123", "role": "uploader"}).json()["id"]
    rina = login("rina", "rahasia123")
    assert rina.get("/api/me").status_code == 200
    owner.patch(f"/api/users/{uid}", json={"active": False})
    assert rina.get("/api/me").status_code == 401


def test_password_reset_logs_out_everywhere(owner, login):
    uid = owner.post("/api/users", json={"username": "rina", "password": "rahasia123", "role": "uploader"}).json()["id"]
    rina = login("rina", "rahasia123")
    owner.patch(f"/api/users/{uid}", json={"password": "baru12345"})
    assert rina.get("/api/me").status_code == 401


def test_last_owner_stays(owner):
    me = owner.get("/api/me").json()["id"]
    for change in ({"active": False}, {"role": "admin"}):
        r = owner.patch(f"/api/users/{me}", json=change)
        assert r.status_code == 400 and r.json()["detail"] == "Keep at least one active owner"


def test_unknown_member_is_404(owner):
    assert owner.patch("/api/users/U9999", json={"active": False}).status_code == 404


def test_only_owner_manages_members(owner, login):
    owner.post("/api/users", json={"username": "ana", "password": "rahasia123", "role": "admin"})
    ana = login("ana", "rahasia123")
    assert ana.get("/api/users").status_code == 403
    assert ana.post("/api/users", json={"username": "z", "password": "rahasia123", "role": "talent"}).status_code == 403
    assert ana.patch("/api/users/U0001", json={"active": False}).status_code == 403


def test_api_key_shown_once(owner):
    k = owner.post("/api/me/api-key").json()["key"]
    assert k.startswith("aea_") and owner.get("/api/me").json()["has_api_key"] is True
    assert "key" not in owner.get("/api/me").json()
    assert owner.delete("/api/me/api-key").json() == {"ok": True}
    assert owner.get("/api/me").json()["has_api_key"] is False


def test_uploader_cannot_have_an_api_key(owner, login):
    owner.post("/api/users", json={"username": "rina", "password": "rahasia123", "role": "uploader"})
    rina = login("rina", "rahasia123")
    assert rina.post("/api/me/api-key").status_code == 403
    assert rina.delete("/api/me/api-key").status_code == 403
