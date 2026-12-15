from autoeditaff.retakes import cut_intervals, restarts
from autoeditaff.trim import all_words


def _tr(words):
    return {"segments": [{"words": words}]}


def _w(spec):
    """Words as plan_retakes sees them (all_words clips stretched whisper words)."""
    return all_words(_tr([{"w": w, "s": s, "e": e, "p": p} for w, s, e, p in spec]))


BLOOPER = [("lainnya,", 30.9, 31.4, 0.9), ("kalian", 31.47, 31.61, 0.9),
           ("bisa", 31.61, 31.83, 0.9), ("sniff", 31.83, 32.15, 0.8), ("aja", 32.15, 32.55, 0.9),
           ("dari", 32.55, 32.91, 0.9), ("part", 32.91, 33.13, 0.5),
           ("kalian", 33.13, 33.47, 0.06), ("bisa", 33.47, 35.39, 0.7),
           ("cium", 35.39, 35.73, 0.9), ("aja", 35.73, 35.93, 0.9), ("dari", 35.93, 36.29, 0.9),
           ("testernya.", 36.29, 36.97, 0.9)]


def test_restart_with_mumbled_prefix_drops_the_prefix_too():
    words = _w(BLOOPER)
    r = restarts(words)
    assert len(r) == 1
    assert (r[0]["i0"], r[0]["i1"]) == (1, 8)                    # through the mumbled "bisa"
    cuts = cut_intervals({"stutters": [], "drops": [], "restarts": r}, _tr(words))
    assert min(s for s, _ in cuts) >= 31.39
    assert max(e for _, e in cuts) == 35.39                     # up to the good take


def test_restart_with_paused_prefix_drops_the_prefix_too():
    spec = [(w, s, e, 0.9) for w, s, e, _ in BLOOPER]
    r = restarts(_w(spec))
    assert (r[0]["i0"], r[0]["i1"]) == (1, 8)                    # 1.3 s pause after "bisa"


def test_clean_restart_keeps_repeated_prefix():
    spec = [("kalian", 1.0, 1.2, 0.9), ("bisa", 1.2, 1.4, 0.9), ("sniff", 1.4, 1.7, 0.9),
            ("kalian", 2.1, 2.3, 0.9), ("bisa", 2.3, 2.5, 0.9), ("cium", 2.5, 2.8, 0.9),
            ("aja.", 2.8, 3.1, 0.9)]
    r = restarts(_w(spec))
    assert (r[0]["i0"], r[0]["i1"]) == (0, 2)


def _spec(text, t0, step=0.3, gap_after=None):
    out, t = [], t0
    for x in text.split():
        out.append((x, round(t, 2), round(t + step - 0.02, 2), 0.9))
        t += step
    return out


# IMG_6167: four attempts at the same line; only the last one is complete.
TAKES = (_spec("why back home ini tipikal wangi segar", 64.7)
         + _spec("banget dia tuh white flora flora white white floral dan", 68.1)
         + _spec("way back home ini tipikal wangi white floral tapi dan", 74.7)
         + _spec("way back home ini tipikal wangi floral white", 80.5)
         + _spec("floral yang creamy creamy dan", 83.5)
         + _spec("way back home ini tipikal wangi white floral yang", 89.7)
         + _spec("tetap ada rasa creamy nya karena ini sudah ada tuberose nya.", 92.7))
NO_LLM = {"use_llm": False, "mode": "rules"}


def test_repeated_opening_drops_every_earlier_attempt():
    from autoeditaff.retakes import plan_retakes

    plan = plan_retakes(_tr(_w(TAKES)), "HEURA", {}, NO_LLM)
    dropped = [(d["start"], d["kind"]) for d in plan["drops"]]
    assert min(s for s, _ in dropped) == 64.7
    assert all(s < 89.7 for s, _ in dropped)          # the last attempt stays
    assert {k for _, k in dropped} == {"retake"}
    cuts = cut_intervals(plan, _tr(_w(TAKES)))
    assert max(e for _, e in cuts) < 89.7          # the pause before it goes to the silence trim


def test_same_opening_far_apart_is_not_a_retake():
    from autoeditaff.retakes import plan_retakes

    spec = (_spec("way back home ini tipikal wangi white floral yang creamy.", 10.0)
            + _spec("terus packagingnya juga cakep banget warnanya pink lucu.", 14.0)
            + _spec("way back home ini tipikal wangi yang cocok buat siang.", 40.0))
    plan = plan_retakes(_tr(_w(spec)), "HEURA", {}, NO_LLM)
    assert plan["drops"] == []


def test_clause_split_by_length_is_not_a_dangling_false_start():
    from autoeditaff.retakes import plan_retakes

    # 14 words fill a clause, "begini" lands alone before a long pause: it ends the sentence
    line = "ini dia way back home lihat di packaging ya ampun gemes banget warna pinki-pinki"
    spec = (_spec(line, 40.2) + [("begini", 44.4, 45.0, 0.98)]
            + _spec("spraynya lihat deh.", 51.9))
    plan = plan_retakes(_tr(_w(spec)), "HEURA", {}, NO_LLM)
    assert plan["drops"] == []
    # a standalone dangling connector after a finished sentence is still dropped
    spec = _spec("mau beli yang lain.", 30.0) + [("dan", 31.3, 31.6, 0.9)] + _spec("ini dia.", 37.4)
    plan = plan_retakes(_tr(_w(spec)), "HEURA", {}, NO_LLM)
    assert [d["text"] for d in plan["drops"]] == ["dan"]


