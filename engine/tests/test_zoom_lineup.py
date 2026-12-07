"""Zoom punch-ins in lineup takes: a row of variants stands on the table in front of the
talent, so "the product" is visible in every frame. The zoom must follow the one the talent
holds up or swatches, never a prop on the table, and never push the face out of frame."""

import copy

from autoeditaff.config import load_template
from autoeditaff.edl import base_crop, build_edl, zoom_crop

TPL = copy.deepcopy(load_template(None))
TPL["zoom"].update({"enabled": True, "every": 1, "min_segment": 1.0, "split_long": 100.0,
                    "amount": 1.2, "follow_product": True})
TPL["cta"]["enabled"] = False
INFO = {"path": "take.mp4", "width": 1080, "height": 1920, "fps": 30.0, "duration": 60.0,
        "has_audio": True, "hdr": False}

SHELF = [0.72, 0.56, 0.82, 0.79]  # a tube standing in the lineup, low right in the frame
SHELF2 = [0.05, 0.60, 0.15, 0.82]  # another variant, low left
HELD = [0.34, 0.30, 0.66, 0.70]  # the product held up next to the face
SWATCH = [0.30, 0.45, 0.55, 0.62]  # swatched on the back of the hand, in front of the chest


def boxed(spec: dict[float, tuple[float, list[float]]]) -> dict:
    return {"frames": [{"t": t, "vis": v, "box": b} for t, (v, b) in sorted(spec.items())]}


def lineup_take() -> dict:
    """60 s at 2 fps: the shelf tubes are the best box most of the time (vis 0.85, higher
    than the held product), the talent holds a product up at 20-24 s and swatches at 40-43 s."""
    spec = {i / 2: (0.85, SHELF if i % 3 else SHELF2) for i in range(120)}
    spec.update({t / 2: (0.6, HELD) for t in range(40, 49)})
    spec.update({t / 2: (0.55, SWATCH) for t in range(80, 87)})
    return boxed(spec)


def edl_for(products: dict | None, keep: list[list[float]], info: dict = INFO) -> dict:
    tr = {"segments": [{"words": []}]}
    return build_edl(info, tr, {"keep": keep}, None, products, TPL, None)


def center_of(crop: dict) -> tuple[float, float]:
    return ((crop["x"] + crop["w"] / 2) / INFO["width"],
            (crop["y"] + crop["h"] / 2) / INFO["height"])


def test_zoom_follows_the_held_product_not_the_prop_that_scores_higher():
    edl = edl_for(lineup_take(), [[19.0, 25.0]])
    cx, cy = center_of(edl["segments"][0]["crop"])
    assert abs(cx - 0.5) < 0.02  # HELD is centered across; the shelf tube sits at 0.77
    assert cy < 0.55


def test_zoom_follows_the_swatch():
    edl = edl_for(lineup_take(), [[39.5, 44.0]])
    cx, _ = center_of(edl["segments"][0]["crop"])
    assert cx < 0.5  # toward the swatch (0.425), away from the right-hand shelf tube


def test_only_props_in_the_segment_zooms_on_the_talent_not_the_bottom_corner():
    edl = edl_for(lineup_take(), [[2.0, 8.0], [50.0, 56.0]])
    base = edl["base_crop"]
    for seg in edl["segments"]:
        crop = seg["crop"]
        assert seg["zoom"] > 1
        talent = zoom_crop(base, INFO, seg["zoom"], None)
        assert crop == talent  # the talking-head punch-in, centered, biased upward


def test_the_face_stays_in_frame_even_for_a_product_held_low():
    low = boxed({t / 2: (0.9, [0.70, 0.80, 0.95, 0.98]) for t in range(0, 20)})
    edl = edl_for(low, [[1.0, 9.0]])
    crop = edl["segments"][0]["crop"]
    base = edl["base_crop"]
    keep_top = TPL["zoom"].get("keep_top", 0.08)
    assert crop["y"] <= base["y"] + keep_top * base["h"]  # the head is never cut off


def test_a_product_that_never_leaves_the_table_is_not_zoomed_on():
    spec = {i / 2: (0.7, SHELF) for i in range(120)}
    edl = edl_for(boxed(spec), [[10.0, 16.0]])
    seg = edl["segments"][0]
    assert seg["crop"] == zoom_crop(edl["base_crop"], INFO, seg["zoom"], None)


def test_a_product_held_all_take_long_is_still_followed():
    spec = {i / 2: (0.7, HELD) for i in range(120)}
    edl = edl_for(boxed(spec), [[10.0, 16.0]])
    cx, cy = center_of(edl["segments"][0]["crop"])
    assert abs(cx - 0.5) < 0.02 and cy < 0.55


def test_landscape_base_crop_centers_on_the_held_product_not_the_lineup():
    info = {**INFO, "width": 1920, "height": 1080}
    edl = edl_for(lineup_take(), [[19.0, 25.0]], info)
    assert edl["base_crop"] == base_crop(info, TPL["output"]["width"],
                                         TPL["output"]["height"], 0.5)


def test_a_lineup_item_that_only_now_and_then_scores_best_is_still_a_prop():
    """products.json keeps one box per frame, so a lineup item that wins only a few frames
    never comes back often enough to count; it stands perfectly still, though."""
    spec = {i / 2: (0.6, HELD) for i in range(120)}
    spec.update({t: (0.7, SHELF) for t in (6.0, 6.5, 8.0, 8.5, 10.5)})  # 4% of the frames
    edl = edl_for(boxed(spec), [[5.5, 11.0]])
    cx, cy = center_of(edl["segments"][0]["crop"])
    assert abs(cx - 0.5) < 0.02 and cy < 0.55  # the held product, not the still shelf tube


def test_a_product_moved_about_low_in_the_frame_is_not_a_prop():
    """Swatching or showing the product low down: the box moves, so it is followed."""
    spec = {i / 2: (0.3, HELD) for i in range(120)}
    spec.update({10 + k / 2: (0.8, [0.30 + 0.03 * k, 0.55, 0.50 + 0.03 * k, 0.75])
                 for k in range(8)})
    edl = edl_for(boxed(spec), [[10.0, 14.0]])
    cx, _ = center_of(edl["segments"][0]["crop"])
    assert abs(cx - 0.40) < 0.02  # on the moving product (its best frame), not the talent
