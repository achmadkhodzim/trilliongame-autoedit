from autoeditaff import notefix


def _tr(words):
    """words: list of (text, start, end)."""
    return {"segments": [{"words": [{"w": w, "s": s, "e": e} for w, s, e in words]}]}


# Source: 0 halo 1 guys 2 eh 3 salah 4 ini 5 serum 6 bagus
TR = _tr([("halo", 0.0, 0.4), ("guys", 0.5, 0.9), ("eh", 1.0, 1.2), ("salah", 1.3, 1.7),
          ("ini", 2.0, 2.3), ("serum", 2.4, 2.9), ("bagus", 3.0, 3.5)])
# Kept: 0.0-0.95 (halo guys) and 1.95-3.6 (ini serum bagus); hook repeats "serum bagus".
EDL = {"segments": [
    {"role": "hook", "src": [2.35, 3.6], "out": [0.0, 1.25]},
    {"role": "main", "src": [0.0, 0.95], "out": [1.25, 2.2]},
    {"role": "main", "src": [1.95, 3.6], "out": [2.2, 3.85]},
]}


def test_timeline_marks_cut_words_and_output_times():
    tl = notefix.timeline(TR, EDL)
    assert [w["kept"] for w in tl] == [True, True, False, False, True, True, True]
    assert tl[0]["out"] == 1.25
    assert tl[4]["out"] == 2.25
    assert tl[2]["out"] is None


def test_video_text_shows_cut_parts_and_time_marks():
    txt = notefix.video_text(notefix.timeline(TR, EDL))
    assert "(CUT: [2]eh [3]salah)" in txt
    assert txt.startswith("<0:01> [0]halo")
    assert "<0:02> [4]ini" in txt


def test_hook_info():
    h = notefix.hook_info(EDL, TR)
    assert h and h["text"] == "serum bagus"


def test_vet_builds_fixes_and_rejects_what_does_not_fit():
    tl = notefix.timeline(TR, EDL)
    hook = notefix.hook_info(EDL, TR)
    raw = [
        {"kind": "cut", "from": 0, "to": 1, "reason": "intro"},
        {"kind": "cut", "from": 2, "to": 3, "reason": "already gone"},
        {"kind": "restore", "from": 2, "to": 3, "reason": "bring back"},
        {"kind": "restore", "from": 5, "to": 5, "reason": "in video"},
        {"kind": "caption", "from": 5, "to": 5, "new_text": "serumnya", "reason": "typo"},
        {"kind": "caption", "from": 5, "to": 5, "new_text": "Serum", "reason": "same"},
        {"kind": "hook_off", "from": 0, "to": 0, "reason": "no hook"},
        {"kind": "cut", "from": 9, "to": 12, "reason": "bad numbers"},
        {"kind": "cut", "from": 0, "to": 1, "reason": "duplicate"},
    ]
    fixes, rejected = notefix.vet(raw, tl, hook)
    kinds = [f["kind"] for f in fixes]
    assert kinds == ["cut", "restore", "caption", "hook_off"]
    cut, restore, caption, hook_off = fixes
    assert cut["src"] == [0.0, 0.9] and cut["text"] == "halo guys"
    assert cut["label"] == "Cut “halo guys” (0:01–0:02)"
    assert restore["src"] == [1.0, 1.7] and "after 0:01" in restore["label"]
    assert caption["new_text"] == "serumnya" and caption["src"] == [2.4, 2.9]
    assert hook_off["src"] is None
    assert len(rejected) == 3


def test_vet_hook_off_without_hook_is_rejected():
    edl = {"segments": [s for s in EDL["segments"] if s["role"] != "hook"]}
    tl = notefix.timeline(TR, edl)
    fixes, rejected = notefix.vet([{"kind": "hook_off", "from": 0, "to": 0}], tl, None)
    assert not fixes and rejected[0]["why"] == "the video has no hook"


def test_vet_caption_maps_word_by_word():
    tl = notefix.timeline(TR, EDL)
    fixes, _ = notefix.vet([{"kind": "caption", "from": 4, "to": 5,
                             "new_text": "ini serumnya"}], tl, None)
    assert [(f["text"], f["new_text"]) for f in fixes] == [("serum", "serumnya")]
    fixes, rej = notefix.vet([{"kind": "caption", "from": 4, "to": 6,
                               "new_text": "serumnya"}], tl, None)
    assert not fixes and rej


def test_propose_uses_llm_answer():
    seen = {}

    def llm_fn(system, user, schema):
        seen["user"] = user
        return {"fixes": [{"kind": "cut", "from": 0, "to": 0, "reason": "x"}],
                "not_possible": ["zoom kurang", " "]}

    prop = notefix.propose("  potong halo  ", TR, EDL, llm_fn)
    assert prop["note"] == "potong halo"
    assert [f["text"] for f in prop["fixes"]] == ["halo"]
    assert prop["not_possible"] == ["zoom kurang"]
    assert "HOOK" in seen["user"] and "potong halo" in seen["user"]


