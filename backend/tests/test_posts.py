"""Download records: who downloaded each video, and no download without an account."""
# ruff: noqa: E501

import pytest
from fastapi.testclient import TestClient

from app import accounts, db, downloads, users
from app.main import app

pytestmark = pytest.mark.real_auth


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path.resolve()


@pytest.fixture
def owner_client(media):
    users.create_user("akhoz", "rahasia123", "owner")
    c = TestClient(app)
    r = c.post("/api/login", json={"username": "akhoz", "password": "rahasia123"})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def done_job(media, monkeypatch):
    a = accounts.create_account("Akun 1", "akun1")
    out = media / "output"
    out.mkdir()
    (out / "j1.mp4").write_bytes(b"render")
    (out / "j1_thumb1.jpg").write_bytes(b"cover")
    (media / "work" / "j1").mkdir(parents=True)
    db.insert_job(id="j1", video="take.mp4", status="done", output=str(out / "j1.mp4"),
                  thumbnails=[str(out / "j1_thumb1.jpg")], file_name="vest_1", account_id=a["id"])

    def fake_prepare(job, output, cover):
        p = downloads.file_path(job["id"])
        p.write_bytes(b"download")
        return p

    monkeypatch.setattr(downloads, "prepare", fake_prepare)
    return "j1"


def test_each_download_is_recorded(owner_client, done_job):
    owner_client.post(f"/api/jobs/{done_job}/download")
    for _ in range(2):
        assert owner_client.get(f"/api/jobs/{done_job}/download-file").status_code == 200
    owner_client.head(f"/api/jobs/{done_job}/download-file")
    d = owner_client.get(f"/api/jobs/{done_job}/downloads").json()
    assert len(d) == 2 and d[0]["file_name"].endswith(".mp4")
    assert d[0]["display_name"] and d[0]["user_id"] and d[0]["at"] >= d[1]["at"]


def test_no_account_no_download(owner_client, done_job):
    db.update_job(done_job, account_id=None)
    r = owner_client.post(f"/api/jobs/{done_job}/download")
    assert r.status_code == 409 and r.json()["detail"] == "Set an account first"
    r = owner_client.get(f"/api/jobs/{done_job}/download-file")
    assert r.status_code == 409 and r.json()["detail"] == "Set an account first"
    assert owner_client.get(f"/api/jobs/{done_job}/downloads").json() == []
