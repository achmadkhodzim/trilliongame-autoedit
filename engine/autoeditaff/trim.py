"""Dead-air and filler removal. Produces the ordered list of kept source ranges."""

from __future__ import annotations

import re
from typing import Any

Interval = tuple[float, float]


def _norm(word: str) -> str:
    return re.sub(r"[^a-z]", "", word.lower())


def merge(iv: list[Interval], gap: float = 0.0) -> list[Interval]:
    out: list[Interval] = []
    for s, e in sorted(iv):
        if e <= s:
            continue
        if out and s <= out[-1][1] + gap:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out


def subtract(a: list[Interval], b: list[Interval]) -> list[Interval]:
    """a minus b (both sorted, merged)."""
    out: list[Interval] = []
    for s, e in a:
        cur = s
        for bs, be in b:
            if be <= cur or bs >= e:
                continue
            if bs > cur:
                out.append((cur, bs))
            cur = max(cur, be)
        if cur < e:
            out.append((cur, e))
    return out


def all_words(transcript: dict[str, Any]) -> list[dict[str, Any]]:
    """Flat word list. Whisper splits Indonesian reduplication ("manis -manis");
    a word starting with '-' is glued back onto the previous one ("manis-manis")."""
    out: list[dict[str, Any]] = []
    for seg in transcript["segments"]:
        for w in seg["words"]:
            if out and w["w"].startswith("-") and len(w["w"]) > 1:
                prev = out[-1]
                out[-1] = {**prev, "w": prev["w"] + w["w"], "e": w["e"]}
            else:
                out.append(w)
    # Whisper stretches a word over the pause after it ("bisa" lasting 1.9 s). Clip to a
    # plausible spoken length so pauses can be cut and highlights don't linger.
    for i, w in enumerate(out):
        limit = w["s"] + max(0.6, 0.09 * len(w["w"]) + 0.25)
        if w["e"] > limit:
            out[i] = {**w, "e": round(limit, 3)}
    return out


def plan_trim(transcript: dict[str, Any], silences: list[Interval], duration: float,
              cfg: dict[str, Any], drops: list[Interval] | None = None) -> dict[str, Any]:
    """drops: extra ranges to remove (retakes, stutters), cut even where words were heard."""
    drops = merge(list(drops or []))
    words = all_words(transcript)
    fillers = {_norm(f) for f in cfg["fillers"]}
    filler_re = re.compile(cfg.get("filler_regex") or r"^$")
    filler_iv: list[Interval] = []
    speech_iv: list[Interval] = []
    for w in words:
        n = _norm(w["w"])
        if cfg["remove_fillers"] and n and (n in fillers or filler_re.match(n)):
            filler_iv.append((w["s"], w["e"]))
        elif not any(ds <= (w["s"] + w["e"]) / 2 <= de for ds, de in drops):
            speech_iv.append((w["s"], w["e"]))
    speech_iv = merge(speech_iv)
    # Never cut where whisper heard a real word, even if the level is low.
    sil = subtract(merge(silences), speech_iv)
    sil = [(s, e) for s, e in sil if e - s >= cfg["min_silence"]]
    # Long stretches with sound but no transcribed words are usually mumbling, handling
    # the product off-mic, or bloopers whisper skipped (CapCut reference cut a 6.7 s one).
    gap_max = cfg.get("max_wordless_gap")
    if gap_max:
        sil = merge(sil + [(a[1], b[0]) for a, b in zip(speech_iv, speech_iv[1:], strict=False)
                           if b[0] - a[1] > gap_max])
    fill = subtract(merge(filler_iv), speech_iv)
    cuts = merge(sil + fill + drops)

    keep = subtract([(0.0, duration)], cuts) if cfg["enabled"] else [(0.0, duration)]
    pad = cfg["pad"]
    padded: list[Interval] = []
    for s, e in keep:
        s2 = max(0.0, s - pad) if s > 0 else s
        e2 = min(duration, e + pad) if e < duration else e
        padded.append((s2, e2))
    keep = subtract(merge(padded, gap=0.05), drops)  # padding must not reopen a drop
    # Drop tiny islands that hold no real speech.
    def has_speech(s: float, e: float) -> bool:
        return any(ws < e and we > s for ws, we in speech_iv)

    keep = [(s, e) for s, e in keep if e - s >= cfg["min_segment"] or has_speech(s, e)]
    if keep and speech_iv:
        first = speech_iv[0][0]
        lead = max(0.0, first - pad - cfg["head_keep"])
        if keep[0][0] < lead:
            keep[0] = (lead, keep[0][1])
        tail = min(duration, speech_iv[-1][1] + pad)
        keep = [(s, min(e, tail)) for s, e in keep if s < tail]
    keep = [(round(s, 3), round(e, 3)) for s, e in keep if e - s > 0.05]
    kept = sum(e - s for s, e in keep)
    return {
        "duration_in": round(duration, 3),
        "duration_kept": round(kept, 3),
        "removed": round(duration - kept, 3),
        "n_silences_cut": len(sil),
        "n_fillers_cut": len(fill),
        "n_retake_cuts": len(drops),
        "retake_sec": round(sum(e - s for s, e in drops), 3),
        "silences": [(round(s, 3), round(e, 3)) for s, e in sil],
        "fillers": [(round(s, 3), round(e, 3)) for s, e in fill],
        "keep": keep,
    }
