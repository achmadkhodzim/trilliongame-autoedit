from autoeditaff import handedit as he

_WORDS = [("cara", 10.0), ("minumnya", 10.4), ("gampang", 12.0)]
W = [{"w": w, "s": s, "e": s + 0.3} for w, s in _WORDS]


def _fx(*items):
    return {"notes": [], "items": list(items)}


def test_apply_cuts_then_restores_hard():
    fx = he.merge(None, [(10.0, 10.8)], [(20.0, 21.0)], W)
    assert he.apply([[0.0, 15.0]], fx, 30.0) == [[0.0, 10.0], [10.8, 15.0], [20.0, 21.0]]


def test_apply_clamps_to_take():
    fx = he.merge(None, [], [(-1.0, 0.5), (29.5, 31.0)], W)
    assert he.apply([[5.0, 6.0]], fx, 30.0) == [[0.0, 0.5], [5.0, 6.0], [29.5, 30.0]]


def test_diff_ignores_slivers():
    assert he.diff([(1.0, 5.0)], [(1.0, 5.0 + 0.01)]) == ([], [])
    assert he.diff([(1.0, 5.0)], [(1.0, 4.0)]) == ([(4.0, 5.0)], [])


def test_newest_edit_wins_over_older_timeline_edit():
    fx = he.merge(None, [(10.0, 11.0)], [], W)
    fx = he.merge(fx, [], [(10.5, 11.0)], W)
    assert he.hand_cuts(fx) == [(10.0, 10.5)] and he.hand_restores(fx) == [(10.5, 11.0)]


def test_note_fixes_untouched_and_reset_keeps_them():
    note = {
        "id": "n1", "kind": "cut", "src": [1.0, 2.0], "text": "x", "new_text": None, "label": "x",
    }
    fx = he.merge(_fx(note), [(10.0, 10.8)], [], W, hook_off=True)
    assert note in fx["items"] and len(he.hand_items(fx)) == 2
    assert he.reset(fx)["items"] == [note]


def test_labels_name_the_words():
    fx = he.merge(None, [(10.0, 10.8)], [(11.0, 11.5)], W)
    labels = [i["label"] for i in he.hand_items(fx)]
    assert labels == [
        "Cut “cara minumnya” (take 0:10.0–0:10.8)",
        "Put back a pause (take 0:11.0–0:11.5)",
    ]


def test_saving_the_preview_result_reproduces_it():
    """merge + apply on the engine's own keep gives exactly the kept list the user saw."""
    K = [(0.0, 9.0), (12.0, 20.0)]
    fx = he.merge(None, [(3.0, 4.0)], [(9.0, 10.0)], W)
    shown = [tuple(k) for k in he.apply(K, fx, 30.0)]
    target = [(0.0, 3.0), (3.5, 10.0), (12.0, 15.0), (16.0, 20.0)]
    cuts, restores = he.diff(shown, target)
    fx = he.merge(fx, cuts, restores, W)
    assert [tuple(k) for k in he.apply(K, fx, 30.0)] == target
