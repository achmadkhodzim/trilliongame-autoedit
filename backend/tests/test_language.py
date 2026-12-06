"""Each member picks the dashboard language (English or Bahasa Indonesia); it sticks to them."""

import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import db, users
from app.main import app

pytestmark = pytest.mark.real_auth


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path


def _login(username: str) -> TestClient:
    c = TestClient(app)
    r = c.post("/api/login", json={"username": username, "password": "rahasia123"})
    assert r.status_code == 200, r.text
    return c


def test_new_member_has_no_language_yet(media):
    u = users.create_user("rina", "rahasia123", "uploader")
    assert u["language"] is None
    assert _login("rina").get("/api/me").json()["language"] is None


def test_set_language_rules(media):
    u = users.create_user("rina", "rahasia123", "talent")
    assert users.set_language(u["id"], "id")["language"] == "id"
    assert users.get_user(u["id"])["language"] == "id"
    assert users.set_language(u["id"], "en")["language"] == "en"
    for bad in ("", "fr", "ID", "id-ID"):
        with pytest.raises(ValueError):
            users.set_language(u["id"], bad)
    with pytest.raises(ValueError):
        users.set_language("U9999", "id")


@pytest.mark.parametrize("role", ["owner", "admin", "uploader", "talent"])
def test_every_role_sets_their_own_language(media, role):
    users.create_user("rina", "rahasia123", role)
    users.create_user("budi", "rahasia123", "uploader")
    rina = _login("rina")
    r = rina.put("/api/me/language", json={"language": "id"})
    assert r.status_code == 200, r.text
    assert r.json()["language"] == "id" and r.json()["username"] == "rina"
    assert rina.get("/api/me").json()["language"] == "id"
    assert _login("rina").get("/api/me").json()["language"] == "id"  # a new login keeps it
    assert _login("budi").get("/api/me").json()["language"] is None  # only theirs


def test_bad_language_is_400(media):
    users.create_user("rina", "rahasia123", "uploader")
    rina = _login("rina")
    assert rina.put("/api/me/language", json={"language": "fr"}).status_code == 400
    assert rina.put("/api/me/language", json={}).status_code == 422
    assert rina.get("/api/me").json()["language"] is None


def test_needs_login(media):
    assert TestClient(app).put("/api/me/language", json={"language": "id"}).status_code == 401


def test_old_users_table_gets_the_column(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    path = db.db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(path) as c:  # a users table from before this change
        c.execute("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE "
                  "COLLATE NOCASE, display_name TEXT, password_hash TEXT NOT NULL, "
                  "role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created REAL NOT NULL)")
        c.execute("INSERT INTO users VALUES ('U0001','rina',NULL,'x','uploader',1,0)")
    db.init()
    db.init()  # a restart changes nothing
    assert users.get_user("U0001")["language"] is None
    assert users.set_language("U0001", "id")["language"] == "id"
