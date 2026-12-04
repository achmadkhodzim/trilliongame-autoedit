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


# --- timeline_data -------------------------------------------------------------------------
from autoeditaff import wording  # noqa: E402

INFO = {"duration": 14.0, "fps": 30.0, "has_audio": True}
TR = {"segments": [{"words": [{"w": "Ocarin", "s": 1.0, "e": 1.4},
                              {"w": "bagus", "s": 2.0, "e": 2.4},
                              {"w": "banget", "s": 9.0, "e": 9.4}]}]}
EDL = {"segments": [{"role": "main", "src": [0.0, 5.0], "out": [0.0, 5.0]}]}
FIX_OCARIN = {"s": 1.0, "from": "Ocarin", "to": "Octarine"}


def test_timeline_data_shape_and_caption_words():
    plan = {"key": wording.key(TR), "fixes": [FIX_OCARIN]}
    d = he.timeline_data(INFO, TR, EDL, None, plan, [-40.0, -12.3], True)
    assert set(d) == {"duration", "fps", "has_audio", "source_missing", "hop", "levels", "words",
                      "keep", "hook", "out_offset", "hook_off", "edits"}
    assert any(w["w"] == "Octarine" for w in d["words"]) and d["levels"] == [-40.0, -12.3]
    assert [w["kept"] for w in d["words"]] == [True, True, False]
    assert d["keep"] == [[0.0, 5.0]] and d["hook"] is None and d["hook_off"] is False
    assert d["out_offset"] == 0.0


def test_timeline_data_out_offset_includes_the_hook_flash():
    edl = {"segments": [{"role": "hook", "src": [9.0, 9.4], "out": [0.0, 0.4]},
                        {"role": "main", "src": [0.0, 5.0], "out": [0.52, 5.52]}]}
    d = he.timeline_data(INFO, TR, edl, None, None, None, True)
    assert d["out_offset"] == 0.52 and d["keep"] == [[0.0, 5.0]]


def test_timeline_data_without_audio_or_source():
    d = he.timeline_data({**INFO, "has_audio": False}, TR, EDL, None, None, None, False)
    assert d["levels"] == [] and d["source_missing"] is True and d["has_audio"] is False


def test_timeline_data_uses_effective_keep_when_edl_is_stale():
    fx = he.merge(None, [(0.5, 1.8)], [(8.5, 10.0)], [])
    d = he.timeline_data(INFO, TR, EDL, fx, None, None, True)
    assert d["keep"] == [[0.0, 0.5], [1.8, 5.0], [8.5, 10.0]]
    assert [w["kept"] for w in d["words"]] == [False, True, True]
