from app.fixmerge import merge


def _f(fid, kind, src, new_text=None):
    return {"id": fid, "kind": kind, "src": src, "text": "x", "new_text": new_text, "label": fid}


def test_a_new_cut_replaces_an_older_put_back_on_the_same_words():
    items = [_f("r1", "restore", [74.28, 74.7]), _f("c0", "cut", [10.0, 11.0])]
    out, dropped = merge(items, [_f("c1", "cut", [74.28, 75.76])])
    assert [i["id"] for i in out] == ["c0", "c1"]
    assert [d["id"] for d in dropped] == ["r1"]


def test_a_new_put_back_replaces_an_older_cut_it_overlaps():
    out, dropped = merge([_f("c1", "cut", [5.0, 6.0])], [_f("r1", "restore", [5.5, 5.9])])
    assert [i["id"] for i in out] == ["r1"] and [d["id"] for d in dropped] == ["c1"]


def test_unrelated_fixes_stay_and_same_id_is_not_duplicated():
    items = [_f("c1", "cut", [1.0, 2.0]), _f("r1", "restore", [3.0, 4.0])]
    out, dropped = merge(items, [_f("c1", "cut", [1.0, 2.0]), _f("c2", "cut", [2.0, 3.0])])
    assert [i["id"] for i in out] == ["r1", "c1", "c2"] and dropped == []


def test_a_new_caption_fix_replaces_the_old_one_for_that_word():
    items = [_f("k1", "caption", [1.0, 1.4], "Melisil")]
    out, dropped = merge(items, [_f("k2", "caption", [1.0, 1.4], "Melasil")])
    assert [i["new_text"] for i in out] == ["Melasil"] and len(dropped) == 1


def _t(fid, kind, src):
    return {**_f(fid, kind, src), "by": "timeline"}


def test_a_note_cut_inside_a_timeline_put_back_only_takes_its_own_range():
    items = [_t("tr", "restore", [10.0, 13.0]), _f("c0", "cut", [1.0, 2.0])]
    out, dropped = merge(items, [_f("n1", "cut", [11.0, 11.5])])
    pieces = [i for i in out if i.get("by") == "timeline"]
    assert [p["src"] for p in pieces] == [[10.0, 11.0], [11.5, 13.0]]
    assert all(p["kind"] == "restore" for p in pieces)
    assert len({p["id"] for p in pieces} | {"tr"}) == 3
    assert pieces[0]["label"] == "Put back part of the take (take 0:10.0–0:11.0)"
    assert [i["id"] for i in out][-2:] == ["c0", "n1"]
    assert [d["id"] for d in dropped] == ["tr"]


def test_a_note_put_back_trims_a_timeline_cut_and_drops_slivers():
    items = [_t("tc", "cut", [5.0, 7.0])]
    out, dropped = merge(items, [_f("n1", "restore", [4.0, 6.99])])
    assert [i["src"] for i in out if i.get("by") == "timeline"] == []
    assert [d["id"] for d in dropped] == ["tc"]
    out, _ = merge(items, [_f("n2", "restore", [4.0, 6.0])])
    tl = [i for i in out if i.get("by") == "timeline"]
    assert [i["src"] for i in tl] == [[6.0, 7.0]] and tl[0]["kind"] == "cut"
    assert tl[0]["label"].startswith("Cut part of the take (take 0:06.0")


def test_a_note_fix_of_the_same_kind_or_elsewhere_leaves_a_timeline_edit_alone():
    items = [_t("tr", "restore", [10.0, 13.0])]
    out, dropped = merge(items, [_f("n1", "restore", [11.0, 12.0]), _f("n2", "cut", [20, 21])])
    assert out[0] == items[0] and dropped == []
