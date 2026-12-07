import pytest

from autoeditaff import verdicts as vd


def test_overlap_share_uses_the_shorter_range():
    assert vd.overlap_share([0, 10], [4, 6]) == 1.0
    assert vd.overlap_share([0, 2], [1, 3]) == 0.5
    assert vd.overlap_share([0, 1], [2, 3]) == 0.0


def test_merge_replaces_overlapping_same_origin():
    old = vd.merge(None, [{"src": [1, 2], "origin": "cut", "verdict": "right", "kind": "retake"},
                          {"src": [1, 2], "origin": "unsure", "verdict": "wrong"}], "rina", "t1")
    new = vd.merge(old, [{"src": [1.1, 2.1], "origin": "cut", "verdict": "wrong"}], "budi", "t2")
    assert [(i["origin"], i["verdict"], i["user"]) for i in new["items"]] == [
        ("unsure", "wrong", "rina"), ("cut", "wrong", "budi")]
    assert vd.match(new["items"], 1.0, 2.0, "cut")["verdict"] == "wrong"
    assert vd.match(new["items"], 5.0, 6.0, "cut") is None


@pytest.mark.parametrize("bad", [
    {"src": [2, 1], "origin": "cut", "verdict": "right"},
    {"src": [1, float("nan")], "origin": "cut", "verdict": "right"},
    {"src": [1, 2], "origin": "x", "verdict": "right"},
    {"src": [1, 2], "origin": "cut", "verdict": "maybe"},
])
def test_merge_refuses_bad_items(bad):
    with pytest.raises(ValueError):
        vd.merge(None, [bad], "u", "t")
