import json

import pytest
from fastapi.testclient import TestClient

from app import db, main


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path.resolve()


def _done(jid: str, finished: float, product_id: str | None = "p1",
          product_name: str | None = "Sunsilk Shampoo Pouch") -> None:
    db.insert_job(id=jid, video=f"{jid}.mp4", product_id=product_id, product_name=product_name,
                  status="done", finished=finished)


def _name(jid: str) -> str | None:
    return db.get_job(jid)["file_name"]  # type: ignore[index]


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


def test_names_count_up_per_stem_and_are_never_reused(media):
    for j in ("a", "b", "c", "d"):
        _done(j, 1)
    assert db.assign_file_name("a", "x") == "x_1"
    assert db.assign_file_name("b", "x") == "x_2"
    db.delete_job("b")
    assert db.assign_file_name("c", "x") == "x_3"
    assert db.assign_file_name("d", "y") == "y_1"
    assert _name("a") == "x_1" and _name("c") == "x_3"


def test_backfill_numbers_in_finished_order(media):
    _done("t3", 3)
    _done("t1", 1)
    _done("t2", 2)
    db.insert_job(id="run", video="run.mp4", product_id="p1", status="running")
    stem = lambda j: "x"  # noqa: E731
    assert db.assign_missing_file_names(stem) == 3
    assert [_name(j) for j in ("t1", "t2", "t3")] == ["x_1", "x_2", "x_3"]
    assert _name("run") is None
    assert db.assign_missing_file_names(stem) == 0


def test_product_patch_file_name(media):
    (media / "products").mkdir(exist_ok=True)
    (media / "products" / "p1.json").write_text(
        json.dumps({"id": "p1", "name": "Sunsilk Shampoo Pouch"}), encoding="utf-8")
    _done("fresh", 1)
    _done("posted", 2)
    db.assign_file_name("fresh", "sunsilkshampoopouch")
    db.assign_file_name("posted", "sunsilkshampoopouch")
    (media / "work" / "posted").mkdir(parents=True)
    (media / "work" / "posted" / "download.json").write_text("{}", encoding="utf-8")

    c = TestClient(main.app)
    r = c.patch("/api/products/p1", json={"file_name": "Shampoo Sunsilk!"})
    assert r.status_code == 200 and r.json()["file_name"] == "shampoosunsilk"
    assert _name("fresh") == "shampoosunsilk_1"
    assert _name("posted") == "sunsilkshampoopouch_2"
    items = {p["id"]: p for p in c.get("/api/products").json()}
    assert items["p1"]["file_stem"] == "shampoosunsilk"


def test_first_finish_names_the_edit_and_a_rerender_keeps_it(media):
    from app import worker

    db.insert_job(id="j", video="j.mp4", product_id=None, product_name="Rider Vest",
                  status="running")
    worker.sync_from_summary("j", status="done")
    assert _name("j") == "ridervest_1"
    worker.sync_from_summary("j", status="done")
    assert _name("j") == "ridervest_1"


def test_switching_product_gives_the_new_products_next_name(media, monkeypatch):
    from app import worker

    (media / "products").mkdir(exist_ok=True)
    for pid, name in (("p1", "Sunsilk Shampoo"), ("p2", "Rider Vest")):
        (media / "products" / f"{pid}.json").write_text(
            json.dumps({"id": pid, "name": name}), encoding="utf-8")
    _done("j", 1, "p1", "Sunsilk Shampoo")
    db.assign_file_name("j", "sunsilkshampoo")
    monkeypatch.setattr(main, "_queue_job", lambda *a, **k: None)
    monkeypatch.setattr(worker, "wake", lambda: None)
    r = TestClient(main.app).post("/api/jobs/j/change-product", json={"product": "p2"})
    assert r.status_code == 200, r.text
    assert _name("j") is None
    worker.sync_from_summary("j", status="done")
    assert _name("j") == "ridervest_1"
    _done("k", 2, "p1", "Sunsilk Shampoo")
    assert db.assign_file_name("k", "sunsilkshampoo") == "sunsilkshampoo_2"  # _1 never again
