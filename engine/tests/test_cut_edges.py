"""Cut edges land in the quietest point between words (synthetic 50 ms dB levels)."""

from autoeditaff.trim import plan_trim, snap_edges

HOP = 0.05
TRIM = {"enabled": True, "min_silence": 0.45, "pad": 0.1, "min_segment": 0.3,
        "remove_fillers": True, "fillers": ["eee"], "filler_regex": r"^i{2,}$", "head_keep": 0.0,
        "silence_db": -35.0}


def _levels(dur, loud, dips=None):
    """-60 dB everywhere, -18 dB inside `loud` ranges, explicit dB for `dips` (t -> dB)."""
    n = int(round(dur / HOP))
    lv = [-60.0] * n
    for s, e in loud:
        for k in range(int(round(s / HOP)), int(round(e / HOP))):
            lv[k] = -18.0
    for t, db in (dips or {}).items():
        lv[int(round(t / HOP))] = db
    return lv


def _tr(words):
    return {"segments": [{"words": [{"w": w, "s": s, "e": e} for w, s, e in words]}]}


def test_end_edge_in_sound_moves_to_the_dip_between_words():
    # "lainnya" 1.0-1.5 runs straight into a dropped "kalian" 1.6-2.0; dip at 1.55
    lv = _levels(4.0, [(1.0, 2.0), (3.0, 3.5)], {1.55: -28.0})
    keep = snap_edges([(0.5, 1.5), (3.0, 3.6)], lv, HOP, -35.0, speech=[(1.0, 1.5), (3.0, 3.5)])
    assert keep[0] == (0.5, 1.575)
    assert keep[1] == (3.0, 3.6)                       # quiet edges stay put


def test_end_edge_never_moves_back_inside_the_kept_word():
    # a deeper dip at 1.3 is inside the kept word: not a candidate
    lv = _levels(4.0, [(1.0, 2.0)], {1.3: -40.0, 1.55: -28.0})
    keep = snap_edges([(0.5, 1.5)], lv, HOP, -35.0, speech=[(1.0, 1.5)])
    assert keep[0][1] == 1.575


def test_start_edge_in_sound_moves_to_the_dip_before_the_word():
    # dropped "yang" 1.0-1.5 runs into kept "bener" 1.55-2.0; dip at 1.5
    lv = _levels(3.0, [(1.0, 2.0)], {1.5: -30.0})
    keep = snap_edges([(1.55, 2.5)], lv, HOP, -35.0, speech=[(1.55, 2.0)])
    assert keep[0][0] == 1.525


def test_edge_prefers_a_truly_quiet_gap_over_a_shallow_dip():
    lv = _levels(4.0, [(1.0, 1.6), (1.7, 2.2)], {1.55: -28.0})   # gap 1.6-1.7 is silent
    keep = snap_edges([(0.5, 1.5)], lv, HOP, -35.0, speech=[(1.0, 1.5)])
    assert 1.6 <= keep[0][1] <= 1.7


def test_edge_stays_when_no_dip_is_lower():
    lv = _levels(4.0, [(1.0, 2.0)])
    assert snap_edges([(0.5, 1.5)], lv, HOP, -35.0, speech=[(1.0, 1.5)]) == [(0.5, 1.5)]


def test_edge_never_crosses_into_the_next_kept_piece():
    lv = _levels(4.0, [(1.0, 2.0)], {1.6: -40.0})
    keep = snap_edges([(0.5, 1.5), (1.58, 2.5)], lv, HOP, -35.0,
                      speech=[(1.0, 1.5), (1.58, 2.0)])
    assert keep[0][1] < keep[1][0]


