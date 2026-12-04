"""Dead-air and filler removal. Produces the ordered list of kept source ranges."""

from __future__ import annotations

import math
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


def split_at_dips(words: list[dict[str, Any]], dropped: list[bool], levels: list[float],
                  hop: float, back: float = 0.25, fwd: float = 0.15,
                  min_gain: float = 6.0) -> tuple[list[dict[str, Any]], list[Interval]]:
    """Kept and dropped words that touch in whisper ("smooth|dan", "pinki|begini") have a
    guessed boundary, often 0.1-0.2 s off: cutting there clips the kept word or leaves the
    dropped word's onset. Move the boundary to the deepest audio dip near it, also back
    inside the earlier word's whisper span. Returns the words and the extra ranges to drop
    (the dropped word's part that whisper gave to the kept word)."""
    n = len(levels)
    out = [dict(w) for w in words]
    extra: list[Interval] = []
    for i in range(len(out) - 1):
        a, b = out[i], out[i + 1]
        if dropped[i] == dropped[i + 1] or b["s"] - a["e"] > 0.05:
            continue
        t0 = a["e"]
        lo = max(a["s"] + 0.6 * (a["e"] - a["s"]), t0 - back)
        hi = min(b["s"] + 0.6 * (b["e"] - b["s"]), t0 + fwd)
        bins = [k for k in range(int(lo / hop), int(hi / hop) + 1)
                if 0 <= k < n and lo <= (k + 0.5) * hop <= hi]
        k0 = min(n - 1, int(t0 / hop))
        if not bins or k0 < 0:
            continue
        best = min(bins, key=lambda k: (levels[k], abs((k + 0.5) * hop - t0)))
        if levels[best] > max(levels[max(0, k0 - 1)], levels[k0]) - min_gain:
            continue  # no real dip: keep whisper's guess
        t = round((best + 0.5) * hop, 3)
        if not dropped[i] and t < t0:  # the kept word ends earlier: drop its fake tail
            extra.append((t, t0))
        elif dropped[i] and t > t0:  # the kept word starts later: drop the dropped one's tail
            extra.append((t0, t))
        a["e"], b["s"] = t, t
    return out, extra


def snap_edges(keep: list[Interval], levels: list[float], hop: float, silence_db: float,
               speech: list[Interval], window: float = 0.15,
               min_gain: float = 3.0) -> list[Interval]:
    """Move every cut edge that sits in sound to the quietest point between words nearby.

    A take that runs straight into a dropped blooper ("lainnya|kalian") has no pause, so the
    cut lands in the middle of sound and clips the kept word. The edge moves up to `window`
    s towards the dropped side (or back to the kept word's end), preferring a truly quiet
    bin (< silence_db), else the lowest bin, if it is at least `min_gain` dB below the level
    at the edge. It never moves back inside a kept word (`speech`, merged word spans) and
    never crosses into the neighbouring kept piece."""
    n = len(levels)
    if not n or not keep:
        return list(keep)

    def lvl(k: int) -> float:
        return levels[min(n - 1, max(0, k))]

    def pick(t: float, lo: float, hi: float, end: bool) -> float:
        k = int(t / hop + 1e-6)
        if lvl(k if end else k - 1) < silence_db:
            return t  # the cut-away side is quiet: nothing bleeds in, nothing is clipped
        here = max(lvl(k - 1), lvl(k))
        k0, k1 = int(lo / hop + 1e-6), int(hi / hop - 1e-6)
        bins = [k for k in range(k0, k1 + 1) if 0 <= k < n and lo - 1e-6 <= k * hop < hi]
        if not bins:
            return t
        quiet = [k for k in bins if levels[k] < silence_db]
        best = (min(quiet, key=lambda k: abs((k + 0.5) * hop - t)) if quiet
                else min(bins, key=lambda k: (levels[k], abs((k + 0.5) * hop - t))))
        if levels[best] > here - min_gain:
            return t
        return round(min(hi, max(lo, (best + 0.5) * hop)), 3)

    out = [list(k) for k in keep]
    for i, (s, e) in enumerate(keep):
        prev_e = out[i - 1][1] if i > 0 else None
        nxt_s = keep[i + 1][0] if i + 1 < len(keep) else None
        if prev_e is not None or s > 0:  # start edge (cut before this piece)
            lo = max(s - window, (prev_e + hop) if prev_e is not None else 0.0)
            if any(ws < s < we for ws, we in speech):
                hi = s  # a kept word starts before the edge: only move earlier
            else:
                hi = min([s + window] + [ws for ws, _ in speech if s <= ws < e])
            out[i][0] = pick(s, lo, hi, False)
        if nxt_s is not None or e < n * hop - 1e-6:  # end edge (cut after this piece)
            hi = min(e + window, (nxt_s - hop) if nxt_s is not None else n * hop)
            if any(ws < e < we for ws, we in speech):
                lo = e  # a kept word continues past the edge: only move later
            else:
                lo = max([e - window, out[i][0] + hop]
                         + [we for _, we in speech if s < we <= e])
            out[i][1] = pick(e, lo, hi, True)
    return [(round(s, 3), round(e, 3)) for s, e in out]


