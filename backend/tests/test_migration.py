"""Startup moves the old product files into the database once, and the jobs follow."""

import json
import os

import pytest

from app import db, products, shopee_ext


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()  # a dashboard from before this change: jobs, no products table rows yet
    db.insert_job(id="j1", video="j1.mp4", product_id="111", product_name="Rider Vest",
                  status="done")
    db.insert_job(id="j2", video="j2.mp4", candidates=["111", "222", "999"], status="queued")
    d = tmp_path / "products"
    d.mkdir(exist_ok=True)
    for i, (item, name) in enumerate((("111", "Rider Vest"), ("222", "Sunsilk Pouch"))):
        f = d / f"{item}.json"
        f.write_text(json.dumps({"id": item, "shop_id": "9", "name": name,
                                 "url": f"https://s.shopee.co.id/{item}"}), encoding="utf-8")
        os.utime(f, (1000 + i, 1000 + i))  # 111 is the older file
    shopee_ext.retry_all()
    return d


def test_startup_moves_products_and_jobs_once(media):
    db.init()
    assert db.get_job("j1")["product_id"] == "P0001"
    assert db.get_job("j2")["candidates"] == ["P0001", "P0002", "999"]
    assert (media / "legacy" / "111.json").exists() and not (media / "111.json").exists()
    db.init()  # a restart changes nothing
    assert sorted(p["id"] for p in products.list_products()) == ["P0001", "P0002"]
    assert db.get_job("j1")["product_id"] == "P0001"
    assert products.get("P0001")["name"] == "Rider Vest"
    assert products.get("111")["id"] == "P0001"  # an old id still finds its product


def test_extension_queue_uses_link_item_ids(media):
    db.init()
    item = shopee_ext.pending()["item"]
    assert item["item_id"] in ("111", "222") and "/product/9/" in item["page"]


def test_old_job_files_follow_the_new_product_ids(media):  # final review
    from app import worker

    jd = media.parent / "work" / "j1"
    jd.mkdir(parents=True)
    (jd / "job.json").write_text(json.dumps({"product": "Rider Vest", "product_id": "111",
                                             "video": "j1.mp4"}), encoding="utf-8")
    db.init()
    assert worker.remap_job_files() == 1
    assert json.loads((jd / "job.json").read_text(encoding="utf-8"))["product_id"] == "P0001"
    assert worker.remap_job_files() == 0