def test_plan_trim_drop_edge_lands_in_the_dip():
    # whisper: lainnya 1.0-1.5, kalian 1.5-1.8 (dropped), bisa 3.0-3.4 kept
    t = _tr([("lainnya,", 1.0, 1.5), ("kalian", 1.5, 1.8), ("bisa", 3.0, 3.4)])
    lv = _levels(4.0, [(1.0, 1.8), (3.0, 3.4)], {1.55: -28.0})
    keep = plan_trim(t, [(1.85, 2.95)], 4.0, TRIM, drops=[(1.5, 1.8)], levels=lv)["keep"]
    first = next(k for k in keep if k[0] <= 1.0 < k[1])
    assert abs(first[1] - 1.575) < 1e-6


def test_plan_trim_force_keep_overrides_a_drop():
    t = _tr([("lainnya,", 1.0, 1.5), ("kalian", 1.5, 1.8), ("bisa", 3.0, 3.4)])
    keep = plan_trim(t, [(1.85, 2.95)], 4.0, TRIM, drops=[(1.5, 1.8)],
                     keeps=[(1.5, 1.6)])["keep"]
    assert any(s <= 1.0 and e >= 1.6 for s, e in keep)



def test_plan_trim_cuts_touching_words_at_the_real_dip():
    # IMG_6167 "lebih smooth|dan": whisper ends "smooth" at 1.5 where the dropped "dan"
    # starts, but the audio dip is at 1.3-1.4 and "dan" is heard from 1.4. Cutting at 1.5
    # kept the onset of "dan" and sounded like a clipped word.
    t = _tr([("lebih", 0.5, 1.0), ("smooth", 1.0, 1.5), ("dan", 1.5, 2.6), ("why", 3.5, 3.8)])
    lv = _levels(4.0, [(0.5, 1.3), (1.4, 1.7), (3.5, 3.8)])
    keep = plan_trim(t, [(1.75, 3.45)], 4.0, TRIM, drops=[(1.5, 2.6)], levels=lv)["keep"]
    first = next(k for k in keep if k[0] <= 1.0 < k[1])
    assert 1.3 <= first[1] <= 1.4


def test_plan_trim_keeps_the_word_after_a_dropped_neighbour_whole():
    # "pinki|begini" mirrored: dropped "eh" before kept "begini", whisper boundary late
    t = _tr([("eh", 1.0, 1.5), ("begini", 1.5, 2.0), ("spraynya", 3.5, 3.9)])
    lv = _levels(4.0, [(1.0, 1.25), (1.35, 2.0), (3.5, 3.9)])
    keep = plan_trim(t, [(2.05, 3.45)], 4.0, TRIM, drops=[(1.0, 1.5)], levels=lv)["keep"]
    piece = next(k for k in keep if k[0] <= 1.6 < k[1])
    assert 1.25 <= piece[0] <= 1.35


def test_a_silent_last_word_does_not_keep_the_end_of_the_take():
    # IMG_6264: "amankan dari sekarang" ends at 2.0, then whisper "hears" "Sekarang." over
    # 1 s of silence while the speaker reaches to stop the recording
    t = _tr([("amankan", 1.0, 1.4), ("sekarang", 1.5, 2.0), ("Sekarang.", 2.0, 3.06)])
    lv = _levels(4.0, [(1.0, 2.0)])
    keep = plan_trim(t, [(2.0, 4.0)], 4.0, TRIM, levels=lv)["keep"]
    assert keep[-1][1] <= 2.2


def test_a_quiet_word_before_more_speech_is_kept():
    # only trailing silent words are dropped: a soft word mid-sentence stays
    t = _tr([("ini", 1.0, 1.4), ("ya", 1.5, 1.7), ("bagus", 1.8, 2.3)])
    lv = _levels(3.0, [(1.0, 1.4), (1.8, 2.3)])
    keep = plan_trim(t, [], 3.0, TRIM, levels=lv)["keep"]
    assert any(s <= 1.5 and e >= 1.7 for s, e in keep)


