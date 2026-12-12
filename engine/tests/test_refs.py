"""Reference photos per product: link and web photos, confirmed crops."""

import os
from io import BytesIO

import pytest
from PIL import Image

from autoeditaff import refs

GOOD = "https://down-id.img.susercontent.com/file/id-11134207-abc_DEF-1"


@pytest.fixture(autouse=True)
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    return tmp_path


def jpeg(w=2000, h=1000) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (w, h), "red").save(buf, "JPEG")
    return buf.getvalue()


def product(**kw):
    p = {"id": "P1", "name": "Sepatu", "ref_photo": None, "links": []}
    p.update(kw)
    return p


def size(path):
    with Image.open(path) as im:
        return im.size


def test_ensure_refs_saves_link_and_web_photos():
    p = product(links=[{"item_id": "111", "image": GOOD}, {"item_id": "222", "image": None}])
    urls = [f"https://x.test/{i}.jpg" for i in range(3)]
    refs.ensure_refs(p, fetch=lambda u: jpeg(), search=lambda q, n: urls)
    d = refs.refs_dir("P1")
    assert sorted(f.name for f in d.iterdir()) == [
        "link_111.jpg", "web.done", "web_0.jpg", "web_1.jpg", "web_2.jpg"]
    for f in d.glob("*.jpg"):
        assert max(size(f)) <= 768


def test_ensure_refs_runs_search_once():
    calls = {"search": 0, "fetch": []}

    def search(q, n):
        calls["search"] += 1
        return ["https://x.test/a.jpg"]

    def fetch(u):
        calls["fetch"].append(u)
        return jpeg()

    p = product()
    refs.ensure_refs(p, fetch=fetch, search=search)
    p["links"] = [{"item_id": "333", "image": GOOD}]
    calls["fetch"].clear()
    refs.ensure_refs(p, fetch=fetch, search=search)
    assert calls["search"] == 1 and calls["fetch"] == [GOOD]


def test_ensure_refs_search_failure_leaves_no_marker():
    def boom(q, n):
        raise RuntimeError("rate limit")

    p = product(links=[{"item_id": "111", "image": GOOD}])
    refs.ensure_refs(p, fetch=lambda u: jpeg(), search=boom)
    d = refs.refs_dir("P1")
    assert (d / "link_111.jpg").exists() and not (d / "web.done").exists()


def test_ensure_refs_skips_failed_downloads_and_foreign_link_urls():
    def fetch(u):
        if u.endswith("bad.jpg"):
            raise OSError("down")
        return jpeg()

    p = product(links=[{"item_id": "9", "image": "https://evil.test/file/abc"}])
    refs.ensure_refs(p, fetch=fetch,
                     search=lambda q, n: ["https://x.test/bad.jpg", "https://x.test/ok.jpg"])
    names = sorted(f.name for f in refs.refs_dir("P1").iterdir())
    assert names == ["web.done", "web_0.jpg"]


def test_ensure_refs_without_name_skips_search():
    def search(q, n):
        raise AssertionError("no search without a name")

    refs.ensure_refs(product(name=None), fetch=lambda u: jpeg(), search=search)
    assert not (refs.refs_dir("P1") / "web.done").exists()


def make_crops(pid, job, n=2):
    refs.save_job_crops(pid, job, [Image.new("RGB", (100, 100)) for _ in range(n)])


def test_cover_refs_prefers_own_crops_from_two_jobs(media):
    photo = media / "shopee.jpg"
    photo.write_bytes(jpeg(50, 50))
    p = product(ref_photo=str(photo), links=[{"item_id": "111", "image": GOOD}])
    refs.ensure_refs(p, fetch=lambda u: jpeg(), search=lambda q, n: ["https://x.test/a.jpg"])
    make_crops("P1", "J1")
    got = {f.name for f in refs.cover_refs(p)}
    assert got == {"shopee.jpg", "link_111.jpg", "web_0.jpg"}
    make_crops("P1", "J2")
    assert refs.cover_refs(p) == sorted(refs.crops_dir("P1").glob("*.jpg"))
    assert len(refs.cover_refs(p)) == 4