def quiet_gaps(speech: list[Interval], levels: list[float], hop: float, db: float,
               min_len: float) -> list[Interval]:
    """Runs of at least `min_len` s between words where the level stays under `db`.
    ffmpeg's silence detection goes by sample peaks, so a glass clink or a tap on the table
    in a pause hides the whole pause from it; the 50 ms level does not."""
    out: list[Interval] = []
    for (_, a), (b, _) in zip(speech, speech[1:], strict=False):
        k, k1 = int(math.ceil(a / hop - 1e-6)), int(b / hop + 1e-6)
        start = None
        for i in range(k, min(k1, len(levels)) + 1):
            quiet = i < min(k1, len(levels)) and levels[i] < db
            if quiet and start is None:
                start = i
            elif not quiet and start is not None:
                if (i - start) * hop >= min_len:
                    out.append((start * hop, i * hop))
                start = None
    return out


def plan_trim(transcript: dict[str, Any], silences: list[Interval], duration: float,
              cfg: dict[str, Any], drops: list[Interval] | None = None,
              levels: list[float] | None = None, hop: float = 0.05,
              keeps: list[Interval] | None = None) -> dict[str, Any]:
    """drops: extra ranges to remove (retakes, stutters), cut even where words were heard.
    levels: optional dB per `hop` s (media.audio_levels); word edges then follow the audio
    instead of whisper's timestamps (keeps dragged-out endings, cuts stretched words), and
    cut edges that sit in sound move to the nearest quiet point between words.
    keeps: ranges forced back in after all cuts (the cut review un-clipping an edge)."""
    drops = merge(list(drops or []))
    words = all_words(transcript)
    dropped = [any(ds <= (w["s"] + w["e"]) / 2 <= de for ds, de in drops) for w in words]
    if levels:
        raw = words
        words = snap_to_audio(words, levels, hop, cfg.get("silence_db", -35.0),
                              cfg["min_silence"])
        # Whisper sometimes "hears" a last word over the silence after the closing line (a
        # repeated "Sekarang." while the speaker reaches to stop the recording). Trailing
        # words with no sound at all are not speech: drop them so that tail can be cut.
        db = cfg.get("silence_db", -35.0)

        def heard(w: dict[str, Any]) -> bool:
            a, b = int(w["s"] / hop), max(int(w["s"] / hop) + 1, int(round(w["e"] / hop)))
            return any(v > db for v in levels[a:b])

        last = max((i for i, w in enumerate(words) if heard(w)), default=len(words) - 1)
        # The retake checks took that phantom for a real retry and cut the closing it
        # "repeats" (a stutter repeat, a false start). With nothing real after it, the
        # closing is the last version said: put it back.
        if last + 1 < len(words) and dropped[last] \
                and _norm(words[last]["w"]) == _norm(words[last + 1]["w"]):
            def mid(i: int) -> float:
                return (raw[i]["s"] + raw[i]["e"]) / 2

            ds, de = next(d for d in drops if d[0] <= mid(last) <= d[1])
            k = last
            while k > 0 and dropped[k - 1] and ds <= mid(k - 1) <= de:
                k -= 1
            for i in range(k, last + 1):
                dropped[i] = False
            drops = subtract(drops, [(min(ds, words[k]["s"], raw[k]["s"]),
                                      max(de, words[last]["e"], raw[last]["e"]))])
        for i in range(last + 1, len(words)):
            if not dropped[i]:
                dropped[i] = True
                # leave the closing word its usual pad to fade out
                s0 = max(words[i]["s"], words[last]["e"] + cfg["pad"])
                if s0 < words[i]["e"]:
                    drops = merge(drops + [(s0, words[i]["e"])])
        # a drop ends just before the next kept word's whisper start: let it give way to the
        # word's real onset heard in the audio
        if not transcript.get("aligned"):  # aligned edges are already exact
            words, moved = split_at_dips(words, dropped, levels, hop)
            drops = merge(drops + moved)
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
    if levels:
        silences = list(silences) + quiet_gaps(speech_iv, levels, hop,
                                               cfg.get("silence_db", -35.0), cfg["min_silence"])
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
    if keeps:
        keep = merge(keep + [(max(0.0, s), min(duration, e)) for s, e in keeps])
    # Drop tiny islands that hold no real speech.
    def has_speech(s: float, e: float) -> bool:
        return any(ws < e and we > s for ws, we in speech_iv)

    keep = [(s, e) for s, e in keep if e - s >= cfg["min_segment"] or has_speech(s, e)]
    if keep and speech_iv:
        first = speech_iv[0][0]
        lead = max(0.0, first - pad - cfg["head_keep"])
        # nothing before the first word: not just the first piece (a click between two
        # silences left a piece of the speaker getting ready)
        keep = [(max(s, lead), e) for s, e in keep if e > lead]
        # ...but never before a put-back the user asked for
        tail = min(duration, max([speech_iv[-1][1] + pad] + [e for _, e in keeps or []]))
        keep = [(s, min(e, tail)) for s, e in keep if s < tail]
    if levels and keep and cfg["enabled"]:
        keep = snap_edges(keep, levels, hop, cfg.get("silence_db", -35.0), speech_iv)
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
