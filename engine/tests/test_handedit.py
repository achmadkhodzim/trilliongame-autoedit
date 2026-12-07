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


# --- caption edits from the timeline -------------------------------------------------------
import pytest  # noqa: E402

from autoeditaff.trim import all_words  # noqa: E402


def _cap_words(fx):
    from autoeditaff import notefix
    return all_words(notefix.caption_transcript(TR, fx))


def test_caption_edit_is_stored_and_shown():
    fx, changed = he.merge_captions(None, [{"s": 1.0, "e": 1.4, "text": " Octarine "}],
                                    _cap_words(None))
    assert changed is True
    [it] = he.hand_items(fx)
    assert {k: it[k] for k in ("kind", "src", "text", "new_text", "by")} == {
        "kind": "caption", "src": [1.0, 1.4], "text": "Ocarin", "new_text": "Octarine",
        "by": "timeline"}
    assert it["label"] == "Caption “Ocarin” → “Octarine” (take 0:01.0)"
    d = he.timeline_data(INFO, TR, EDL, fx, None, None, True)
    assert d["words"][0]["w"] == "Octarine" and d["edits"] == [it]


def test_caption_edit_again_replaces_and_back_to_original_removes():
    fx, _ = he.merge_captions(None, [{"s": 1.0, "e": 1.4, "text": "Octarine"}], _cap_words(None))
    fx, changed = he.merge_captions(fx, [{"s": 1.0, "e": 1.4, "text": "Octarina"}], _cap_words(fx))
    [it] = he.hand_items(fx)
    assert changed and it["text"] == "Ocarin" and it["new_text"] == "Octarina"
    fx, changed = he.merge_captions(fx, [{"s": 1.0, "e": 1.4, "text": "Ocarin"}], _cap_words(fx))
    assert changed and he.hand_items(fx) == []


def test_caption_edit_to_the_shown_text_is_no_change():
    fx, changed = he.merge_captions(None, [{"s": 2.0, "e": 2.4, "text": "bagus"}],
                                    _cap_words(None))
    assert changed is False and he.hand_items(fx) == []


@pytest.mark.parametrize("edit", [{"s": 2.0, "e": 2.4, "text": "   "},
                                  {"s": 2.0, "e": 2.4, "text": "x" * 41},
                                  {"s": 5.0, "e": 5.4, "text": "nowhere"}])
def test_bad_caption_edits_are_refused(edit):
    with pytest.raises(ValueError):
        he.merge_captions(None, [edit], _cap_words(None))


def test_cut_edits_and_reset_keep_caption_edits():
    fx, _ = he.merge_captions(None, [{"s": 1.0, "e": 1.4, "text": "Octarine"}], _cap_words(None))
    fx = he.merge(fx, [(2.0, 2.4)], [], W, hook_off=True)
    assert [i["kind"] for i in he.hand_items(fx)] == ["caption", "cut", "hook_off"]
    assert [i["kind"] for i in he.hand_items(he.reset(fx))] == ["caption"]
    assert he.cut_items(fx) and not he.cut_items(he.reset(fx))


# ---------- cut_parts: what the AI cut, for the job page ----------

_CP_WORDS = ["oke", "jadi", "aku", "jadi", "aku", "pakai", "eh", "ini", "ini", "bagus", "dah", "ya"]


def _cp_transcript():
    ws = [{"w": w, "s": i * 1.0, "e": i * 1.0 + 0.5, "p": 1.0} for i, w in enumerate(_CP_WORDS)]
    return {"segments": [{"start": 0, "end": 12, "text": "", "words": ws}]}


def _cp_edl(keep):
    segs, out = [], 0.0
    for s, e in keep:
        segs.append({"role": "main", "src": [s, e], "out": [out, out + e - s]})
        out += e - s
    return {"segments": segs}


# kept: "oke" | cut "jadi aku" (restart) | kept "jadi aku pakai" | cut "eh" (filler)
# | kept "ini" | cut "ini" (stutter) | kept "bagus" | cut "dah ya" (no source)
_CP_KEEP = [(0.0, 0.9), (3.0, 5.9), (7.0, 7.9), (9.0, 9.9)]


def test_cut_parts_lists_speech_runs_with_kind():
    retakes = {"restarts": [{"i0": 1, "i1": 2, "kind": "restart"}], "stutters": [{"i": 8}]}
    res = he.cut_parts(_cp_transcript(), _cp_edl(_CP_KEEP), None, retakes, None,
                       [(6.0, 6.5)], 12.0)
    parts = {p["text"]: p for p in res["parts"]}
    assert parts["jadi aku"]["kind"] == "restart" and parts["jadi aku"]["words"] == [1, 2]
    assert parts["jadi aku"]["s"] == 1.0 and parts["jadi aku"]["e"] == 2.5
    assert parts["ini"]["kind"] == "stutter"
    assert parts["dah ya"]["kind"] == "other"
    assert "eh" not in parts  # a filler alone is not listed
    assert [w["out"] for w in res["words"][:2]] == [0.0, None]
    assert res["keep"] == [[0.0, 0.9], [3.0, 5.9], [7.0, 7.9], [9.0, 9.9]]


