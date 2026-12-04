"""Cut review: mapping heard words through the EDL, edge checks, LLM guardrails (fakes)."""

import wave

import numpy as np

from autoeditaff.llm import LLMError
from autoeditaff.review import (
    edge_checks,
    evidence,
    intended_words,
    kept_ranges,
    map_heard,
    near_cuts,
    review_cut,
    vet_issues,
    write_preview,
)
from autoeditaff.trim import all_words


def _tr(words):
    return {"segments": [{"words": [{"w": w, "s": s, "e": e} for w, s, e in words]}]}


def _edl(ranges, hook=None):
    segs = []
    if hook:
        segs.append({"role": "hook", "src": list(hook)})
    return {"segments": segs + [{"role": "main", "src": list(r)} for r in ranges]}


# Modeled on IMG_6176 0:28-0:33: "...testernya ini kalau | yang spray|nya bener-bener halus"
SRC = _tr([("testernya", 1.0, 1.6), ("ini", 1.6, 1.8), ("kalau", 1.8, 2.1),
           ("yang", 5.0, 5.2), ("spraynya", 5.2, 5.85), ("bener-bener", 6.0, 6.5),
           ("halus", 6.5, 6.9)])
RANGES = [(0.9, 2.2), (5.0, 5.55), (5.8, 7.0)]          # preview: 0-1.3, 1.3-1.85, 1.85-3.05
HEARD = _tr([("testernya", 0.1, 0.7), ("ini", 0.7, 0.9), ("Kalau", 0.9, 1.2),
             ("yang", 1.3, 1.5), ("spray", 1.5, 1.82), ("-nya", 1.82, 1.95),
             ("bener-bener", 1.95, 2.45), ("halus", 2.45, 2.85)])


def _mapped():
    return map_heard(all_words(HEARD), RANGES)


def test_kept_ranges_merge_split_pieces_and_skip_the_hook():
    e = _edl([(1.0, 2.0), (2.0, 3.0), (4.0, 5.0)], hook=(4.2, 4.8))
    assert kept_ranges(e) == [(1.0, 3.0), (4.0, 5.0)]


def test_map_heard_words_back_to_source_time():
    m = _mapped()
    assert [x["w"] for x in m][4] == "spray-nya"               # whisper's '-nya' glued back
    ini = m[1]
    assert (ini["seg"], ini["src_s"], ini["src_e"]) == (0, 1.6, 1.8)
    halus = m[6]
    assert halus["seg"] == 2 and abs(halus["src_s"] - 6.4) < 1e-6
    assert m[4]["split"] == 1                                  # runs across cut 1
    assert all(x["split"] is None for i, x in enumerate(m) if i != 4)


def test_near_cuts_only_two_words_each_side():
    near = near_cuts(_mapped(), len(RANGES))
    assert sorted(near) == [1, 2, 3, 4, 5, 6]                  # not "testernya" (0)
    assert near[4] == [0, 1]


def test_edge_checks_flag_word_split_by_a_cut():
    iss = edge_checks(_mapped(), intended_words(SRC, RANGES), RANGES)
    assert [(i["kind"], i["word"], i["cut"]) for i in iss] == [("split", "spraynya", 1)]
    assert iss[0]["keep"] == [5.55, 5.8]                       # keep the pause in the word


def test_edge_checks_clipped_word_moves_edge_to_next_quiet_point():
    src = _tr([("lainnya,", 1.0, 1.5), ("bisa", 3.0, 3.4)])
    ranges = [(0.5, 1.45), (3.0, 4.0)]                         # preview: 0-0.95, 0.95-1.95
    heard = _tr([("lainny", 0.5, 0.95), ("bisa", 0.95, 1.35)])
    lv = [-60.0] * 80
    for k in range(20, 31):                                    # sound 1.0-1.55, quiet at 1.55
        lv[k] = -18.0
    m = map_heard(all_words(heard), ranges)
    iss = edge_checks(m, intended_words(src, ranges), ranges, lv, 0.05, -35.0)
    assert [(i["kind"], i["word"], i["side"]) for i in iss] == [("clipped", "lainnya,", "end")]
    assert iss[0]["keep"] == [1.45, 1.575]


