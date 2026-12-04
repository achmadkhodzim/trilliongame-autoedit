"""Styled .ass captions: short word groups, current-word highlight, keyword emphasis, CTA."""

from __future__ import annotations

import difflib
import re
from typing import Any


def ass_color(hex_rgb: str, alpha: int = 0) -> str:
    h = hex_rgb.lstrip("#")
    r, g, b = h[0:2], h[2:4], h[4:6]
    return f"&H{alpha:02X}{b}{g}{r}".upper()


def _ts(t: float) -> str:
    cs = int(round(max(0.0, t) * 100))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02}:{s:02}.{cs:02}"


def _esc(text: str) -> str:
    return text.replace("\\", "").replace("{", "(").replace("}", ")").replace("\n", " ")


def group_words(words: list[dict[str, Any]], max_words: int, max_chars: int) -> list[list[dict]]:
    groups: list[list[dict]] = []
    cur: list[dict] = []
    for w in words:
        text_len = len(" ".join(x["w"] for x in cur + [w]))
        brk = cur and (
            len(cur) >= max_words or text_len > max_chars
            or w["s"] - cur[-1]["e"] > 0.45 or w["role"] != cur[-1]["role"]
            or re.search(r"[.!?,]$", cur[-1]["w"])
        )
        if brk:
            groups.append(cur)
            cur = []
        cur.append(w)
    if cur:
        groups.append(cur)
    return groups


def word_gap(spacing: float) -> str:
    """Separator between caption words: extra px on the space glyph (\\fsp)."""
    n = round(spacing)
    return f"{{\\fsp{n}}} {{\\fsp0}}" if n > 0 else " "


def caption_center_y(height: int, y: float, size: float, outline: float) -> int:
    """Caption line centre for position y in 0..1: 0 puts the text flush with the top
    edge, 1 flush with the bottom edge (the one-line block never leaves the frame)."""
    half = size * 0.65 + outline
    return round(half + min(1.0, max(0.0, y)) * (height - 2 * half))


def build_ass(words: list[dict[str, Any]], edl: dict[str, Any], cfg: dict[str, Any],
              cta: dict[str, Any], product: str) -> str:
    W, H = edl["output"]["width"], edl["output"]["height"]
    c = cfg
    y = caption_center_y(H, c["y"], c["size"], c["outline"])
    emph = {e.lower() for e in c["emphasis_words"]}
    emph |= {t.lower() for t in re.findall(r"\w+", product) if len(t) > 2}

    def norm(w: str) -> str:
        return re.sub(r"[^\w%]", "", w.lower())

    # Whisper often misspells brand names ("Hura" for "HEURA"): snap close matches to the
    # product name's spelling (GUESS cutoff 0.75).
    brand = [t for t in re.findall(r"[\w-]+", product) if len(t) >= 4]

    def fix_brand(w: str) -> str:
        core = re.sub(r"[^\w-]", "", w)
        if len(core) < 4:
            return w
        hit = difflib.get_close_matches(core.lower(), [b.lower() for b in brand], 1, 0.75)
        if not hit:
            return w
        right = next(b for b in brand if b.lower() == hit[0])
        return w.replace(core, right)

    words = [{**w, "w": fix_brand(w["w"])} for w in words]

    def is_emph(w: str) -> bool:
        n = norm(w)
        return n in emph or bool(re.search(r"\d", n))

    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,{c['font']},{c['size']},{ass_color(c['primary_color'])},{ass_color(c['highlight_color'])},{ass_color(c['outline_color'])},&H80000000,-1,0,0,0,100,100,0,0,1,{c['outline']},{c['shadow']},5,{c['side_margin']},{c['side_margin']},0,1
Style: CTA,{c['font']},{cta['size']},{ass_color(cta['color'])},{ass_color(cta['color'])},&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,3,5,60,60,0,1
Style: CTASub,{c['font']},{int(cta['size'] * 0.6)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,5,60,60,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = []
    hi = ass_color(c["highlight_color"])
    em = ass_color(c["emphasis_color"])
    base = ass_color(c["primary_color"])
    pos = f"{{\\pos({W // 2},{y})}}"
    gap = word_gap(c.get("word_spacing", 0))
    if c["enabled"]:
        for g in group_words(words, c["max_words"], c["max_chars"]):
            g_end = g[-1]["e"]
            for i, cur in enumerate(g):
                start = cur["s"] if i else g[0]["s"]
                end = g[i + 1]["s"] if i + 1 < len(g) else g_end
                if end - start < 0.02:
                    continue
                parts = []
                for j, w in enumerate(g):
                    t = _esc(w["w"].upper() if c["uppercase"] else w["w"])
                    col = hi if j == i else (em if is_emph(w["w"]) else base)
                    if j == i and c["pop"]:
                        parts.append(f"{{\\c{col}\\fscx112\\fscy112}}{t}{{\\fscx100\\fscy100}}")
                    else:
                        parts.append(f"{{\\c{col}}}{t}")
                # First word of a group fades/pops in; the rest swap instantly.
                intro = "{\\fad(60,0)}" if i == 0 else ""
                events.append(f"Dialogue: 1,{_ts(start)},{_ts(end)},Cap,,0,0,0,,"
                              f"{pos}{intro}{gap.join(parts)}")
    if cta["enabled"]:
        s, e = edl["cta"]["start"], edl["cta"]["start"] + edl["cta"]["duration"]
        events.append(f"Dialogue: 2,{_ts(s)},{_ts(e)},CTA,,0,0,0,,{{\\pos({W // 2},{int(H * 0.45)})"
                      f"\\fad(150,0)\\t(0,250,\\fscx110\\fscy110)\\t(250,450,\\fscx100\\fscy100)}}"
                      f"{_esc(cta['text'])}")
        if cta.get("subtext"):
            events.append(f"Dialogue: 2,{_ts(s + 0.2)},{_ts(e)},CTASub,,0,0,0,,"
                          f"{{\\pos({W // 2},{int(H * 0.53)})\\fad(150,0)}}{_esc(cta['subtext'])}")
    return header + "\n".join(events) + "\n"