def test_finished_sentence_is_not_a_retake_of_a_shorter_scrap():
    from autoeditaff.retakes import clauses, retake_hints

    spec = _spec("besok-besok mau beli yang lain.", 27.8) + _spec("lain dan", 30.6)
    assert retake_hints(clauses(_w(spec))) == []


def test_repeat_keeps_the_earlier_copy_when_the_later_one_is_cut():
    # IMG_6167 0:26 "mau beli yang lain. lain dan | ini dia": the clause "lain dan" is cut,
    # so the stutter rule must not also cut the first "lain." (the cut said "yang | dan")
    words = _w(_spec("mau beli yang lain.", 29.0) + _spec("lain dan", 30.3)
               + _spec("ini dia.", 37.4))
    plan = {"stutters": [{"i": 3, "kind": "repeat", "text": "lain."}],
            "drops": [{"start": 30.3, "end": 30.88}], "restarts": []}
    cuts = cut_intervals(plan, _tr(words))
    assert all(s >= 30.18 for s, _ in cuts)        # "lain." (29.9-30.18) stays


def test_phrase_said_again_is_not_a_restart():
    # IMG_6167 CTA: "mending beli dari sekarang mumpung lagi ada harga promo aku amankan dari
    # sekarang" - human editor kept all of it
    words = _w(_spec("mending beli dari sekarang mumpung lagi ada harga promo aku amankan "
                     "dari sekarang", 132.9))
    assert restarts(words) == []


def test_repeat_across_a_pause_is_a_stutter():
    from autoeditaff.retakes import stutters

    words = _w([("sekali", 104.48, 104.88, 0.9), ("jadi", 104.98, 105.16, 0.9),
                ("jadi", 107.26, 107.4, 0.9), ("kesannya", 107.46, 107.76, 0.9)])
    assert [s["i"] for s in stutters(words)] == [1]
    words = _w([("lain.", 30.4, 30.6, 0.9), ("lain", 32.0, 32.3, 0.9)])
    assert stutters(words) == []                      # a finished sentence, then a new one


def test_split_reduplication_with_nya_is_not_a_stutter():
    from autoeditaff.retakes import stutters

    words = _w([("rasa", 93.0, 93.3, 0.9), ("creamy", 93.37, 93.73, 0.9),
                ("creamy", 93.73, 94.07, 0.9), ("nya", 94.07, 94.33, 0.9)])
    assert stutters(words) == []


def test_retry_that_hesitates_inside_the_opening_keeps_the_fluent_opening():
    # IMG_6327 0:16: "Cara minumnya juga gampang, kalian cukup siapkan ini dan air, diutamakan
    # air." then the retry "cara" ... 0.75 s pulling the glass closer ... "minumnya juga
    # gampang tinggal kalian siapkan ini dan juga air". Keep the first take's fluent opening
    # and go on with the retry after it: "Cara minumnya juga gampang, | tinggal kalian ..."
    from autoeditaff.retakes import plan_retakes

    spec = (_spec("Cara minumnya juga gampang,", 53.1)
            + _spec("kalian cukup siapkan ini dan air,", 54.6)
            + _spec("diutamakan air.", 57.0) + [("cara", 57.86, 58.47, 0.9)]
            + _spec("minumnya juga gampang tinggal kalian siapkan ini dan juga air", 59.22))
    words = _w(spec)
    plan = plan_retakes(_tr(words), "X", {}, NO_LLM)
    cuts = cut_intervals(plan, _tr(words))
    kept = " ".join(w["w"] for w in words
                    if not any(s <= (w["s"] + w["e"]) / 2 <= e for s, e in cuts))
    assert kept == ("Cara minumnya juga gampang, tinggal kalian siapkan ini dan juga air")


def test_a_fluent_retry_still_replaces_the_whole_failed_take():
    from autoeditaff.retakes import plan_retakes

    spec = (_spec("Cara minumnya juga gampang,", 53.1)
            + _spec("kalian cukup siapkan ini dan air,", 54.6)
            + _spec("diutamakan air.", 57.0)
            + _spec("cara minumnya juga gampang tinggal kalian siapkan ini dan juga air", 59.0))
    words = _w(spec)
    plan = plan_retakes(_tr(words), "X", {}, NO_LLM)
    cuts = cut_intervals(plan, _tr(words))
    kept = " ".join(w["w"] for w in words
                    if not any(s <= (w["s"] + w["e"]) / 2 <= e for s, e in cuts))
    assert kept == "cara minumnya juga gampang tinggal kalian siapkan ini dan juga air"


def _kept(spec):
    from autoeditaff.retakes import plan_retakes

    words = _w(spec)
    cuts = cut_intervals(plan_retakes(_tr(words), "X", {}, NO_LLM), _tr(words))
    return " ".join(w["w"] for w in words
                    if not any(s <= (w["s"] + w["e"]) / 2 <= e for s, e in cuts))