def test_edge_checks_missing_word_at_start_edge():
    src = _tr([("halo", 0.2, 0.6), ("bisa", 3.0, 3.4), ("cium", 3.4, 3.8)])
    ranges = [(0.1, 0.7), (3.1, 4.0)]
    heard = _tr([("halo", 0.1, 0.5), ("cium", 0.95, 1.3)])     # "bisa" lost at the cut
    m = map_heard(all_words(heard), ranges)
    iss = edge_checks(m, intended_words(src, ranges), ranges)
    assert [(i["kind"], i["word"], i["side"]) for i in iss] == [("missing", "bisa", "start")]


def test_vet_issues_guardrails():
    m = _mapped()
    near = near_cuts(m, len(RANGES))
    issues = [
        {"kind": "dangling", "words": [2, 3, 4], "text": "kalau yang spray-nya", "reason": "x"},
        {"kind": "repeat", "words": [0], "text": "testernya", "reason": "far from cut"},
        {"kind": "nonsense", "words": [5], "text": "harga murah", "reason": "not heard"},
        {"kind": "dangling", "words": [99], "text": "x", "reason": "bad index"},
        {"kind": "dangling", "words": [], "text": "", "reason": "nothing"},
    ]
    ok, bad = vet_issues(issues, m, near, hook=None, max_remove=6.0)
    assert [i["words"] for i in ok] == [[2, 3, 4]]
    why = [b["rejected"] for b in bad]
    assert why[0] == "not within 2 words of a cut"
    assert why[1].startswith("text does not match")
    assert why[2] == "unknown word number" and why[3] == "names no words"


def test_vet_issues_never_in_hook_and_total_cap():
    m = _mapped()
    near = near_cuts(m, len(RANGES))
    iss = [{"kind": "dangling", "words": [2], "text": "kalau", "reason": "r"}]
    ok, bad = vet_issues(iss, m, near, hook=(1.5, 2.5), max_remove=6.0)
    assert not ok and bad[0]["rejected"] == "inside the hook"
    iss2 = [{"kind": "dangling", "words": [2], "text": "kalau", "reason": "r"},
            {"kind": "dangling", "words": [3], "text": "yang", "reason": "r"}]
    ok, bad = vet_issues(iss2, m, near, hook=None, max_remove=0.35)
    assert [i["text"] for i in ok] == ["kalau"]
    assert bad[0]["rejected"].startswith("over the")


def test_review_cut_with_fake_llm_drops_whole_source_words():
    def llm(system, user, schema):
        assert "[2]Kalau || [3]yang" in user                   # cut marked in the prompt
        return {"issues": [{"kind": "dangling", "words": [2, 3, 4],
                            "text": "Kalau yang spray-nya", "reason": "sisa kalimat"}]}

    r = review_cut(HEARD, _edl(RANGES), SRC, "HEURA", {"max_remove_sec": 6.0}, llm)
    assert r["drops"] == [[1.8, 2.1], [5.0, 5.85]]             # kalau | fragment + whole "spraynya"
    assert r["keeps"] == []                                    # split word goes anyway
    assert r["edges"][0]["fix"].startswith("none: the word is removed")


def test_review_cut_survives_llm_failure():
    def llm(system, user, schema):
        raise LLMError("down")

    r = review_cut(HEARD, _edl(RANGES), SRC, "HEURA", {}, llm)
    assert r["note"].startswith("LLM unavailable")
    assert r["drops"] == [[1.8, 2.1], [5.0, 5.85]] and r["keeps"] == []   # rule still applies


