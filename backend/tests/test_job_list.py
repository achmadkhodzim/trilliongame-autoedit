"""GET /api/jobs: date range and search words."""
# ruff: noqa: E501, E702, F811

import pytest

from app import accounts, db
from tests.test_posts import L, login, media, owner  # noqa: F401

pytestmark = pytest.mark.real_auth


def _ids(c, qs=""):
    r = c.get("/api/jobs" + qs)
    assert r.status_code == 200, r.text
    return [j["id"] for j in r.json()]


def test_range_bounds(owner):
    for i in (100, 200, 300):
        db.insert_job(id=f"j{i}", video="a.mp4", status="done", created=i)
    assert sorted(_ids(owner, "?since=100&until=300")) == ["j100", "j200"]


def test_range_not_capped(owner):
    for i in range(1, 206):
        db.insert_job(id=f"j{i}", video="a.mp4", status="done", created=i)
    assert len(_ids(owner, "?since=0&until=1000")) == 205
    assert len(_ids(owner)) == 200


def test_search_words_any_order_case(owner):
    a = accounts.create_account("Akun 1", "akun1")
    db.insert_job(id="s1", video="take.mp4", video_id="V0012", status="done",
                  product_name="Vest", account_id=a["id"])
    for qs in ("?q=v0012", "?q=%20%20VEST%20%20", "?q=akun%20vest"):
        assert _ids(owner, qs) == ["s1"], qs
    assert _ids(owner, "?q=celana") == []


def test_search_matches_cover_title(owner, L):
    from afstore import products as store

    from app import products as prod
    with prod.db() as c:
        store.save_product(c, {"id": L["P"], "name": "Vest", "cover_title": "Rompi Adem"})
        c.commit()
    db.insert_job(id="c1", video="x.mp4", status="done", product_id=L["P"])
    assert _ids(owner, "?q=rompi") == ["c1"]


def test_search_with_product(owner, L):
    db.insert_job(id="p1", video="take.mp4", status="done", product_id=L["P"], created=1)
    db.insert_job(id="p2", video="take.mp4", status="done", product_id=L["L9"], created=2)
    assert sorted(_ids(owner, "?q=take")) == ["p1", "p2"]
    assert _ids(owner, f"?product={L['P']}&q=take") == ["p1"]


def test_no_params_unchanged(owner, L):
    db.insert_job(id="p1", video="a.mp4", status="done", product_id=L["P"], created=1)
    db.insert_job(id="p2", video="b.mp4", status="done", product_id=L["P"], created=2)
    db.insert_job(id="p3", video="c.mp4", status="done", created=3)
    assert _ids(owner) == ["p3", "p2", "p1"]
    assert _ids(owner, f"?product={L['P']}") == ["p2", "p1"]
    assert _ids(owner, "?q=%20") == ["p3", "p2", "p1"]


def test_has_video_says_whether_the_take_is_still_there(owner, media):
    """The Jobs page's bulk redo skips edits whose take was deleted."""
    take = media / "input" / "kept.mp4"
    take.parent.mkdir(parents=True, exist_ok=True)
    take.write_bytes(b"x")
    db.insert_job(id="k1", video=str(take), status="done", created=1)
    db.insert_job(id="g1", video=str(media / "input" / "gone.mp4"), status="done", created=2)
    r = owner.get("/api/jobs")
    assert {j["id"]: j["has_video"] for j in r.json()} == {"k1": True, "g1": False}