def test_match_refs_without_photo():
    p = product()
    refs.ensure_refs(p, fetch=lambda u: jpeg(), search=lambda q, n: ["https://x.test/a.jpg"])
    assert refs.match_refs(p) == []
    make_crops("P1", "J1")
    assert refs.match_refs(p) == sorted(refs.crops_dir("P1").glob("*.jpg"))


def test_save_job_crops_moves_between_products():
    out = refs.save_job_crops("P1", "J1", [Image.new("RGB", (900, 600)) for _ in range(6)])
    assert len(out) == 5 and len(list(refs.crops_dir("P1").glob("J1_*.jpg"))) == 5
    refs.save_job_crops("P2", "J1", [Image.new("RGB", (900, 600)) for _ in range(2)])
    assert not list(refs.crops_dir("P1").glob("J1_*.jpg"))
    d2 = refs.crops_dir("P2")
    assert sorted(f.name for f in d2.glob("*.jpg")) == ["J1_0.jpg", "J1_1.jpg"]
    assert all(max(size(f)) <= 384 for f in d2.glob("*.jpg"))


def test_save_job_crops_keeps_40_newest():
    for j in range(9):
        files = refs.save_job_crops("P1", f"J{j}", [Image.new("RGB", (50, 50))] * 5)
        for f in files:
            os.utime(f, (1000 + j, 1000 + j))
    left = sorted(f.name for f in refs.crops_dir("P1").glob("*.jpg"))
    assert len(left) == 40
    assert not any(n.startswith("J0_") for n in left)


def test_save_leaves_no_temp_files():
    refs.save_job_crops("P1", "j1", [Image.new("RGB", (60, 60))])
    refs.ensure_refs(product(), fetch=lambda u: jpeg(), search=lambda q, n: ["https://x.test/a"])
    names = [f.name for d in (refs.crops_dir("P1"), refs.refs_dir("P1")) for f in d.iterdir()]
    assert names and not [n for n in names if n.endswith(".tmp") or ".tmp" in n]


def test_save_job_crops_tolerates_vanished_old_crop(monkeypatch):
    make_crops("P1", "j1")
    real = refs.Path.unlink
    calls = []

    def flaky(self, missing_ok=False):
        calls.append(missing_ok)
        real(self, missing_ok=True)
        real(self, missing_ok=missing_ok)  # a second delete would raise without missing_ok

    monkeypatch.setattr(refs.Path, "unlink", flaky)
    make_crops("P1", "j1")
    assert calls and all(calls)


def _client(handler):
    import httpx
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_default_fetch_follows_redirect_and_rejects_errors(monkeypatch):
    import httpx

    def handler(req):
        if req.url.path == "/a":
            return httpx.Response(302, headers={"location": "https://x.test/b"})
        if req.url.path == "/b":
            return httpx.Response(200, content=b"data")
        if req.url.path == "/big":
            return httpx.Response(200, content=b"x" * (refs.FETCH_MAX + 1))
        return httpx.Response(404)

    c = _client(handler)
    monkeypatch.setattr(httpx, "stream",
                        lambda method, url, **kw: c.stream(method, url, **kw))
    assert refs._default_fetch("https://x.test/a") == b"data"
    with pytest.raises(httpx.HTTPStatusError):
        refs._default_fetch("https://x.test/missing")
    with pytest.raises(ValueError):
        refs._default_fetch("https://x.test/big")


def test_ensure_refs_all_downloads_failing_leaves_no_marker():
    def fetch(u):
        raise OSError("down")

    refs.ensure_refs(product(), fetch=fetch,
                     search=lambda q, n: [f"https://x.test/{i}" for i in range(3)])
    assert not (refs.refs_dir("P1") / "web.done").exists()


def test_ensure_refs_empty_search_marks_done():
    refs.ensure_refs(product(), fetch=lambda u: jpeg(), search=lambda q, n: [])
    assert (refs.refs_dir("P1") / "web.done").exists()