def test_stored_fixes_feed_the_run():
    fx = {"items": [
        {"id": "a", "kind": "cut", "src": [0.0, 0.9]},
        {"id": "b", "kind": "restore", "src": [1.0, 1.7]},
        {"id": "c", "kind": "caption", "src": [2.4, 2.9], "new_text": "serumnya"},
    ]}
    assert notefix.cuts(fx) == [(0.0, 0.9)]
    assert notefix.restores(fx) == [(1.0, 1.7)]
    assert not notefix.hook_off(fx)
    assert notefix.hook_off({"items": [{"id": "h", "kind": "hook_off", "src": None}]})
    t = notefix.caption_transcript(TR, fx)
    assert t["segments"][0]["words"][5]["w"] == "serumnya"
    assert TR["segments"][0]["words"][5]["w"] == "serum"  # original untouched
    assert notefix.caption_transcript(TR, None) is TR
    assert notefix.outside([(0.9, 1.1), (2.0, 2.2)], [(1.0, 1.7)]) == [(2.0, 2.2)]



def test_quotes_and_snap_to_the_quoted_words():
    note = "yang 'halo guys' buang, terus “ini serum” juga. Kata 'x' aja"
    assert notefix.quotes(note) == ["halo guys", "ini serum"]
    tl = notefix.timeline(TR, EDL)
    assert notefix.snap(1, 1, tl, ["halo guys"]) == (0, 1)
    assert notefix.snap(1, 1, tl, ["sesuatu lain sama sekali"]) is None
    fixes, _ = notefix.vet([{"kind": "cut", "from": 1, "to": 1, "reason": ""}], tl, None,
                           ["halo guys"])
    assert fixes[0]["text"] == "halo guys"


def test_caption_fix_spreads_to_every_place_the_word_is_shown():
    tr = _tr([("Melisil", 0.0, 0.5), ("bagus", 0.6, 0.9), ("Melisil", 1.0, 1.5),
              ("ini", 1.6, 1.8)])
    edl = {"segments": [{"role": "main", "src": [0.0, 2.0], "out": [0.0, 2.0]}]}
    tl = notefix.timeline(tr, edl)
    fixes, _ = notefix.vet([{"kind": "caption", "from": 2, "to": 2, "new_text": "Melasyl"}],
                           tl, None)
    assert [f["src"] for f in fixes] == [[0.0, 0.5], [1.0, 1.5]]
    fixes, _ = notefix.vet([{"kind": "caption", "from": 3, "to": 3, "new_text": "inih"}],
                           tl, None)
    assert len(fixes) == 1  # short words are not spread


def test_snap_never_moves_a_fix_onto_a_quote_it_does_not_touch():
    tl = notefix.timeline(TR, EDL)
    # the quote describes words elsewhere: the LLM's own span stays
    assert notefix.snap(5, 6, tl, ["halo guys"]) is None
    # overlapping: widened to the whole quote
    assert notefix.snap(4, 4, tl, ["ini serum bagus"]) == (4, 6)


# The end of IMG_6264: "... manggang dari sekarang Sekarang." (output time = source time)
END_TR = _tr([("promo", 50.3, 50.6), ("manggang", 50.6, 50.9), ("dari", 50.93, 51.07),
              ("sekarang", 51.07, 51.4), ("Sekarang.", 51.4, 52.4)])
END_EDL = {"segments": [{"role": "main", "src": [50.0, 52.5], "out": [50.0, 52.5]}]}


def test_times_in_the_note():
    assert notefix.times("stop on 0:51 delete all after") == [51.0]
    assert notefix.times("cut 1:02.5 to 1:05, not 10:00am") == [62.5, 65.0, 600.0]
    assert notefix.times("no times here, 3 words") == []


def test_a_time_in_the_note_sets_the_cut_edge():
    tl = notefix.timeline(END_TR, END_EDL)
    # the LLM started the cut one word early ("dari" starts at 0:50.9)
    fixes, _ = notefix.vet([{"kind": "cut", "from": 2, "to": 4, "reason": "after 0:51"}], tl,
                           None, None, [51.0])
    assert fixes[0]["text"] == "sekarang Sekarang."
    # ...or one word late: widened back to 0:51
    fixes, _ = notefix.vet([{"kind": "cut", "from": 4, "to": 4, "reason": ""}], tl, None, None,
                           [51.0])
    assert fixes[0]["text"] == "sekarang Sekarang."
    # a time far from the cut does not move it
    fixes, _ = notefix.vet([{"kind": "cut", "from": 0, "to": 0, "reason": ""}], tl, None, None,
                           [52.4])
    assert fixes[0]["text"] == "promo"


def test_a_time_range_sets_both_edges():
    tl = notefix.timeline(END_TR, END_EDL)
    # "cut 0:50.6 - 0:51": manggang + dari (dari starts before 0:51)
    fixes, _ = notefix.vet([{"kind": "cut", "from": 0, "to": 3, "reason": ""}], tl, None, None,
                           [50.6, 51.0])
    assert fixes[0]["text"] == "manggang dari"
