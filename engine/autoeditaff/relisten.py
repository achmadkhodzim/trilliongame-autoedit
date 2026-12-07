"""Listen again where a word is stretched over seconds: that stretch hides speech Whisper
skipped (most often a first try the talent cut short and said again: Whisper writes the
phrase once, the aligner then spreads one word from the first try to the second). With the
missing words in the transcript, the retake check sees both tries and the cut can drop one."""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

EDGE = 0.3  # s: a heard word this close to a neighbour is that neighbour
Listen = Callable[[float, float], list[dict[str, Any]]]  # (start, end) -> words, file times


def _norm(text: str) -> str:
    return re.sub(r"[^\w]", "", text.lower())


def _same(a: str, b: str) -> bool:
    a, b = _norm(a), _norm(b)
    return bool(a and b) and (a == b or a.startswith(b) or b.startswith(a))


def relisten(transcript: dict[str, Any], listen: Listen,
             cfg: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Each word longer than `min_word` s is heard again (with `pad` s around it). The words
    heard between its neighbours replace it, when they are two or more, sure enough
    (`min_p` on average) and include the long word itself (Whisper makes up words over
    noise; a made-up phrase does not contain the word it was asked about). Returns the
    transcript (unchanged when nothing was found) and what was replaced."""
    flat = [(si, wi, w) for si, seg in enumerate(transcript["segments"])
            for wi, w in enumerate(seg.get("words", []))]
    swaps: dict[tuple[int, int], list[dict[str, Any]]] = {}
    report = []
    for k, (si, wi, w) in enumerate(flat):
        if w["e"] - w["s"] <= cfg["min_word"]:
            continue
        lo = flat[k - 1][2]["e"] if k > 0 else w["s"] - cfg["pad"]
        hi = flat[k + 1][2]["s"] if k + 1 < len(flat) else w["e"] + cfg["pad"]
        heard = listen(round(max(0.0, w["s"] - cfg["pad"]), 3), round(w["e"] + cfg["pad"], 3))
        inside = [h for h in heard if lo < (h["s"] + h["e"]) / 2 < hi and h["w"].strip()]
        # the neighbours heard again right at the edges are already in the transcript
        if inside and k > 0 and _same(inside[0]["w"], flat[k - 1][2]["w"]) \
                and (inside[0]["s"] + inside[0]["e"]) / 2 < lo + EDGE:
            inside = inside[1:]
        if inside and k + 1 < len(flat) and _same(inside[-1]["w"], flat[k + 1][2]["w"]) \
                and (inside[-1]["s"] + inside[-1]["e"]) / 2 > hi - EDGE:
            inside = inside[:-1]
        if len(inside) < 2 or not any(_same(h["w"], w["w"]) for h in inside):
            continue
        if sum(h.get("p", 1.0) for h in inside) / len(inside) < cfg["min_p"]:
            continue
        swaps[(si, wi)] = [{"w": h["w"].strip(), "s": h["s"], "e": h["e"], "p": h.get("p", 1.0),
                            "ws": h["s"], "we": h["e"]} for h in inside]
        report.append({"word": w["w"], "s": w["s"], "e": w["e"],
                       "heard": " ".join(h["w"].strip() for h in inside)})
    if not swaps:
        return transcript, []
    segs = []
    for si, seg in enumerate(transcript["segments"]):
        if not any(key[0] == si for key in swaps):
            segs.append(seg)
            continue
        words = [x for wi, w in enumerate(seg["words"]) for x in swaps.get((si, wi), [w])]
        segs.append({**seg, "words": words, "text": " ".join(x["w"] for x in words)})
    n = sum(len(s["words"]) for s in segs)
    return {**transcript, "segments": segs, "n_words": n}, report


def fit_to_sound(transcript: dict[str, Any], levels: list[float], hop: float, db: float,
                 min_word: float, bridge: float = 0.15, min_gain: float = 0.3,
                 min_sound: float = 0.2) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """A word still longer than `min_word` s after hearing it again spans the word plus some
    other sound (a breath, a click, a half-started word): the aligner spread it over both.
    It moves to its longest stretch of sound (level above `db`, dips up to `bridge` s
    bridged), when that is at least `min_gain` s shorter and lasts `min_sound` s (a click
    is not a word; a voice under the level leaves the word as it is). IMG_6391: "03" over
    61.84-64.70 with a 0.3 s blip at 61.7 and the word at 64.05; the cut kept the blip, the
    script showed the word cut. Returns the transcript and what moved."""
    n = len(levels)
    gap = max(1, round(bridge / hop))
    moved = []
    segs = []
    for seg in transcript["segments"]:
        words = []
        for w in seg.get("words", []):
            s, e = float(w["s"]), float(w["e"])
            best: tuple[int, int] | None = None
            if e - s > min_word and n:
                k0, k1 = max(0, round(s / hop)), min(n - 1, round(e / hop))
                run: tuple[int, int] | None = None
                runs = []
                for k in range(k0, k1 + 1):
                    if levels[k] <= db:
                        continue
                    run = (run[0], k) if run and k - run[1] <= gap else (k, k)
                    if runs and runs[-1][0] == run[0]:
                        runs[-1] = run
                    else:
                        runs.append(run)
                if runs:
                    best = max(runs, key=lambda r: r[1] - r[0])
            if best is not None:
                a, b = max(s, round(best[0] * hop, 3)), min(e, round((best[1] + 1) * hop, 3))
                if b - a >= min_sound and (e - s) - (b - a) >= min_gain:
                    moved.append({"word": w["w"], "s": s, "e": e, "to": [a, b]})
                    w = {**w, "s": a, "e": b}
            words.append(w)
        segs.append({**seg, "words": words})
    if not moved:
        return transcript, []
    return {**transcript, "segments": segs}, moved
