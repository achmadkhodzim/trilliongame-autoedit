"""Cover frame picks: the talent's pose after the last spoken word comes first."""

from autoeditaff.render import (
    edit_end,
    last_spoken,
    pick_thumbnail_times,
    set_prop_times,
    thumb_crop,
)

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


# --- lineup takes: a row of variants on the table shows "the product" in every frame -------

SHELF = [0.72, 0.56, 0.82, 0.79]  # a tube standing in the lineup, low in the frame
HELD = [0.34, 0.30, 0.66, 0.70]  # the product held up next to the face


def boxed(spec: dict[float, tuple[float, list[float]]]) -> dict:
    return {"frames": [{"t": t, "vis": v, "box": b} for t, (v, b) in sorted(spec.items())]}


def lineup_take() -> dict:
    """60 s at 2 fps: the shelf tube is the best box most of the time (vis 0.5), the talent
    holds the product up at 20 s and 40 s (vis 0.7 to 0.8); the pose shows only the shelf."""
    spec = {i / 2: (0.5, SHELF) for i in range(120)}
    spec.update({20.0: (0.8, HELD), 20.5: (0.75, HELD), 40.0: (0.7, HELD)})
    return boxed(spec)


def test_a_prop_on_the_table_is_recognised_by_its_spot_coming_back_all_take_long():
    props = set_prop_times(lineup_take())
    assert 0.0 in props and 59.5 in props
    assert not {20.0, 20.5, 40.0} & props


def test_a_product_held_at_the_same_spot_all_take_long_is_not_a_prop():
    take = boxed({i / 2: (0.7, HELD) for i in range(120)})
    assert set_prop_times(take) == set()


def test_covers_show_the_held_product_from_different_moments_not_the_lineup():
    picks = pick_thumbnail_times(lineup_take(), 60.0, {**CFG, "min_gap": 8.0}, THR,
                                 speech_end=55.0)
    times = [p["t"] for p in picks]
    assert not any(p.get("end_pose") for p in picks)  # only the shelf shows after the speech
    assert 20.0 in times and 40.0 in times
    assert 20.5 not in times  # same moment as 20.0
    assert all(abs(a - b) >= 8.0 for a in times for b in times if a != b)


def test_when_the_product_never_leaves_the_table_the_pose_still_counts():
    take = boxed({i / 2: (0.5 + (0.1 if i == 115 else 0.0), SHELF) for i in range(120)})
    picks = pick_thumbnail_times(take, 60.0, CFG, THR, speech_end=55.0)
    assert picks[0]["end_pose"] is True and picks[0]["t"] == 57.5


# --- face check: a product held in front of the face makes a poor cover ---------------------

def faces_from(scores: dict[float, float]):
    asked: list[list[float]] = []

    def faces(times: list[float]) -> dict[float, float]:
        asked.append(times)
        return {t: scores.get(t, 0.85) for t in times}
    faces.asked = asked
    return faces


def test_a_frame_with_the_face_hidden_behind_the_product_loses_to_a_clear_one():
    faces = faces_from({5.0: 0.35})  # the best product shot hides the face
    picks = pick_thumbnail_times(TAKE, 65.0, {**CFG, "end_pose": False}, THR, faces=faces)
    assert [p["t"] for p in picks] == [10.0, 20.0, 64.5]
    assert all(p["face"] == 0.85 for p in picks)


def test_the_pose_is_dropped_when_the_face_is_hidden_there():
    picks = pick_thumbnail_times(TAKE, 65.0, CFG, THR, speech_end=60.0,
                                 faces=faces_from({61.5: 0.3}))
    assert not any(p.get("end_pose") for p in picks)


def test_no_clear_face_anywhere_means_the_check_changes_nothing():
    faces = faces_from({t: 0.1 for t in (5.0, 10.0, 20.0, 30.0, 60.5, 61.0, 61.5, 62.0, 64.5)})
    with_check = pick_thumbnail_times(TAKE, 65.0, CFG, THR, speech_end=60.0, faces=faces)
    without = pick_thumbnail_times(TAKE, 65.0, CFG, THR, speech_end=60.0)
    assert [p["t"] for p in with_check] == [p["t"] for p in without]


def test_only_a_pool_of_candidates_from_different_moments_gets_the_face_check():
    faces = faces_from({})
    pick_thumbnail_times(lineup_take(), 60.0, {**CFG, "min_gap": 8.0, "face_pool": 4}, THR,
                         faces=faces)
    (times,) = faces.asked
    assert len(times) == 4 and 20.5 not in times


# --- the punch-in keeps the head -------------------------------------------------------------

INFO = {"width": 1080, "height": 1920}


def test_the_punch_in_on_a_product_held_at_the_chin_does_not_cut_the_head():
    crop = thumb_crop(INFO, 1080, 1920, [0.34, 0.44, 0.66, 0.78], {"max_zoom": 1.2})
    assert crop["y"] <= 0.08 * 1920 + 2  # the top of the frame (the head) stays in
    assert crop["h"] >= 1920 / 1.2 - 2  # never more than max_zoom


def test_the_end_pose_and_frames_without_a_box_are_not_cropped():
    assert thumb_crop(INFO, 1080, 1920, None, {}) == {"x": 0, "y": 0, "w": 1080, "h": 1920}


def test_a_clearer_face_outweighs_a_little_more_product():
    take = frames({5.0: 0.80, 20.0: 0.76, 40.0: 0.72, 50.0: 0.60})
    faces = faces_from({5.0: 0.75, 20.0: 0.85, 40.0: 0.85, 50.0: 0.85})  # 5.0: part covered
    picks = pick_thumbnail_times(take, 60.0, {**CFG, "count": 2, "end_pose": False}, THR,
                                 faces=faces)
    assert [p["t"] for p in picks] == [20.0, 40.0]  # 0.76*0.85 and 0.72*0.85 beat 0.80*0.75


def test_fill_in_frames_are_spread_inside_the_video_never_at_its_very_end():
    # IMG_6386: the product shows clearly at one moment only, so two frames are filled in.
    # The last one landed at the video's last instant, where there is no frame to grab.
    picks = pick_thumbnail_times(frames({146.5: 0.2}), 148.51, CFG, THR)
    assert [p["t"] for p in picks] == [49.5, 99.01, 146.5]
    assert [p.get("fallback", False) for p in picks] == [True, True, False]