def test_talk_after_the_closing_is_cut():
    # IMG_6339: "... lagi ada harga promo amankan dari sekarang", 7 s later the speaker
    # practises the product name: "bangket bangket ini katanya bangket blooming banquet"
    spec = (_spec("lagi ada harga promo amankan dari sekarang", 60.0)
            + _spec("bangket bangket ini katanya bangket blooming banquet", 70.0))
    assert _kept(spec) == "lagi ada harga promo amankan dari sekarang"


def test_a_late_call_to_action_after_the_closing_stays():
    spec = (_spec("lagi ada harga promo amankan dari sekarang", 60.0)
            + _spec("linknya ada di keranjang kuning ya", 66.0))
    assert _kept(spec).endswith("keranjang kuning ya")


def test_a_long_pause_mid_video_is_not_an_ending():
    spec = (_spec("ini wanginya enak banget", 10.0)
            + _spec("terus tahan lama juga", 20.0))
    assert _kept(spec) == "ini wanginya enak banget terus tahan lama juga"


def test_plan_rules_uses_a_saved_llm_answer_without_asking(monkeypatch):
    from autoeditaff import retakes

    monkeypatch.setattr(retakes, "_chat", lambda *a, **k: (_ for _ in ()).throw(AssertionError))
    words = _w(_spec("eh salah ulang ya.", 1.0) + _spec("ini serum yang bagus banget.", 3.0))
    plan = retakes.plan_rules(_tr(words), "X", {}, {"use_llm": True},
                              llm_answer=[{"id": 0, "kind": "blooper", "reason": "r"}])
    assert [d["text"] for d in plan["drops"]] == ["eh salah ulang ya."]
    assert plan["llm"] == "replay"


def test_list_items_said_while_showing_are_not_false_starts():
    # IMG_6395: "01," ... pause showing the shade ... next line, never said again
    spec = (_spec("ini shade nomor", 30.0) + [("01,", 39.8, 40.7, 0.9)]
            + _spec("warnanya natural banget.", 44.0) + [("02,", 50.0, 51.0, 0.9)]
            + _spec("ini lebih terang.", 54.0))
    assert "01," in _kept(spec) and "02," in _kept(spec)


def test_unretried_words_before_a_pause_stay():
    spec = _spec("ini warnanya", 10.0) + _spec("yang bold", 12.0) + _spec("cocok buat pesta.", 15.5)
    assert "yang bold" in _kept(spec)


def test_retried_dangling_words_are_still_dropped():
    spec = (_spec("teksturnya tuh.", 10.0) + _spec("ringan banget", 11.5)
            + _spec("teksturnya ringan banget.", 14.5))
    assert _kept(spec).count("ringan") == 1


def test_dangling_check_near_the_end_of_the_take():
    # the last clause before the end has only one clause after it
    spec = _spec("terima kasih.", 10.0) + _spec("sampai jumpa", 11.5) + _spec("ya.", 14.5)
    assert "sampai jumpa" in _kept(spec)


def test_definition_that_reuses_the_name_is_not_a_restart():
    # IMG_6348: "serum spray dari WARDAH ini adalah serum spray yang amat banget dipake ..."
    spec = [("serum", 1.5, 1.8, .85), ("spray", 1.8, 2.1, .99), ("dari", 2.1, 2.3, .95),
            ("WARDAH", 2.3, 2.7, .25), ("ini", 2.7, 3.0, .96), ("adalah", 3.0, 3.3, .91),
            ("serum", 3.3, 3.6, .95), ("spray", 3.6, 3.9, .93), ("yang", 3.9, 4.2, .98),
            ("amat", 4.2, 4.5, .99), ("banget", 4.5, 4.9, .95)]
    assert restarts(_w(spec)) == []


def test_comparison_that_names_the_thing_twice_is_not_a_restart():
    # IMG_6305: "bahan pencerah alami yang jauh lebih powerful dibandingkan dengan
    # bahan pencerah alami lainnya."
    words = _w(_spec("bahan pencerah alami yang jauh lebih powerful dibandingkan dengan "
                     "bahan pencerah alami lainnya.", 28.3, step=0.4))
    assert restarts(words) == []


def test_unsure_ingredient_name_does_not_extend_a_restart_into_the_good_take():
    # IMG_6336: "Silk protein dan juga | Silk(p .27) protein dan juga amino acid"
    spec = [("Silk", 31.0, 31.4, .9), ("protein", 31.4, 31.9, .9), ("dan", 32.0, 32.2, .9),
            ("juga", 32.2, 32.5, .9), ("Silk", 35.1, 35.3, .27), ("protein", 35.3, 35.75, .99),
            ("dan", 35.8, 36.0, .89), ("juga", 36.0, 36.2, 1.0), ("amino", 36.2, 36.7, .48),
            ("acid", 36.7, 37.0, .98)]
    r = restarts(_w(spec))
    assert len(r) == 1
    assert (r[0]["i0"], r[0]["i1"]) == (0, 3)           # the second "Silk protein" stays


