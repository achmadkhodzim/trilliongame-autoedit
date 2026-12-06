"""Cover frame picks: the talent's pose after the last spoken word comes first."""

from autoeditaff.render import edit_end, last_spoken, pick_thumbnail_times

CFG = {"count": 3, "min_gap": 2.0, "end_pose": True, "pose_settle": 0.5}
THR = 0.2


def frames(vis: dict[float, float]) -> dict:
    return {"frames": [{"t": t, "vis": v} for t, v in sorted(vis.items())]}


# Product demo peaks mid-video (0.95); the pose after the last word (60.0) is a bit lower.
TAKE = frames({5.0: 0.95, 10.0: 0.9, 20.0: 0.85, 30.0: 0.3, 60.0: 0.2, 60.5: 0.4, 61.0: 0.7,
               61.5: 0.75, 62.0: 0.6, 64.5: 0.9})


def test_end_pose_comes_first_even_when_a_middle_frame_shows_the_product_better():
    picks = pick_thumbnail_times(TAKE, 65.0, CFG, THR, speech_end=60.0)
    assert picks[0]["t"] == 61.5
    assert picks[0]["end_pose"] is True
    assert [p["t"] for p in picks[1:]] == [5.0, 10.0]  # the rest as before, in time order


def test_the_first_moments_of_the_pose_and_the_last_half_second_are_skipped():
    take = frames({1.0: 0.9, 60.0: 0.95, 61.0: 0.5, 64.6: 0.99})
    picks = pick_thumbnail_times(take, 65.0, CFG, THR, speech_end=60.0)
    assert picks[0]["t"] == 61.0


def test_other_picks_keep_their_distance_from_the_pose():
    take = frames({1.0: 0.9, 20.0: 0.8, 60.0: 0.85, 61.0: 0.6})
    picks = pick_thumbnail_times(take, 62.0, CFG, THR, speech_end=59.5)
    assert picks[0]["t"] == 60.0
    assert [p["t"] for p in picks[1:]] == [1.0, 20.0]  # 61.0 is too close to the pose


def test_no_pose_when_the_product_is_not_visible_at_the_end():
    take = frames({5.0: 0.9, 10.0: 0.8, 20.0: 0.7, 61.0: 0.1})
    picks = pick_thumbnail_times(take, 62.0, CFG, THR, speech_end=60.0)
    assert [p["t"] for p in picks] == [5.0, 10.0, 20.0]
    assert not any(p.get("end_pose") for p in picks)


def test_no_pose_when_switched_off_or_nothing_was_said():
    off = pick_thumbnail_times(TAKE, 65.0, {**CFG, "end_pose": False}, THR, speech_end=60.0)
    silent = pick_thumbnail_times(TAKE, 65.0, CFG, THR, speech_end=None)
    for picks in (off, silent):
        assert [p["t"] for p in picks] == [5.0, 10.0, 64.5]  # best product shots, as before
        assert not any(p.get("end_pose") for p in picks)


def test_older_templates_without_the_setting_still_use_the_pose():
    cfg = {"count": 3, "min_gap": 2.0}
    assert pick_thumbnail_times(TAKE, 65.0, cfg, THR, speech_end=60.0)[0]["t"] == 61.5


def test_last_spoken_ignores_a_last_word_stretched_over_the_silence():
    tr = {"segments": [{"words": [{"w": "ya", "s": 10.0, "e": 11.0},
                                  {"w": "checkout", "s": 11.2, "e": 19.0}]}]}
    assert last_spoken(tr) < 13.0
    assert last_spoken({"segments": []}) is None


def test_speech_ends_where_the_edit_ends_not_at_a_stray_word_in_the_silence():
    edl = {"segments": [{"role": "hook", "src": [70.0, 73.0]},
                        {"role": "main", "src": [0.5, 30.0]},
                        {"role": "main", "src": [31.0, 64.2]}]}
    assert edit_end(edl) == 64.2  # the hook comes from late in the take but is not the end
    assert edit_end({"segments": []}) is None
