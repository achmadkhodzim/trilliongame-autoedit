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


def snap_to_audio(words: list[dict[str, Any]], levels: list[float], hop: float,
                  silence_db: float, min_quiet: float = 0.45, max_ext: float = 1.0,
                  max_lead: float = 0.4) -> list[dict[str, Any]]:
    """Fit whisper word edges to the audio level (dB per `hop` s, see media.audio_levels).

    - A word that is heard and then followed by >= min_quiet of quiet before its whisper
      end ends where the quiet starts ("bisa" stretched over a 1.5 s pause).
    - A word end inside sound is pushed forward while the sound lasts (a dragged-out
      "ajaaa"), at most max_ext, never past the next word's start; dips < 0.15 s bridge.
    - A word start is pulled back while there is sound right before it (max_lead), never
      before the previous word's end (whisper often starts a word late after a pause)."""
    n = len(levels)
    if not n or not words:
        return words
    loud = [v > silence_db for v in levels]
    q = max(1, round(min_quiet / hop))
    dip = 3

    def k_of(t: float) -> int:
        return min(n, max(0, int(round(t / hop))))

    def quiet_run(k: int) -> int:
        r = k
        while r < n and not loud[r]:
            r += 1
        return r - k

    out: list[dict[str, Any]] = []
    for i, w in enumerate(words):
        s, e = float(w["s"]), float(w["e"])
        nxt = float(words[i + 1]["s"]) if i + 1 < len(words) else n * hop
        prev_e = float(out[-1]["e"]) if out else 0.0
        k, heard = k_of(s), False
        while k < k_of(e):
            if loud[k]:
                heard, k = True, k + 1
                continue
            r = quiet_run(k)
            if heard and r >= q:
                e = max(s + hop, k * hop)
                break
            k += max(1, r)
        limit = min(nxt, e + max_ext)
        end, k = e, k_of(e)
        while k < n and k * hop < limit:
            if loud[k]:
                end, k = (k + 1) * hop, k + 1
                continue
            r = quiet_run(k)
            if r >= dip:
                break
            k += r
        e = max(e, min(end, limit))
        st, k = s, k_of(s) - 1
        lead = max(prev_e, s - max_lead)
        while k >= 0 and k * hop >= lead - 1e-9 and loud[k]:
            st, k = k * hop, k - 1
        out.append({**w, "s": round(st, 3), "e": round(max(e, st + hop), 3)})
    return out


def plan_trim(transcript: dict[str, Any], silences: list[Interval], duration: float,
              cfg: dict[str, Any], drops: list[Interval] | None = None,
              levels: list[float] | None = None, hop: float = 0.05) -> dict[str, Any]:
    """drops: extra ranges to remove (retakes, stutters), cut even where words were heard.
    levels: optional dB per `hop` s (media.audio_levels); word edges then follow the audio
    instead of whisper's timestamps (keeps dragged-out endings, cuts stretched words)."""
    drops = merge(list(drops or []))
    words = all_words(transcript)
    dropped = [any(ds <= (w["s"] + w["e"]) / 2 <= de for ds, de in drops) for w in words]
    if levels:
        words = snap_to_audio(words, levels, hop, cfg.get("silence_db", -35.0),
                              cfg["min_silence"])
        # a drop ends just before the next kept word's whisper start: let it give way to the
        # word's real onset heard in the audio
        drops = subtract(drops, merge([(w["s"], w["e"])
                                       for w, d in zip(words, dropped, strict=True) if not d]))
    fillers = {_norm(f) for f in cfg["fillers"]}
    filler_re = re.compile(cfg.get("filler_regex") or r"^$")
    filler_iv: list[Interval] = []
    speech_iv: list[Interval] = []
    for w, d in zip(words, dropped, strict=True):
        n = _norm(w["w"])
        if cfg["remove_fillers"] and n and (n in fillers or filler_re.match(n)):
            filler_iv.append((w["s"], w["e"]))
        elif not d:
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
