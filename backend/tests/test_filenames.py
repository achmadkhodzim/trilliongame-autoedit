import pytest
from fastapi.testclient import TestClient

from app import db, main, products
from app.filenames import download_name


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path.resolve()


def _raw_job(jid: str, created: float) -> None:
    """A job row as the dashboard had it before video ids."""
    with db.conn() as c:
        c.execute("INSERT INTO jobs (id, video, status, created, updated) VALUES (?,?,?,?,?)",
                  (jid, f"{jid}.mp4", "done", created, created))


def test_fold():
    from app.filenames import fold

    assert fold("Rider Vest - Singlet Pria") == "ridervestsingletpria"
    assert fold("L’Oréal Paris") == "lorealparis"
    assert fold("--- ") == ""
    assert len(fold("a" * 60)) == 40


def test_product_stem_prefers_the_typed_file_name():
    from app.filenames import product_stem

    p = {"name": "Sunsilk Shampoo Pouch", "file_name": "shampoosunsilkpouch"}
    assert product_stem(p, None) == "shampoosunsilkpouch"
    assert product_stem({**p, "file_name": ""}, None) == "sunsilkshampoopouch"
    assert product_stem(None, "Rider Vest") == "ridervest"
    assert product_stem(None, None) is None


def test_jobs_get_video_ids_in_order_and_never_again(media):
    a = db.insert_job(id="a", video="a.mp4", status="queued")
    b = db.insert_job(id="b", video="b.mp4", status="queued")
    assert (a["video_id"], b["video_id"]) == ("V0001", "V0002")
    db.delete_job("b")
    assert db.insert_job(id="c", video="c.mp4", status="queued")["video_id"] == "V0003"


def test_backfill_video_ids_by_creation(media):
    _raw_job("t2", 2)
    _raw_job("t1", 1)
    assert db.assign_missing_video_ids() == 2
    assert [db.get_job(j)["video_id"] for j in ("t1", "t2")] == ["V0001", "V0002"]
    assert db.assign_missing_video_ids() == 0


def test_download_name(media):
    j = {"id": "j", "video_id": "V0042", "product_id": None,
         "product_name": "Sunsilk Shampoo Pouch", "file_name": None}
    assert download_name(j) == "sunsilkshampoopouch_V0042.mp4"
    old = {**j, "file_name": "ridervest_3"}  # an old "<stem>_<n>" name is ignored
    assert download_name(old) == "sunsilkshampoopouch_V0042.mp4"
    assert download_name({**j, "product_name": None}) == "V0042.mp4"
    assert download_name({**j, "product_name": None, "video_id": None}) == "j.mp4"


def test_download_name_follows_the_products_typed_file_name(media):
    p = products.save({"name": "Sunsilk Shampoo Pouch", "file_name": "shampoosunsilk"})
    j = {"id": "j", "video_id": "V0007", "product_id": p["id"],
         "product_name": "Sunsilk Shampoo Pouch", "file_name": None}
    assert download_name(j) == "shampoosunsilk_V0007.mp4"


def test_old_download_names_are_all_cleared(media):
    for jid in ("sent", "unsent"):
        db.insert_job(id=jid, video=f"{jid}.mp4", status="done", file_name=f"x_{jid}")
    assert db.forget_old_file_names() == 2
    assert (db.get_job("sent")["file_name"], db.get_job("unsent")["file_name"]) == (None, None)
    assert db.forget_old_file_names() == 0


def test_product_patch_file_name(media):
    p = products.save({"name": "Sunsilk Shampoo Pouch"})
    c = TestClient(main.app)
    r = c.patch(f"/api/products/{p['id']}", json={"file_name": "Shampoo Sunsilk!"})
    assert r.status_code == 200 and r.json()["file_name"] == "shampoosunsilk"
    items = {x["id"]: x for x in c.get("/api/products").json()}
    assert items[p["id"]]["file_stem"] == "shampoosunsilk"


def test_switching_product_drops_an_old_download_name(media, monkeypatch):
    from app import worker

    p1 = products.save({"name": "Sunsilk Shampoo"})
    p2 = products.save({"name": "Rider Vest"})
    db.insert_job(id="j", video="j.mp4", product_id=p1["id"], product_name="Sunsilk Shampoo",
                  status="done", file_name="sunsilkshampoo_1")
    monkeypatch.setattr(main, "_queue_job", lambda *a, **k: None)
    monkeypatch.setattr(worker, "wake", lambda: None)
    r = TestClient(main.app).post("/api/jobs/j/change-product", json={"product": p2["id"]})
    assert r.status_code == 200, r.text
    j = db.get_job("j")
    assert j["file_name"] is None and download_name(j) == f"ridervest_{j['video_id']}.mp4"


def test_job_detail_says_the_download_name(media):
    p = products.save({"name": "Rider Vest"})
    j = db.insert_job(id="j", video="j.mp4", product_id=p["id"], product_name="Rider Vest",
                      status="done")
    r = TestClient(main.app).get("/api/jobs/j")
    assert r.status_code == 200 and r.json()["download_name"] == f"ridervest_{j['video_id']}.mp4"