def test_shared_opening_running_to_the_last_word():
    words = _w(_spec("kalian bisa cium kalian bisa", 1.0))
    restarts(words)                                     # no IndexError


def test_long_exact_repeat_is_a_restart():
    words = _w(_spec("kalian bisa sniff aja dari kalian bisa sniff aja dari testernya.", 1.0))
    r = restarts(words)
    assert len(r) == 1 and (r[0]["i0"], r[0]["i1"]) == (0, 4)


def test_long_repeat_with_a_different_ending_is_a_restart():
    words = _w(_spec("kalian bisa sniff aja dari kalian bisa sniff aja banget.", 1.0))
    r = restarts(words)
    assert len(r) == 1 and (r[0]["i0"], r[0]["i1"]) == (0, 4)


def test_emphasis_repeat_with_few_content_words_is_not_a_restart():
    # IMG_6332 1:09: said twice for emphasis, the editor kept both
    spec = [("jadi", 69.52, 69.66, .85), ("memang", 69.7, 69.9, .98), ("ini", 69.92, 70.0, 1.0),
            ("patut", 70.04, 70.26, 1.0), ("banget", 70.28, 70.5, 1.0),
            ("dibilang,", 70.54, 71.04, .95), ("jadi", 71.6, 71.76, 1.0),
            ("ini", 71.82, 71.92, 1.0), ("memang", 71.96, 72.16, 1.0),
            ("patut", 72.18, 72.38, 1.0), ("banget", 72.4, 72.7, 1.0),
            ("dibilang", 72.74, 73.18, 1.0), ("HB", 73.22, 73.44, 1.0),
            ("bangsawan", 73.56, 74.28, 1.0)]
    assert restarts(_w(spec)) == []


def test_salah_inside_a_sentence_is_not_a_blooper():
    # IMG_6351: "tapi jangan salah pilih ya,"
    spec = (_spec("ini ada dua varian.", 15.0) + _spec("tapi jangan salah pilih ya,", 18.0)
            + _spec("yang oily pilih yang hijau.", 20.0))
    assert "salah pilih" in _kept(spec)


def test_salah_on_its_own_is_still_a_blooper():
    spec = (_spec("ini serumnya bikin glowing.", 1.0) + _spec("eh salah.", 3.0)
            + _spec("ini serumnya bikin cerah.", 4.0))
    assert "salah" not in _kept(spec)
    spec = (_spec("ini serumnya bikin glowing.", 1.0) + _spec("aduh lupa.", 3.0)
            + _spec("ini serumnya bikin cerah.", 4.0))
    assert "lupa" not in _kept(spec)


def test_maaf_on_its_own_is_a_blooper():
    spec = (_spec("ini serumnya bikin glowing.", 1.0) + _spec("eh maaf.", 3.0)
            + _spec("ini serumnya bikin cerah.", 4.0))
    assert "maaf" not in _kept(spec)
    spec = (_spec("ini serumnya bikin glowing.", 1.0) + _spec("maaf ya kalau agak berantakan.", 3.0)
            + _spec("ini serumnya bikin cerah.", 5.0))
    assert "maaf ya kalau agak berantakan." in _kept(spec)


def test_soft_blooper_counts_up_to_three_words():
    from autoeditaff.retakes import _is_blooper

    assert _is_blooper("lupa tadi ya")                 # 3 words: still a blooper
    assert not _is_blooper("jangan lupa beli ya")      # 4 words: an ordinary sentence


def test_finished_line_with_a_new_continuation_is_not_a_retake():
    # IMG_6315 0:00: the intro sentence ends, then the next one opens the same way but goes on
    # about another product; the editor kept both
    spec = (_spec("Ini aku lagi mau pakai L 'Oreal Paris Infallible Laque Resistance,", 0.84)
            + _spec("jadi ini tuh lip vinyl lah ya sebutannya,", 4.58)
            + _spec("jadi kalau misalnya kalian pakai sudah bisa menghasilkan bibir yang glossy,",
                    7.66)
            + _spec("cantik tapi tahan lama.", 11.36)
            + _spec("Nih aku lagi mau pakai Dishes nomor 601,", 12.68)
            + _spec("ini bibir aku,", 15.58))
    assert _kept(spec).startswith("Ini aku lagi mau pakai L 'Oreal")


def test_restart_keeps_the_retry_whole_when_its_opening_starts_on_a_filler():
    # IMG_6341 1:18: "cocok juga nih kalau misalnya kalian mau pakai ini sebegitu |
    # juga nih kalau ...": the shared opening starts at "juga", so that word of the good
    # take stays and the first try's "juga" goes
    spec = [("cocok", 74.5, 74.7, .84), ("juga", 74.76, 74.92, .99), ("nih", 74.98, 75.08, .97),
            ("kalau", 75.08, 75.22, .83), ("misalnya", 75.24, 75.48, .89),
            ("kalian", 75.52, 75.7, .7), ("mau", 75.7, 75.78, .98), ("pakai", 75.8, 76.0, .95),
            ("ini", 76.08, 76.32, .98), ("sebegitu", 76.58, 77.55, .28),
            ("juga", 78.82, 78.98, .89), ("nih", 79.04, 79.12, .99), ("kalau", 79.12, 79.26, .9),
            ("misalnya", 79.28, 79.52, .98), ("kalian", 79.58, 79.78, .76),
            ("mau", 79.78, 79.88, .97), ("pakai", 79.9, 80.1, .99), ("ini", 80.2, 80.38, .99),
            ("sebagai", 80.54, 81.12, 1.0), ("skin", 81.18, 81.42, .74)]
    r = restarts(_w(spec))
    assert len(r) == 1 and (r[0]["i0"], r[0]["i1"]) == (1, 9)