def test_write_preview_concatenates_ranges(tmp_path):
    src = tmp_path / "a.wav"
    x = (np.arange(16000 * 4) % 100).astype(np.int16)
    with wave.open(str(src), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(x.tobytes())
    dur = write_preview(src, [(0.5, 1.0), (2.0, 3.0)], tmp_path / "p.wav")
    assert dur == 1.5
    with wave.open(str(tmp_path / "p.wav"), "rb") as w:
        assert w.getnframes() == 24000


def test_evidence_marks_hanging_ends_and_fragments():
    ev = evidence(_mapped(), len(RANGES))
    assert ev == {2: "hanging", 3: "fragment", 4: "fragment"}   # "kalau" ends piece 0


def test_orphan_tail_after_a_removed_fragment_goes_with_it():
    # "... kalau || yang spray || nya bener-bener": whisper hears "nya" with no kept source
    # word behind it (the cut word's tail); removing the fragment takes it along.
    src = _tr([("kalau", 1.8, 2.1), ("yang", 5.0, 5.2), ("spray", 5.2, 5.5),
               ("bener-bener", 6.0, 6.5), ("halus", 6.5, 6.9)])
    heard = all_words(_tr([("kalau", 0.9, 1.2), ("yang", 1.3, 1.5), ("spray", 1.5, 1.82),
                           ("nya", 1.86, 2.05), ("bener-bener", 2.05, 2.45),
                           ("halus", 2.45, 2.85)]))
    m = map_heard(heard, RANGES)
    ev = evidence(m, len(RANGES), intended_words(src, RANGES))
    assert ev[3] == "orphan" and ev[1] == "fragment" and ev[0] == "hanging"
    iss = [{"kind": "dangling", "words": [0, 1, 2], "text": "kalau yang spray", "reason": "r"}]
    ok, _ = vet_issues(iss, m, near_cuts(m, len(RANGES)), None, 6.0, ev=ev)
    assert ok[0]["words"] == [0, 1, 2, 3]


def test_vet_issues_needs_evidence_for_each_word():
    # "...aja. || Terus setiap..." : a finished sentence, then a new one. Not dangling.
    heard = all_words(_tr([("segini", 0.0, 0.4), ("aja.", 0.4, 0.7), ("Terus", 0.8, 1.0),
                           ("setiap", 1.0, 1.3), ("ini", 1.3, 1.5), ("ini", 1.6, 1.8)]))
    ranges = [(10.0, 10.75), (20.0, 21.5)]
    m = map_heard(heard, ranges)
    near = near_cuts(m, 2)
    ev = evidence(m, 2)
    iss = [{"kind": "dangling", "words": [2], "text": "Terus", "reason": "x"},
           {"kind": "repeat", "words": [5], "text": "ini", "reason": "x"},
           {"kind": "repeat", "words": [3], "text": "setiap", "reason": "x"}]
    ok, bad = vet_issues(iss, m, near, None, 6.0, ev=ev)
    assert bad[0]["rejected"].startswith("no evidence")
    assert not ok and bad[1]["rejected"] == "not within 2 words of a cut"
    assert bad[2]["rejected"] == "a repeat must repeat a nearby heard word"


def test_rule_drops_connector_plus_fragment_without_the_llm():
    r = review_cut(HEARD, _edl(RANGES), SRC, "HEURA", {"max_remove_sec": 6.0}, None)
    assert [i["heard"] for i in r["llm_issues"]] == ["Kalau yang spray-nya"]
    assert r["drops"] == [[1.8, 2.1], [5.0, 5.85]]


def test_lone_connector_before_a_cut_is_not_evidence():
    # human reference for IMG_6167 keeps "lebih smooth dan | way back home" and
    # "kayak | cewek-cewek": a connector before a cut is fine when the next piece goes on
    src = _tr([("smooth", 1.0, 1.4), ("dan", 1.4, 1.6), ("way", 5.0, 5.2), ("back", 5.2, 5.4),
               ("home", 5.4, 5.6), ("ini", 5.6, 5.8)])
    ranges = [(0.9, 1.7), (4.9, 5.9)]
    heard = _tr([("smooth", 0.1, 0.5), ("dan", 0.5, 0.7), ("way", 0.9, 1.1),
                 ("back", 1.1, 1.3), ("home", 1.3, 1.5), ("ini", 1.5, 1.7)])
    m = map_heard(all_words(heard), ranges)
    ev = evidence(m, len(ranges), intended_words(src, ranges))
    iss = [{"kind": "dangling", "words": [1], "text": "dan", "reason": "terputus"}]
    ok, bad = vet_issues(iss, m, near_cuts(m, len(ranges)), None, 6.0, ev=ev)
    assert not ok and bad[0]["rejected"].startswith("no evidence")


def test_split_fix_never_reopens_a_dropped_word():
    # "sekali | jadi(dropped stutter) | jadi kesannya": heard "sekali" across the cut; keeping
    # the whole pause would bring the dropped "jadi" back
    src = _tr([("sekali", 1.0, 1.4), ("jadi", 1.4, 1.8), ("jadi", 1.8, 2.2),
               ("kesannya", 2.2, 2.8)])
    ranges = [(0.9, 1.4), (1.8, 2.9)]
    heard = _tr([("seka", 0.1, 0.45), ("-li", 0.45, 0.55), ("jadi", 0.6, 0.9),
                 ("kesannya", 0.9, 1.5)])
    m = map_heard(all_words(heard), ranges)
    iss = edge_checks(m, intended_words(src, ranges), ranges, src_words=all_words(src))
    assert all(i["keep"] is None for i in iss)
