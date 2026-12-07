"""Edit decision list: the single source of truth for the render.

Segments play in output order; main segments are always in source order. The optional
hook is a copy of a later moment placed first.
"""

from __future__ import annotations

from typing import Any

from .trim import all_words
from .vision import box_near, set_prop_times

FLASH = 0.12  # seconds of white flash after the hook


def _even(v: float) -> int:
    return int(round(v / 2)) * 2


def base_crop(info: dict[str, Any], out_w: int, out_h: int, cx: float = 0.5) -> dict[str, int]:
    W, H = info["width"], info["height"]
    target = out_w / out_h
    if target < W / H:
        ch, cw = H, H * target
    else:
        cw, ch = W, W / target
    x = min(max(0.0, cx * W - cw / 2), W - cw)
    y = (H - ch) / 2
    return {"x": _even(x), "y": _even(y), "w": _even(cw), "h": _even(ch)}


def zoom_crop(base: dict[str, int], info: dict[str, Any], z: float,
              center: tuple[float, float] | None,
              keep_top: float | None = None) -> dict[str, int]:
    """Crop of size base/z, centered on `center` (normalized source coords), kept in base.
    With `keep_top` (share of the base height) the crop's top edge never drops below that
    line, where the talent's head is: a product held low must not push the face out."""
    if z <= 1.0001:
        return dict(base)
    W, H = info["width"], info["height"]
    w, h = base["w"] / z, base["h"] / z
    if center is None:  # talking head: bias slightly upward
        cx, cy = base["x"] + base["w"] / 2, base["y"] + base["h"] * 0.45
    else:
        cx, cy = center[0] * W, center[1] * H
    x = min(max(base["x"], cx - w / 2), base["x"] + base["w"] - w)
    y = min(max(base["y"], cy - h / 2), base["y"] + base["h"] - h)
    if keep_top is not None:
        y = min(y, base["y"] + int(keep_top * base["h"]) // 2 * 2)
    return {"x": _even(x), "y": _even(y), "w": _even(w), "h": _even(h)}


def _split_long(keep: list[list[float]], words: list[dict[str, Any]],
                limit: float) -> list[list[float]]:
    out: list[list[float]] = []
    stack = [list(k) for k in keep]
    while stack:
        s, e = stack.pop(0)
        if e - s <= limit:
            out.append([s, e])
            continue
        mid = (s + e) / 2
        gaps = [(words[i]["e"] + words[i + 1]["s"]) / 2 for i in range(len(words) - 1)
                if s + 1.0 < words[i]["e"] and words[i + 1]["s"] < e - 1.0]
        cut = min(gaps, key=lambda g: abs(g - mid)) if gaps else mid
        stack[:0] = [[s, cut], [cut, e]]
    return out


def build_edl(info: dict[str, Any], transcript: dict[str, Any], trim: dict[str, Any],
              hook: dict[str, Any] | None, products: dict[str, Any] | None,
              tpl: dict[str, Any], bgm: str | None) -> dict[str, Any]:
    out = tpl["output"]
    zcfg = tpl["zoom"]
    thr = tpl["detect"]["min_visibility"]
    # Lineup takes: variants standing on the table show "the product" in every frame, often
    # scoring higher than the one the talent holds up or swatches. Never frame or zoom on
    # them; with no held product in a piece the punch-in goes to the talent instead.
    props = set_prop_times(products) if products else set()
    # Landscape sources: center the 9:16 crop on the product's typical x.
    cx = 0.5
    if products and info["width"] / info["height"] > out["width"] / out["height"]:
        xs = [(f["box"][0] + f["box"][2]) / 2 for f in products["frames"]
              if f.get("vis", 0) >= thr and "box" in f and f["t"] not in props]
        if xs:
            cx = sorted(xs)[len(xs) // 2]
    base = base_crop(info, out["width"], out["height"], cx)

    words = all_words(transcript)
    pieces = _split_long(trim["keep"], words, zcfg.get("split_long", 5.0)) \
        if zcfg["enabled"] else [list(k) for k in trim["keep"]]

    def center_for(s: float, e: float) -> tuple[float, float] | None:
        if not (products and zcfg["follow_product"]):
            return None
        b = box_near(products, s, e, thr, props)
        return ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) if b else None

    keep_top = float(zcfg.get("keep_top", 0.08))  # the punch-in never cuts the head
    ramp = float(zcfg.get("ramp", 0.0))  # seconds of eased zoom-in; 0 = instant punch-in
    segs: list[dict[str, Any]] = []
    t = 0.0
    chosen = hook.get("chosen") if hook else None
    if chosen:
        s, e = chosen["start"], chosen["end"]
        z = zcfg["amount"] if zcfg["enabled"] else 1.0
        segs.append({"role": "hook", "src": [s, e], "out": [0.0, round(e - s, 3)], "zoom": z,
                     "crop": zoom_crop(base, info, z, center_for(s, e), keep_top),
                     "ramp": ramp if z > 1 else 0.0})
        t = e - s
        if tpl["hook"].get("flash"):
            t += FLASH
    eligible = 0
    for s, e in pieces:
        z = 1.0
        if zcfg["enabled"] and e - s >= zcfg["min_segment"]:
            eligible += 1
            if eligible % zcfg["every"] == 0:
                z = zcfg["amount"]
        segs.append({"role": "main", "src": [round(s, 3), round(e, 3)],
                     "out": [round(t, 3), round(t + e - s, 3)], "zoom": z,
                     "crop": zoom_crop(base, info, z, center_for(s, e) if z > 1 else None,
                                       keep_top),
                     "ramp": ramp if z > 1 else 0.0})
        t += e - s
    main_end = t
    cta = tpl["cta"]
    total = main_end + (cta["duration"] if cta["enabled"] else 0.0)
    return {
        "version": 1,
        "source": info["path"],
        "source_info": {k: info.get(k) for k in ("width", "height", "fps", "duration",
                                                 "has_audio", "hdr")},
        "output": {"width": out["width"], "height": out["height"],
                   "fps": round(info["fps"]) if out["fps"] == "source" else out["fps"]},
        "base_crop": base,
        "segments": segs,
        "flash": FLASH if (chosen and tpl["hook"].get("flash")) else 0.0,
        "main_end": round(main_end, 3),
        "cta": {"enabled": cta["enabled"], "start": round(main_end, 3),
                "duration": cta["duration"] if cta["enabled"] else 0.0},
        "bgm": bgm if (bgm and tpl["bgm"]["enabled"]) else None,
        "captions": "captions.ass" if tpl["captions"]["enabled"] else None,
        "duration": round(total, 3),
    }


def out_words(edl: dict[str, Any], transcript: dict[str, Any]) -> list[dict[str, Any]]:
    """Transcript words placed on the output timeline (hook words appear twice)."""
    words = all_words(transcript)
    res = []
    for seg in edl["segments"]:
        s, e = seg["src"]
        o = seg["out"][0]
        for w in words:
            mid = (w["s"] + w["e"]) / 2
            if s <= mid < e:
                res.append({"w": w["w"], "s": round(o + max(w["s"], s) - s, 3),
                            "e": round(o + min(w["e"], e) - s, 3), "role": seg["role"]})
    return res