def test_phrase_said_again_sharing_only_a_filler_is_not_a_restart():
    # IMG_6265 0:33: "kayak gini" said while showing, then again; what follows shares only
    # the filler "tuh". The editor kept both.
    spec = [("tadi", 33.16, 33.32, .2), ("dia", 33.36, 33.44, .55), ("kayak", 33.48, 33.64, .99),
            ("gini", 33.66, 33.9, .99), ("packagingnya", 33.94, 34.52, .64),
            ("wanginya", 34.66, 35.02, .93), ("tuh", 35.08, 35.16, .6), ("enak", 35.2, 35.38, .99),
            ("banget", 35.46, 35.78, 1.0), ("sprayernya", 35.8, 36.24, .76),
            ("juga", 36.3, 36.48, .98), ("halus", 36.56, 36.94, .99), ("kayak", 37.0, 37.18, .97),
            ("gini", 37.22, 37.5, 1.0), ("tuh", 38.24, 38.38, .94), ("enak", 38.5, 38.68, .96),
            ("banget", 38.74, 39.04, 1.0), ("deh", 39.04, 39.14, .93)]
    assert restarts(_w(spec)) == []


def test_unsure_first_word_after_a_pause_is_not_a_mumbled_retry():
    # IMG_6309 0:03: "Ini adalah cushion yang | 1.4 s | ini(p .05) adalah cushion yang ...":
    # whisper is unsure of the first word after the silence; the retry stays whole
    spec = [("Ini", 0.82, 0.96, .61), ("adalah", 1.0, 1.24, .99), ("cushion", 1.28, 1.54, .9),
            ("yang", 1.58, 1.68, .98), ("ini", 3.04, 3.14, .05), ("adalah", 3.18, 3.44, .99),
            ("cushion", 3.46, 3.68, .98), ("yang", 3.72, 3.82, .94),
            ("akhir-akhir", 3.84, 4.28, .99), ("ini", 4.3, 4.4, .99), ("suka", 4.46, 4.68, .99)]
    r = restarts(_w(spec))
    assert len(r) == 1 and (r[0]["i0"], r[0]["i1"]) == (0, 3) and "until" not in r[0]


def test_mumbled_retry_opening_after_a_pause_goes_with_the_blooper():
    # img-6176 0:35 (real timings, the reference CapCut edit cut through "kalian bisa"):
    # "kalian bisa sniff aja dari part | 1.84 s | kalian(p .06) bisa cium aja dari testernya".
    # Unlike IMG_6309 the first try is not said again whole, so the mumble is a real one.
    spec = [("lainnya,", 31.18, 31.5, 1.0), ("kalian", 31.54, 31.74, .68),
            ("bisa", 31.76, 31.92, 1.0), ("sniff", 32.04, 32.36, .83), ("aja", 32.52, 32.72, 1.0),
            ("dari", 32.8, 32.98, 1.0), ("part", 33.06, 33.26, .79),
            ("kalian", 35.1, 35.36, .06), ("bisa", 35.4, 35.54, 1.0), ("cium", 35.6, 35.8, .99),
            ("aja", 35.9, 36.08, 1.0), ("dari", 36.22, 36.54, 1.0),
            ("testernya", 36.6, 37.0, .96), ("ini", 37.08, 37.3, 1.0)]
    r = restarts(_w(spec))
    assert len(r) == 1 and (r[0]["i0"], r[0]["i1"]) == (1, 8) and r[0]["until"] == 35.6


def test_list_items_with_the_same_opening_are_not_a_restart():
    # IMG_6311 0:20: "mau kulitnya kuning langsat, mau kulitnya sawo matang, cerah sekalipun."
    # (as transcribed): a list, the editor kept every item
    spec = [("Ini", 20.32, 20.44, .99), ("kalian", 20.5, 20.78, .98), ("mau", 20.82, 20.96, 1.0),
            ("kulitnya", 21.0, 21.38, 1.0), ("cooling", 21.54, 21.84, .55),
            ("rangsat,", 21.88, 22.32, .87), ("mau", 22.74, 22.96, 1.0),
            ("kulitnya", 23.02, 23.5, 1.0), ("yang", 23.58, 23.74, 1.0),
            ("selamat,", 23.8, 24.4, .93), ("cerah", 24.68, 24.98, .82),
            ("sekalipun.", 25.04, 25.68, 1.0)]
    assert restarts(_w(spec)) == []