def test_a_closing_marked_as_a_retake_of_a_silent_last_word_is_kept():
    # IMG_6264: the stutter check saw "sekarang" + phantom "Sekarang." as a repeat and cut the
    # real one; once the phantom is gone the real closing word must stay
    t = _tr([("amankan", 1.0, 1.4), ("sekarang", 1.5, 2.0), ("Sekarang.", 2.0, 3.06)])
    lv = _levels(4.0, [(1.0, 2.0)])
    keep = plan_trim(t, [(2.0, 4.0)], 4.0, TRIM, drops=[(1.5, 2.0)], levels=lv)["keep"]
    assert any(s <= 1.5 and e >= 1.95 for s, e in keep)
    assert keep[-1][1] <= 2.2


def test_a_closing_false_start_before_a_silent_last_word_is_kept():
    # IMG_6309: "makan dari sekarang" marked a false start of the phantom "Sekarang." heard
    # over 4 s of silence
    t = _tr([("promo,", 0.5, 0.9), ("makan", 1.0, 1.3), ("dari", 1.3, 1.5),
             ("sekarang", 1.5, 2.0), ("Sekarang.", 5.0, 5.6)])
    lv = _levels(6.0, [(0.5, 0.9), (1.0, 2.0)])
    keep = plan_trim(t, [(2.0, 6.0)], 6.0, TRIM, drops=[(1.0, 2.0)], levels=lv)["keep"]
    assert any(s <= 1.0 and e >= 1.95 for s, e in keep)
    assert keep[-1][1] <= 2.2


def test_a_real_trailing_blooper_is_still_cut():
    # a dropped last phrase that is not the phantom's text stays cut
    t = _tr([("sekarang", 1.0, 1.5), ("eh", 2.0, 2.2), ("salah", 2.3, 2.7),
             ("Sekarang.", 3.0, 3.5)])
    lv = _levels(4.0, [(1.0, 1.5), (2.0, 2.7)])
    keep = plan_trim(t, [(1.55, 1.95), (2.75, 4.0)], 4.0, TRIM, drops=[(2.0, 2.7)],
                     levels=lv)["keep"]
    assert keep[-1][1] <= 1.75


def test_a_put_back_after_the_last_word_survives_the_tail_clamp():
    t = _tr([("amankan", 1.0, 1.4), ("dari", 1.5, 1.7), ("sekarang", 1.8, 2.2)])
    keep = plan_trim(t, [(2.25, 4.0)], 4.0, TRIM, drops=[(1.8, 2.2)],
                     keeps=[(1.8, 2.2)])["keep"]
    assert keep[-1][1] >= 2.2


def test_a_pause_with_glass_clinks_is_still_cut():
    # IMG_6327 "cara | minumnya": 1.1 s pause the speaker spends pulling the glass closer.
    # Its clinks peak over the threshold, so ffmpeg finds no silence, but the level stays low.
    t = _tr([("cara", 1.0, 1.6), ("minumnya", 2.5, 2.9)])   # whisper stretched "cara"
    lv = _levels(4.0, [(1.0, 1.25), (2.5, 2.9)], {1.6: -37.0, 1.9: -36.0, 2.2: -42.0})
    keep = plan_trim(t, [], 4.0, TRIM, levels=lv)["keep"]
    assert len(keep) == 2 and keep[0][1] <= 1.45 and keep[1][0] >= 2.35


def test_a_noise_blip_before_the_first_word_is_not_kept():
    # IMG_6327 opening: a click between two silences made a 0.33 s piece of the speaker
    # getting ready before "Mendekati"
    t = _tr([("Mendekati", 3.4, 3.8), ("usia", 3.9, 4.1)])
    # sound at the very start, a silence, a click, a silence, then speech
    lv = _levels(5.0, [(0.0, 1.2), (2.65, 2.8), (3.4, 4.1)])
    keep = plan_trim(t, [(1.2, 2.65), (2.8, 3.4)], 5.0, TRIM, levels=lv)["keep"]
    assert keep[0][0] >= 3.25