def test_cut_parts_in_time_order():
    retakes = {"restarts": [{"i0": 1, "i1": 2}], "stutters": [{"i": 8}],
               "drops": [{"start": 10.0, "end": 11.5, "kind": "blooper", "reason": "x"}]}
    res = he.cut_parts(_cp_transcript(), _cp_edl(_CP_KEEP), None, retakes, None,
                       [(6.0, 6.5)], 12.0)
    assert [p["kind"] for p in res["parts"]] == ["restart", "stutter", "blooper"]


def test_cut_parts_one_part_per_decision():
    # "dah" and "ya" are next to each other but two different LLM drops: judged one by one
    retakes = {"drops": [{"start": 10.0, "end": 10.5, "kind": "retake", "reason": "diulang"},
                         {"start": 11.0, "end": 11.5, "kind": "blooper",
                          "reason": "rule: blooper words"}]}
    res = he.cut_parts(_cp_transcript(), _cp_edl(_CP_KEEP), None, retakes, None, [], 12.0)
    parts = {p["text"]: p for p in res["parts"]}
    assert parts["dah"]["kind"] == "retake" and parts["dah"]["by"] == "ai"
    assert parts["dah"]["reason"] == "diulang" and parts["dah"]["rule"] == ""
    assert parts["ya"]["by"] == "rule" and parts["ya"]["rule"] == "blooper_words"
    assert parts["ya"]["reason"] == ""


def test_cut_parts_rule_codes_and_who():
    retakes = {"restarts": [{"i0": 1, "i1": 2}],
               "drops": [{"start": 10.0, "end": 11.5, "kind": "retake",
                          "reason": "rule: same opening tried again in clause 4"}]}
    fx = he.merge(None, [(8.0, 8.6)], [], [])
    res = he.cut_parts(_cp_transcript(), _cp_edl(_CP_KEEP), fx, retakes, None, [], 12.0)
    parts = {p["text"]: p for p in res["parts"]}
    assert parts["dah ya"]["rule"] == "reopened" and parts["dah ya"]["by"] == "rule"
    assert parts["jadi aku"]["by"] == "rule" and parts["jadi aku"]["kind"] == "restart"
    assert parts["ini"]["by"] == "human"


def test_cut_parts_carries_verdicts():
    retakes = {"restarts": [{"i0": 1, "i1": 2}]}
    vd = {"items": [{"src": [1.0, 2.4], "origin": "cut", "verdict": "right"},
                    {"src": [1.0, 2.5], "origin": "unsure", "verdict": "wrong"}]}
    res = he.cut_parts(_cp_transcript(), _cp_edl(_CP_KEEP), None, retakes, None, [], 12.0,
                       verdicts=vd)
    parts = {p["text"]: p for p in res["parts"]}
    assert parts["jadi aku"]["verdict"] == "right" and parts["dah ya"]["verdict"] is None


def test_cut_parts_unsure_clauses():
    # the LLM wanted "bagus" (kept) and "dah ya" (already cut) gone; the rules held both back
    retakes = {"rejected": [{"id": 5, "kind": "retake", "text": "bagus", "start": 9.0,
                             "end": 9.5, "w0": 9, "w1": 9, "reason": "mirip"},
                            {"id": 6, "kind": "blooper", "text": "dah ya", "start": 10.0,
                             "end": 11.5, "w0": 10, "w1": 11}]}
    vd = {"items": [{"src": [9.0, 9.5], "origin": "unsure", "verdict": "wrong"}]}
    res = he.cut_parts(_cp_transcript(), _cp_edl(_CP_KEEP), None, retakes, None, [], 12.0,
                       verdicts=vd)
    assert [(u["text"], u["words"], u["reason"], u["verdict"]) for u in res["unsure"]] == [
        ("bagus", [9], "mirip", "wrong")]


def test_cut_parts_unsure_rebuilt_from_clauses():
    retakes = {"rejected": [{"id": 1, "kind": "retake", "text": "ini bagus"},
                            {"id": 2, "kind": "retake", "text": "changed"}]}
    cl = [{"id": 1, "start": 8.0, "end": 9.5, "text": "ini bagus"},
          {"id": 2, "start": 0.0, "end": 0.5, "text": "oke"}]
    res = he.cut_parts(_cp_transcript(), _cp_edl(_CP_KEEP), None, retakes, None, [], 12.0,
                       clauses=cl)
    assert [(u["text"], u["words"]) for u in res["unsure"]] == [("ini bagus", [9])]


def test_cut_parts_hand_and_review_sources():
    fx = he.merge(None, [(10.0, 11.6)], [], [])
    review = {"issues": [{"kind": "wrong_take", "src": [7.9, 8.6], "reason": "said twice"}]}
    res = he.cut_parts(_cp_transcript(), _cp_edl(_CP_KEEP), fx, None, review, [], 12.0)
    parts = {p["text"]: p for p in res["parts"]}
    assert parts["dah ya"]["kind"] == "hand"
    assert parts["ini"]["kind"] == "review" and parts["ini"]["reason"] == "said twice"
    assert parts["ini"]["sub"] == "wrong_take"
    assert parts["jadi aku"]["kind"] == "other"