def test_new_sentence_after_a_long_pause_is_not_a_restart():
    # IMG_6308 0:55: "Sudah bisa mengeksfoliasi bibir secara gentle | 2.4 s | Bahkan sudah bisa
    # memaintain bibir yang kering": the line was done, the next one adds to it
    spec = [("Sudah", 55.64, 55.88, .98), ("bisa", 55.9, 56.08, 1.0),
            ("mengeksfoliasi", 56.12, 56.86, .92), ("bibir", 56.94, 57.18, .85),
            ("secara", 57.24, 57.58, .91), ("gentle", 57.68, 58.3, .97),
            ("Bahkan", 60.7, 61.26, 1.0), ("sudah", 61.34, 61.56, .96), ("bisa", 61.6, 61.88, 1.0),
            ("memaintain", 61.98, 62.64, .84), ("bibir", 62.8, 63.22, .93),
            ("yang", 63.3, 63.44, .99), ("kering,", 63.5, 63.92, 1.0)]
    assert restarts(_w(spec)) == []
    # a filler after the pause is still part of the blooper
    spec[6] = ("eh", 60.7, 61.26, 1.0)
    assert len(restarts(_w(spec))) == 1


def test_lead_in_said_after_a_pause_goes_with_the_retry():
    # IMG_6311 1:06: a failed line, 3 s pause, "dan kalau sudah nge-set kayak gini" leads
    # straight into the retry "enggak ada rasa lengket-lengket sama sekali ...": the editor
    # kept the lead-in with the retry
    spec = (_spec("nggak ada rasa lengket-lengket sama sekali sekali bahkan sudah yang transfer "
                  "proof dan sudah", 58.9)
            + _spec("yang drinkful", 63.2)
            + _spec("dan kalau sudah nge-set kayak gini", 66.8, step=0.2)
            + _spec("enggak ada rasa lengket-lengket sama sekali sudah transfer proof sudah "
                    "drinkproof juga jadi mau", 68.72, step=0.28)
            + _spec("dipakai mie", 72.8)
            + _spec("jadi mau dipakai minum dan lain-lain ini aman banget.", 75.04))
    kept = _kept(spec)
    assert "dan kalau sudah nge-set kayak gini enggak ada rasa" in kept
    assert "bahkan" not in kept and "drinkful" not in kept


def test_paused_restart_keeps_the_first_copy_of_the_lead_in():
    # the retry trails into a pause, so both tries go; the filler before them ("jadi") stays
    spec = _spec("oke jadi aku pakai jadi aku pakai", 1.0) + _spec("serumnya bagus banget.", 4.1)
    assert _kept(spec) == "oke jadi serumnya bagus banget."


def test_filler_after_a_long_pause_still_leads_a_restart():
    for lead in ("oke", "jadi"):
        spec = (_spec("kalian bisa sniff aja dari", 1.0)
                + _spec(f"{lead} kalian bisa cium aja dari part", 4.5))
        r = restarts(_w(spec))
        assert len(r) == 1 and r[0]["i0"] == 0, lead


def test_multi_word_blooper_after_a_long_pause_still_leads_a_restart():
    for lead in ("eh mana sih", "gak keliatan"):
        spec = (_spec("kalian bisa sniff aja dari", 1.0)
                + _spec(f"{lead} kalian bisa cium aja dari part", 4.5))
        r = restarts(_w(spec))
        assert len(r) == 1 and r[0]["i0"] == 0, lead


def test_restart_whose_first_try_ends_on_a_comma_is_still_a_restart():
    words = _w(_spec("kalian bisa sniff aja,", 1.0) + _spec("kalian bisa cium aja dari part", 2.6))
    r = restarts(words)
    assert len(r) == 1 and (r[0]["i0"], r[0]["i1"]) == (0, 3)


def test_trailed_off_first_try_said_again_almost_whole_is_a_restart():
    # img-6386 0:32 (real timings): "Ini untuk yang Warm Spring nomor, | 1.56 s | ini untuk
    # yang Warm Spring. ini untuk": the first try stops on its last word and is said again;
    # the shared opening is 5 words ("ini untuk" found by the backward extension), not 3
    spec = [("gimana.", 26.9, 27.32, 1.0), ("Ini", 31.76, 31.92, .87),
            ("untuk", 31.98, 32.2, 1.0), ("yang", 32.24, 32.36, 1.0), ("Warm", 32.4, 32.58, .84),
            ("Spring", 32.66, 33.12, .97), ("nomor,", 33.22, 33.58, .74),
            ("ini", 35.14, 35.28, 1.0), ("untuk", 35.36, 35.56, 1.0), ("yang", 35.6, 35.72, 1.0),
            ("Warm", 35.74, 35.92, 1.0), ("Spring.", 36.0, 36.34, .98),
            ("ini", 36.42, 36.54, .13), ("untuk", 36.54, 36.72, .93)]
    r = restarts(_w(spec))
    assert len(r) == 1 and (r[0]["i0"], r[0]["i1"]) == (1, 6) and "until" not in r[0]


