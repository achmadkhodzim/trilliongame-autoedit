"""Accounts: each has its own input folder; a video gets the account of its folder."""
# ruff: noqa: E501

import json

import pytest
from fastapi.testclient import TestClient

from app import accounts, db, users, worker
from app.main import app


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path.resolve()


@pytest.fixture
def client(media):
    return TestClient(app)


def test_create_account_makes_its_folder(media):
    a = accounts.create_account("Akun 1", "akun1", studio="Studio A", shopee_username="omg.id")
    assert (a["id"], a["folder"], a["active"]) == ("A0001", "akun1", True)
    assert (media / "input" / "akun1").is_dir()


@pytest.mark.parametrize("folder", ["", "Akun1", "akun 1", "../x", "a/b", "x" * 41])
def test_bad_folders_are_refused(media, folder):
    with pytest.raises(ValueError):
        accounts.create_account("X", folder)


def test_empty_name_is_refused(media):
    with pytest.raises(ValueError):
        accounts.create_account("  ", "akun1")


def test_folder_is_unique_ignoring_case(media):
    accounts.create_account("Akun 1", "akun1")
    (media / "input" / "AKUN2").mkdir()
    accounts.create_account("Akun 2", "akun2")             # an existing folder is adopted, not an error
    with pytest.raises(ValueError):
        accounts.create_account("Again", "akun1")


def test_update_and_list(media):
    a = accounts.create_account("Akun 1", "akun1")
    accounts.create_account("Akun 2", "akun2")
    b = accounts.update_account(a["id"], name="Satu", active=False)
    assert (b["name"], b["active"], b["folder"]) == ("Satu", False, "akun1")
    assert [x["id"] for x in accounts.list_accounts()] == ["A0001", "A0002"]
    assert [x["id"] for x in accounts.list_accounts(active_only=True)] == ["A0002"]


def test_account_for_path(media):
    a = accounts.create_account("Akun 1", "akun1")
    inp = media / "input"
    assert accounts.account_for_path(inp / "akun1" / "IMG_1.mp4") == a["id"]
    assert accounts.account_for_path(inp / "Akun1" / "IMG_1.mp4") == a["id"]
    assert accounts.account_for_path(inp / "IMG_1.mp4") is None
    assert accounts.account_for_path(inp / "old" / "IMG_1.mp4") is None


def test_imported_cli_job_gets_its_account(media):
    a = accounts.create_account("Akun 1", "akun1")
    d = media / "work" / "j1"
    d.mkdir(parents=True)
    (d / "job.json").write_text(json.dumps({"video": str(media / "input" / "akun1" / "IMG_1.mp4")}))
    worker.import_existing()
    assert db.get_job("j1")["account_id"] == a["id"]


def test_owner_sets_an_account(client, media):
    a = accounts.create_account("Akun 1", "akun1")
    db.insert_job(id="j1", video=str(media / "input" / "x.mp4"), status="done")
    assert client.put("/api/jobs/j1/account", json={"account_id": a["id"]}).json()["account_id"] == a["id"]
    assert client.put("/api/jobs/j1/account", json={"account_id": "A9999"}).status_code == 400
    assert client.put("/api/jobs/nope/account", json={"account_id": None}).status_code == 404
    r = client.put("/api/jobs/j1/account", json={"account_id": None})
    assert r.json()["account_id"] is None


def test_account_routes_for_owner(client, media):
    r = client.post("/api/accounts", json={"name": "Akun 1", "folder": "akun1"})
    assert r.status_code == 200 and r.json()["id"] == "A0001"
    assert client.post("/api/accounts", json={"name": "X", "folder": "Bad"}).status_code == 400
    assert client.patch("/api/accounts/A0001", json={"studio": "S"}).json()["studio"] == "S"
    assert client.patch("/api/accounts/A9999", json={"studio": "S"}).status_code == 404
    assert [a["id"] for a in client.get("/api/accounts").json()] == ["A0001"]


@pytest.mark.real_auth
def test_roles_on_account_routes(media):
    users.create_user("akhoz", "rahasia123", "owner")
    users.create_user("upl", "rahasia123", "uploader")
    users.create_user("tal", "rahasia123", "talent")

    def login(u):
        c = TestClient(app)
        assert c.post("/api/login", json={"username": u, "password": "rahasia123"}).status_code == 200
        return c

    assert login("upl").post("/api/accounts", json={"name": "X", "folder": "x"}).status_code == 403
    assert login("tal").get("/api/accounts").status_code == 200
