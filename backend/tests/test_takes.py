"""Takes live in input/ and in account folders; nothing else is a take."""
# ruff: noqa: E501

import pytest
from fastapi.testclient import TestClient

from app import accounts, db, users
from app.main import app


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    (tmp_path / "input").mkdir(exist_ok=True)
    return tmp_path.resolve()


@pytest.fixture
def client(media):
    return TestClient(app)


def test_takes_list_root_and_account_folders_only(client, media):
    a = accounts.create_account("Akun 1", "akun1")
    inp = media / "input"
    (inp / "root.mp4").write_bytes(b"x")
    (inp / "akun1" / "a.mp4").write_bytes(b"x")
    (inp / "old").mkdir()
    (inp / "old" / "stray.mp4").write_bytes(b"x")
    got = {t["name"]: t["account_id"] for t in client.get("/api/inputs").json()}
    assert got == {"root.mp4": None, "akun1/a.mp4": a["id"]}


def test_upload_into_an_account_folder(client, media):
    a = accounts.create_account("Akun 1", "akun1")
    r = client.post("/api/inputs", data={"account_id": a["id"]}, files=[("files", ("t.mp4", b"x", "video/mp4"))])
    assert r.json() == ["akun1/t.mp4"] and (media / "input" / "akun1" / "t.mp4").exists()


def test_upload_with_an_unknown_or_inactive_account_is_refused(client, media):
    a = accounts.create_account("Akun 1", "akun1")
    accounts.update_account(a["id"], active=False)
    f = [("files", ("t.mp4", b"x", "video/mp4"))]
    assert client.post("/api/inputs", data={"account_id": a["id"]}, files=f).status_code == 400
    assert client.post("/api/inputs", data={"account_id": "A9999"}, files=f).status_code == 400


def test_job_from_an_account_folder_gets_the_account(client, media):
    a = accounts.create_account("Akun 1", "akun1")
    (media / "input" / "akun1" / "IMG_1.mp4").write_bytes(b"x")
    r = client.post("/api/jobs", json={"videos": ["AKUN1/IMG_1.mp4"], "product": "Lipcream OMG"})
    assert r.status_code == 200
    assert (r.json()[0]["account_id"], r.json()[0]["account_name"]) == (a["id"], "Akun 1")
    t = client.get("/api/inputs").json()
    assert t[0]["name"] == "akun1/IMG_1.mp4" and t[0]["jobs"] == 1


def test_delete_a_take_in_an_account_folder(client, media):
    accounts.create_account("Akun 1", "akun1")
    p = media / "input" / "akun1" / "a.mp4"
    p.write_bytes(b"x")
    assert client.delete("/api/inputs/akun1/a.mp4").status_code == 200 and not p.exists()


@pytest.mark.parametrize("name", ["../x.mp4", "akun1/../../.env", "old/x.mp4", "akun1/sub/x.mp4", "C:/x.mp4"])
def test_path_tricks_are_refused(client, media, name):
    accounts.create_account("Akun 1", "akun1")
    assert client.post("/api/jobs", json={"videos": [name], "product": "X"}).status_code == 400
    assert client.delete(f"/api/inputs/{name}").status_code in (400, 404, 405)  # 405: the client folded ".." away, nothing matched


@pytest.mark.real_auth
def test_talent_upload_needs_an_account_and_sees_only_their_takes(media):
    a = accounts.create_account("Akun 1", "akun1")
    users.create_user("t1", "rahasia123", "talent")
    c = TestClient(app)
    assert c.post("/api/login", json={"username": "t1", "password": "rahasia123"}).status_code == 200
    f = [("files", ("t.mp4", b"x", "video/mp4"))]
    r = c.post("/api/inputs", files=f)
    assert r.status_code == 400 and r.json()["detail"] == "Pick an account"
    assert c.post("/api/inputs", data={"account_id": a["id"]}, files=f).json() == ["akun1/t.mp4"]
    (media / "input" / "akun1" / "other.mp4").write_bytes(b"x")
    assert [t["name"] for t in c.get("/api/inputs").json()] == ["akun1/t.mp4"]


@pytest.mark.real_auth
def test_owner_job_from_account_folder_real_auth(media):
    a = accounts.create_account("Akun 1", "akun1")
    (media / "input" / "akun1" / "IMG_1.mp4").write_bytes(b"x")
    users.create_user("o1", "rahasia123", "owner")
    c = TestClient(app)
    assert c.post("/api/login", json={"username": "o1", "password": "rahasia123"}).status_code == 200
    r = c.post("/api/jobs", json={"videos": ["akun1/IMG_1.mp4"], "product": "Lipcream OMG"})
    assert (r.json()[0]["account_id"], r.json()[0]["account_name"]) == (a["id"], "Akun 1")