def test_min_content_of_a_half_length_repeat_comes_from_the_caller():
    # IMG_6332's emphasis repeat (2 content words in the shared opening) is a restart only
    # when the caller asks for fewer content words
    spec = [("jadi", 69.52, 69.66, .85), ("memang", 69.7, 69.9, .98), ("ini", 69.92, 70.0, 1.0),
            ("patut", 70.04, 70.26, 1.0), ("banget", 70.28, 70.5, 1.0),
            ("dibilang,", 70.54, 71.04, .95), ("jadi", 71.6, 71.76, 1.0),
            ("ini", 71.82, 71.92, 1.0), ("memang", 71.96, 72.16, 1.0),
            ("patut", 72.18, 72.38, 1.0), ("banget", 72.4, 72.7, 1.0),
            ("dibilang", 72.74, 73.18, 1.0), ("HB", 73.22, 73.44, 1.0)]
    assert restarts(_w(spec), min_content=3) == []
    assert len(restarts(_w(spec), min_content=2)) == 1


def test_first_try_said_again_whole_on_a_comma_is_a_restart_not_a_list():
    # list items differ after the shared opening (IMG_6311 "mau kulitnya kuning langsat, mau
    # kulitnya sawo matang,"); a first try said again whole and then finished is a restart
    words = _w(_spec("jadi teksturnya ringan,", 1.0)
               + _spec("teksturnya ringan banget, enak dipakai.", 2.4))
    r = restarts(words)
    assert len(r) == 1 and (r[0]["i0"], r[0]["i1"]) == (1, 2)


def test_thinking_aloud_after_a_long_pause_still_leads_a_restart():
    spec = (_spec("kalian bisa sniff aja dari", 1.0) + _spec("apa namanya", 4.2)
            + _spec("kalian bisa cium aja dari part", 5.0))
    r = restarts(_w(spec))
    assert len(r) == 1 and r[0]["i0"] == 0


def test_thinking_aloud_on_its_own_is_a_blooper():
    # img-6315 1:07 "... tahan lama | 7.9 s | apalagi ya | 5.5 s | kalau kalian mau beli ...",
    # img-6354 2:14 "... ada varian apakah | 1.6 s | apa sih | 5 s | gila semua ..."
    for said in ("apalagi ya", "apa sih", "apa namanya", "sori"):
        spec = (_spec("karena tadi sudah tahan lama", 60.0) + _spec(said, 67.8)
                + _spec("kalau kalian mau beli ini sekarang.", 73.7))
        assert said not in _kept(spec), said


def test_a_question_to_the_viewer_is_not_thinking_aloud():
    spec = (_spec("ini serumnya.", 1.0) + _spec("apa sih bedanya?", 2.5)
            + _spec("yang ini lebih ringan.", 4.0)
            + _spec("apalagi buat kulit kering,", 6.0) + _spec("enak banget.", 9.0))
    kept = _kept(spec)
    assert "apa sih bedanya?" in kept and "apalagi buat kulit kering," in kept


def test_wrong_name_corrected_at_once_is_still_a_reopening():
    spec = (_spec("Ini aku lagi mau pakai Maybelline.", 1.0)
            + _spec("Ini aku lagi mau pakai L 'Oreal Paris Infallible.", 3.0))
    assert "Maybelline" not in _kept(spec)


def _held(words, ans):
    from autoeditaff import retakes
    return retakes.plan_rules(_tr(_w(words)), "X", {}, {"use_llm": True}, llm_answer=ans)


def test_an_ai_drop_after_a_long_pause_is_kept():
    # IMG_6355: a mutter after 27 s of silence ("Gimana sih catamu?") went into the video
    words = (_spec("ini sunscreen dengan vitamin C dan niacinamide juga.", 90.0)
             + _spec("gimana sih catamu?", 121.5)
             + _spec("tapi kalau kulit kalian berjerawat wajib banget coba ini.", 126.5))
    plan = _held(words, [{"id": 1, "kind": "blooper", "reason": "ngomong ke kru"}])
    assert [d["text"] for d in plan["drops"]] == ["gimana sih catamu?"] and plan["rejected"] == []


def test_an_ai_drop_with_no_evidence_and_no_pause_is_held_back():
    words = _spec("dan niacinamide juga.", 1.0) + _spec("gimana sih catamu?", 2.5)
    plan = _held(words, [{"id": 1, "kind": "blooper", "reason": "r"}])
    assert plan["drops"] == []
    held = plan["rejected"][0]
    assert held["text"] == "gimana sih catamu?" and held["reason"] == "r"


def test_the_first_clause_needs_more_than_a_late_start():
    plan = _held(_spec("halo semuanya ketemu lagi.", 5.0) + _spec("ini serum bagus.", 7.0),
                 [{"id": 0, "kind": "blooper", "reason": "r"}])
    assert plan["drops"] == []


# On hand-fixed jobs the user cut 111 of the 121 cuts Claude wanted that the evidence rule
# held back, and judged all 58 "AI ragu" they rated right (2026-12-15). The rule was made for
# qwen3:8b, which cut calls to action; Claude's cuts stand on their own.
NO_EVIDENCE = (_spec("ini serum yang bagus banget.", 1.0)
               + _spec("teksturnya ringan dan cepat meresap.", 4.0)
               + _spec("aku pakai tiap pagi sebelum makeup biar kulit lembap seharian.", 8.0)
               + _spec("kalian bisa checkout di keranjang kuning ya guys.", 14.0))
