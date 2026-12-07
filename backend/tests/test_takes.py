"""Takes live in input/ and in account folders; nothing else is a take."""
# ruff: noqa: E501

import pytest
from fastapi.testclient import TestClient

from app import accounts, db, scope, users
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
    scope.set_accounts(users.find_username("t1")["id"], [a["id"]])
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


def _bell():
    from app import events
    return [(e["title"], e["body"]) for e in reversed(events.recent(50))]


def test_first_scan_is_quiet_then_new_takes_ring_the_bell_per_account(client, media):
    from app import takes
    accounts.create_account("HEURA", "heura")
    inp = media / "input"
    (inp / "old.mp4").write_bytes(b"x")
    assert takes.scan(now=1000) == []  # what was already there is not news
    (inp / "heura" / "IMG_1.mov").write_bytes(b"x")
    (inp / "heura" / "IMG_2.mov").write_bytes(b"x")
    (inp / "loose.mp4").write_bytes(b"x")
    new = takes.scan(now=2000)
    assert sorted(t["name"] for t in new) == ["heura/IMG_1.mov", "heura/IMG_2.mov", "loose.mp4"]
    assert sorted(_bell()) == [("2 new takes in HEURA", "IMG_1, IMG_2"), ("New take in input/", "loose")]
    assert takes.scan(now=3000) == []  # seen once, reported once
    got = {t["name"]: t["arrived"] for t in client.get("/api/inputs").json()}
    assert got["heura/IMG_1.mov"] == 2000 and got["old.mp4"] <= 1000


def test_dashboard_uploads_and_returning_files(client, media):
    from app import takes
    a = accounts.create_account("HEURA", "heura")
    takes.scan()
    client.post("/api/inputs", data={"account_id": a["id"]}, files=[("files", ("t.mp4", b"x", "video/mp4"))])
    assert takes.scan() == []  # the uploader knows: no bell
    p = media / "input" / "heura" / "t.mp4"
    p.unlink()
    takes.scan()
    p.write_bytes(b"x")  # same name again later: the uploads table still names it
    assert takes.scan() == []
    (media / "input" / "x.mp4").write_bytes(b"x")
    takes.scan(now=10)
    (media / "input" / "x.mp4").unlink()
    takes.scan(now=20)
    (media / "input" / "x.mp4").write_bytes(b"x")
    assert [t["name"] for t in takes.scan(now=30)] == ["x.mp4"]  # gone and back: new again


def test_skip_takes_a_take_off_the_queue_and_back(client, media):
    (media / "input" / "a.mp4").write_bytes(b"x")
    assert client.post("/api/inputs/skip", json={"names": ["a.mp4"]}).json() == {"changed": 1}
    assert client.get("/api/inputs").json()[0]["skipped"] is True
    client.post("/api/inputs/skip", json={"names": ["a.mp4"], "skip": False})
    assert client.get("/api/inputs").json()[0]["skipped"] is False
    assert client.post("/api/inputs/skip", json={"names": ["nope.mp4"]}).json() == {"changed": 0}