CUT_1 = [{"id": 1, "kind": "repeat", "reason": "r"}]


def test_a_cut_claude_wants_is_made_without_other_evidence():
    from autoeditaff import retakes

    plan = retakes.plan_rules(_tr(_w(NO_EVIDENCE)), "X", {}, {"use_llm": True},
                              llm_answer=CUT_1, llm_by="claude-cli:sonnet")
    assert [d["text"] for d in plan["drops"]] == ["teksturnya ringan dan cepat meresap."]
    assert plan["rejected"] == []


def test_a_cut_the_local_model_wants_still_needs_evidence():
    from autoeditaff import retakes

    for by in ("qwen3.5:9b", "qwen3.5:9b (Claude unavailable: timeout)", None):
        plan = retakes.plan_rules(_tr(_w(NO_EVIDENCE)), "X", {}, {"use_llm": True},
                                  llm_answer=CUT_1, llm_by=by)
        assert plan["drops"] == [] and [r["id"] for r in plan["rejected"]] == [1]


def test_trusting_claude_can_be_turned_off():
    from autoeditaff import retakes

    plan = retakes.plan_rules(_tr(_w(NO_EVIDENCE)), "X", {},
                              {"use_llm": True, "trust_claude": False},
                              llm_answer=CUT_1, llm_by="claude-cli:sonnet")
    assert plan["drops"] == []


def test_a_live_answer_from_claude_is_trusted(monkeypatch):
    from autoeditaff import retakes

    monkeypatch.setattr(retakes, "_chat", lambda *a, **k: ({"drop": CUT_1}, "claude-cli:sonnet"))
    plan = retakes.plan_rules(_tr(_w(NO_EVIDENCE)), "X", {}, {"use_llm": True})
    assert [d["id"] for d in plan["drops"]] == [1]


def test_over_the_cap_claudes_cuts_fall_back_to_those_with_evidence():
    # IMG_6421: Claude wanted 30 %+ of the speech; the evidence-backed cuts must still go
    from autoeditaff import retakes

    spec = (_spec("eh salah ulang ya.", 1.0)
            + _spec("teksturnya ringan dan cepat meresap banget.", 3.0)
            + _spec("aku pakai tiap pagi.", 7.0))
    answer = [{"id": 0, "kind": "blooper", "reason": "r"},
              {"id": 1, "kind": "repeat", "reason": "r"}]
    plan = retakes.plan_rules(_tr(_w(spec)), "X", {}, {"use_llm": True},
                              llm_answer=answer, llm_by="claude-cli:sonnet")
    assert [d["id"] for d in plan["drops"]] == [0]
    assert "evidence" in plan["note"]


# Over the 30 % cap the kept script must still make sense heard and read (owner,
# 2026-12-15): Claude reads the script back and puts back what it cannot do without.
OVER = (_spec("eh salah ulang ya.", 1.0)
        + _spec("teksturnya ringan dan cepat meresap banget.", 3.0)
        + _spec("aku pakai tiap pagi sebelum makeup.", 7.0)
        + _spec("kalian bisa checkout di keranjang kuning.", 11.0))
OVER_ANSWER = [{"id": 0, "kind": "blooper", "reason": "r"},
               {"id": 1, "kind": "repeat", "reason": "r"}]


def test_over_the_cap_claude_reads_the_script_back(monkeypatch):
    from autoeditaff import retakes

    asked = []

    def chat(cfg, system, user, schema):
        asked.append(user)
        if "put_back" in schema["properties"]:
            return {"put_back": [1], "reason": "manfaat produk hilang"}, "claude-cli:sonnet"
        return {"drop": OVER_ANSWER}, "claude-cli:sonnet"

    monkeypatch.setattr(retakes, "_chat", chat)
    plan = retakes.plan_rules(_tr(_w(OVER)), "X", {}, {"use_llm": True})
    assert [d["id"] for d in plan["drops"]] == [0]
    assert plan["read_back"]["put_back"] == [1]
    assert "[BUANG]" in asked[1] and "teksturnya ringan" in asked[1]


def test_a_saved_read_back_is_replayed_without_asking(monkeypatch):
    from autoeditaff import retakes

    monkeypatch.setattr(retakes, "_chat", lambda *a, **k: (_ for _ in ()).throw(AssertionError))
    plan = retakes.plan_rules(_tr(_w(OVER)), "X", {}, {"use_llm": True},
                              llm_answer=OVER_ANSWER, llm_by="claude-cli:sonnet",
                              read_back=[])
    assert [d["id"] for d in plan["drops"]] == [0, 1]


def test_without_a_read_back_the_cuts_with_evidence_stay(monkeypatch):
    from autoeditaff import retakes
    from autoeditaff.llm import LLMError

    def chat(cfg, system, user, schema):
        if "put_back" in schema["properties"]:
            raise LLMError("Claude unavailable")
        return {"drop": OVER_ANSWER}, "claude-cli:sonnet"

    monkeypatch.setattr(retakes, "_chat", chat)
    plan = retakes.plan_rules(_tr(_w(OVER)), "X", {}, {"use_llm": True})
    assert [d["id"] for d in plan["drops"]] == [0]
    assert "read_back" not in plan
