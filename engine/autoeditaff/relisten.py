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
Fit = Callable[[list[dict[str, Any]], float, float], float]  # words, start, end -> score


def _norm(text: str) -> str:
    return re.sub(r"[^\w]", "", text.lower())


def _same(a: str, b: str) -> bool:
    a, b = _norm(a), _norm(b)
    return bool(a and b) and (a == b or a.startswith(b) or b.startswith(a))


def _speech_runs(a: float, b: float, levels: list[float], hop: float, db: float,
                 bridge: float = 0.15, min_run: float = 0.25) -> list[tuple[float, float]]:
    """Where a-b has speech: level above `db`, dips up to `bridge` s bridged, at least
    `min_run` s long (a click or a breath is shorter)."""
    runs: list[list[int]] = []
    for k in range(max(0, round(a / hop)), min(len(levels), round(b / hop))):
        if levels[k] <= db:
            continue
        if runs and k - runs[-1][1] <= max(1, round(bridge / hop)):
            runs[-1][1] = k
        else:
            runs.append([k, k])
    return [(round(r[0] * hop, 3), round((r[1] + 1) * hop, 3)) for r in runs
            if (r[1] + 1 - r[0]) * hop >= min_run - 1e-6]


def _pause_in(s: float, e: float, levels: list[float], hop: float, db: float,
              min_pause: float) -> tuple[float, float] | None:
    """The longest pause inside s-e between two stretches of speech, when it lasts
    `min_pause` s. Looks a little past both ends: speech may start just there."""
    runs = _speech_runs(s - 0.3, e + 0.3, levels, hop, db)
    gaps = [(x[1], y[0]) for x, y in zip(runs, runs[1:], strict=False)]
    best = max(gaps, key=lambda g: g[1] - g[0], default=None)
    return best if best and best[1] - best[0] >= min_pause else None


def _mean_p(words: list[dict[str, Any]]) -> float:
    return sum(h.get("p", 1.0) for h in words) / len(words) if words else 0.0


def _sure(words: list[dict[str, Any]], min_p: float) -> bool:
    return bool(words) and _mean_p(words) >= min_p


def _both_tries(word: dict[str, Any], whole: list[dict[str, Any]], listen: Listen,
                pause: tuple[float, float], lo: float, hi: float, nxt: dict[str, Any] | None,
                cfg: dict[str, Any], fit: Fit | None) -> list[dict[str, Any]] | None:
    """The words over a pause when the stretched word was said on both sides of it ("Sebelum
    2026 | 1.5 s | Sebelum 2026 mau berakhir"): hearing it all at once, Whisper joins the two
    tries, so each side is heard on its own. None when the word is missing on either side.
    `whole` (what all of it sounded like) may have the first try better, for its context:
    `fit` decides."""
    before = listen(round(max(0.0, word["s"] - cfg["pad"]), 3),
                    round(min(pause[0] + EDGE, pause[1]), 3))
    after = listen(round(max(pause[0], pause[1] - EDGE), 3), round(word["e"] + cfg["pad"], 3))
    first = [h for h in before if (h["s"] + h["e"]) / 2 > lo and h["w"].strip()]
    again = [h for h in after if (h["s"] + h["e"]) / 2 < hi and h["w"].strip()]
    if again and nxt is not None and _same(again[-1]["w"], nxt["w"]) \
            and (again[-1]["s"] + again[-1]["e"]) / 2 > hi - EDGE:
        again = again[:-1]
    if not all(_sure(part, cfg["min_p"]) and any(_same(h["w"], word["w"]) for h in part)
               for part in (first, again)):
        return None
    joined = [h for h in whole if h["s"] < pause[0]]
    if fit and joined and fit(joined, lo, pause[0] + EDGE) > fit(first, lo, pause[0] + EDGE):
        first = joined
    return first + again


def _merged_tries(prev: dict[str, Any], word: dict[str, Any], nxt: dict[str, Any],
                  hearings: list[list[dict[str, Any]]], fit: Fit, min_p: float,
                  ) -> list[dict[str, Any]] | None:
    """The words between `prev` and `nxt` when Whisper joined two tries into one line and the
    stretched word was said in only one of them: "kalau misalnya sudah dipakai sudah tebel
    kelihatan | 0.9 s | Nah kalau sudah dipakai dan" came out as "kalau misalnya sudah dipakai
    dan". Each hearing of the spot is cut to what lies between the two neighbours, found by
    their text (the aligner's times are off here), and must hold the word itself and more.
    The one that fits the sound best wins, when it fits better than the word alone."""
    lo, hi = prev["s"] - 0.1, nxt["e"] + 0.15
    best, score = None, fit([prev, word, nxt], lo, hi)
    for heard in hearings:
        heard = [h for h in heard if _norm(h["w"])]
        start = [k for k, h in enumerate(heard)
                 if _same(h["w"], word["w"]) or (k and _same(heard[k - 1]["w"], prev["w"]))]
        off = {k: abs((h["s"] + h["e"]) / 2 - nxt["s"]) for k, h in enumerate(heard)
               if _same(h["w"], nxt["w"])}
        end = min(off, key=off.__getitem__, default=0)
        if not start or not end or off[end] > 2 * EDGE:
            continue
        part = heard[start[0]:end]
        if (len(part) < 2 or not _sure(part, min_p)
                or not any(_same(h["w"], word["w"]) for h in part)):
            continue
        got = fit([prev, *part, nxt], lo, hi)
        if got > score:
            best, score = part, got
    return best


def relisten(transcript: dict[str, Any], listen: Listen, cfg: dict[str, Any],
             levels: list[float] | None = None, hop: float = 0.05,
             db: float = -35.0, fit: Fit | None = None,
             ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Each word longer than `min_word` s is heard again (with `pad` s around it). The words
    heard between its neighbours replace it, when they are two or more, sure enough
    (`min_p` on average) and include the long word itself (Whisper makes up words over
    noise; a made-up phrase does not contain the word it was asked about). With `levels` (per
    `hop` s; sound is above `db`), the two sides of a pause inside the word are also heard on
    their own (_both_tries). Returns the transcript (unchanged when nothing was found) and what
    was replaced."""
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
        both = None
        pause = _pause_in(w["s"], w["e"], levels, hop, db, cfg.get("min_pause", 0.8)) \
            if levels else None
        if pause:
            nxt = flat[k + 1][2] if k + 1 < len(flat) else None
            both = _both_tries(w, inside, listen, pause, lo, hi, nxt, cfg, fit)
            inside = both or inside
        if (len(inside) < 2 or not any(_same(h["w"], w["w"]) for h in inside)
                or not _sure(inside, cfg["min_p"])):
            inside = []
            if fit and 0 < k < len(flat) - 1:
                prev, nxt = flat[k - 1][2], flat[k + 1][2]
                near = listen(round(max(0.0, prev["s"] - 0.25), 3), round(nxt["e"] + 0.1, 3))
                inside = _merged_tries(prev, w, nxt, [near, heard], fit,
                                       max(cfg["min_p"], 0.6)) or []
            if not inside:
                continue
        swaps[(si, wi)] = [{"w": h["w"].strip(), "s": h["s"], "e": h["e"], "p": h.get("p", 1.0),
                            "ws": h["s"], "we": h["e"]} for h in inside]
        report.append({"word": w["w"], "s": w["s"], "e": w["e"],
                       "heard": " ".join(h["w"].strip() for h in inside),
                       **({"both": True} if both else {})})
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


def _flat(transcript: dict[str, Any]) -> list[tuple[int, dict[str, Any]]]:
    return [(si, w) for si, seg in enumerate(transcript["segments"])
            for w in seg.get("words", [])]


def _rebuilt(transcript: dict[str, Any],
             flat: list[tuple[int, dict[str, Any]]]) -> dict[str, Any]:
    """The transcript with these words (segment, word); a segment left empty goes."""
    segs = []
    for si, seg in enumerate(transcript["segments"]):
        words = [w for k, w in flat if k == si]
        if words == seg.get("words", []):
            segs.append(seg)
        elif words:
            segs.append({**seg, "words": words, "text": " ".join(w["w"] for w in words)})
    return {**transcript, "segments": segs, "n_segments": len(segs),
            "n_words": sum(len(s.get("words", [])) for s in segs)}


def drop_echoes(transcript: dict[str, Any], sound: Any, listen: Listen, near: float = 0.2,
                far_score: float = -12.0,
                said_twice: list[tuple[float, float]] | None = None,
                only: list[tuple[float, float]] | None = None,
                ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """A word written twice in a row but said once: Whisper works in pieces and often writes
    the last word of one piece again at the start of the next ("banget | banget hasilnya";
    122 of 150 doubled words on our takes sat on such a seam). The cut then took the "first
    try", a piece of the one real word. One copy goes when the sound fits the single reading
    better (`sound.fit`) and Whisper, hearing the spot in one go, writes it at most once.
    Words with a pause of `near` s between them are two sounds, so most often two words:
    there the score must be clear (`far_score`) and Whisper must hear the one. The surer copy
    stays. `said_twice`: stretches where both tries were heard on their own. A doubled phrase
    is a real second try and stays.
    A drawn-out word cut on a seam ("ngaliiis" as "ngalis. | alis", IMG_6534) goes the same
    way: the next word is the end of this one (3+ letters), starts where it stops, the sound
    fits the one word better and Whisper, hearing the spot in one go, writes the whole word
    and not the piece. The whole word stays and keeps the piece's time.
    `only`: check just the pairs with a word Whisper heard (ws-we, else s-e) in one of these
    stretches (the holes fill_holes wrote words into)."""
    flat = _flat(transcript)

    def heard_in(x: dict[str, Any]) -> bool:
        s, e = x.get("ws", x["s"]), x.get("we", x["e"])
        return any(s < y and e > z for z, y in only or [])

    report = []
    i = 0
    while i + 1 < len(flat):
        a, b = flat[i][1], flat[i + 1][1]
        key, piece = _norm(a["w"]), _norm(b["w"])
        i += 1
        split = (key != piece and len(piece) >= 3 and key.endswith(piece)
                 and b["s"] - a["e"] < 0.05)
        if (not key or (key != piece and not split) or b["w"].startswith("-")
                or any(a["e"] > x and b["s"] < y for x, y in said_twice or [])
                or (only is not None and not (heard_in(a) or heard_in(b)))):
            continue
        pre = [w for _, w in flat[max(0, i - 4):i - 1]]
        post = [w for _, w in flat[i + 1:i + 4]]
        lo = max(0.0, (pre or [a])[0]["s"] - 0.1)
        hi = (post or [b])[-1]["e"] + 0.15
        gain = sound.fit([*pre, a, b, *post], lo, hi) - sound.fit([*pre, a, *post], lo, hi)
        apart = b["s"] - a["e"] >= near
        if gain >= (far_score if apart else 0.0):
            continue
        heard = listen(round(max(0.0, a["s"] - 2.5), 3), round(b["e"] + 2.5, 3))

        here = [_norm(h["w"]) for h in heard if a["s"] - 0.5 < (h["s"] + h["e"]) / 2 < b["e"] + 0.5]

        def times(k: str, here: list[str] = here) -> int:
            return here.count(k)

        if split:
            if times(piece) or not times(key):
                continue
            report.append({"text": b["w"], "s": a["s"], "e": b["e"]})
            flat[i - 1] = (flat[i - 1][0], {**a, "e": b["e"]})
            del flat[i]
            i -= 1
            continue
        n = times(key)
        if n > 1 or (n == 0 and (apart or gain > far_score)):
            continue
        weaker = i - 1 if a.get("p", 1.0) < b.get("p", 1.0) else i
        report.append({"text": flat[weaker][1]["w"], "s": a["s"], "e": b["e"]})
        del flat[weaker]
        i -= 1  # the copy that stays may be doubled once more
    return (_rebuilt(transcript, flat), report) if report else (transcript, [])


# What Whisper writes over music, clicks and breaths in Indonesian: never said in a take
# a greeting Whisper writes over a pause ("Hai" after a drawn-out "kokooh", IMG_6534;
# "gold. | Hai | dan dapat", IMG_6515) is stock too: alone, it is no word for the takes
STOCK = ("terima kasih telah menonton", "terima kasih sudah menonton", "terima kasih",
         "selamat menikmati", "sampai jumpa", "jangan lupa like share dan subscribe",
         "jangan lupa subscribe", "hai", "halo")


def _without_stock(heard: list[dict[str, Any]]) -> list[dict[str, Any]]:
    keys = [_norm(h["w"]) for h in heard]
    gone: set[int] = set()
    for phrase in (p.split() for p in STOCK):
        for k in range(len(keys) - len(phrase) + 1):
            if keys[k:k + len(phrase)] == phrase:
                gone |= set(range(k, k + len(phrase)))
    return [h for k, h in enumerate(heard) if k not in gone]


# a hum has no letters for the second ear to hear, but it was made: "hmm", "em", "eh"
_HUM = re.compile(r"^(h*m+|e+[hm]*|a+h+|u+h+)$")


def drop_ghosts(transcript: dict[str, Any], levels: list[float], hop: float, db: float,
                max_p: float = 0.3, max_loud: float = 0.15, min_len: float = 0.3,
                ear: Callable[[float, float], int | None] | None = None,
                ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Words Whisper made up: suspects are words it is unsure of (p < `max_p`) and that last
    `min_len` s or longer (the 1.3 s "Hai" at 5 % that starts a piece after a drawn-out
    "kokooh", IMG_6534), and stock phrases (STOCK: a closing "Terima kasih."). A suspect goes
    when there is (next to) no sound in it (at most `max_loud` of its levels at or above
    `db`: a ghost often starts on the last bit of the word before it), or, over noise, when
    the second `ear` hears no letter in it (letters heard in a-b s, None: cannot tell).
    The level misses soft speech, so a word Whisper is sure of is never a suspect, nor is a
    short one (a soft "tuh" reads as silence too); a hum has no letters, so the ear is not
    asked about one."""
    flat = _flat(transcript)
    n = len(levels)

    def silent(x: dict[str, Any]) -> bool:
        a = min(n, max(0, int(x["s"] / hop)))
        b = min(n, max(a + 1, int(-(-x["e"] // hop))))
        span = levels[a:b]
        return bool(span) and sum(v >= db for v in span) <= max_loud * len(span)

    def unheard(a: float, b: float) -> bool:
        return ear is not None and b - a > 0.08 and ear(a + 0.04, b - 0.04) == 0

    keys = [_norm(x["w"]) for _, x in flat]
    quiet = [silent(x) for _, x in flat]
    gone = {k for k, (_, x) in enumerate(flat)
            if x.get("p", 1.0) < max_p and x["e"] - x["s"] >= min_len
            and (quiet[k] or (not _HUM.match(keys[k]) and unheard(x["s"], x["e"])))}
    for phrase in (p.split() for p in STOCK):
        for k in range(len(keys) - len(phrase) + 1):
            m = len(phrase)
            if keys[k:k + m] == phrase and not gone >= set(range(k, k + m)) and (
                    all(quiet[k:k + m]) or unheard(flat[k][1]["s"], flat[k + m - 1][1]["e"])):
                gone |= set(range(k, k + m))
    if not gone:
        return transcript, []
    report: list[dict[str, Any]] = []
    for k in sorted(gone):  # neighbouring ghosts are one report: "Terima kasih."
        x = flat[k][1]
        if report and k - 1 in gone:
            report[-1] = {**report[-1], "text": f"{report[-1]['text']} {x['w']}", "e": x["e"]}
        else:
            report.append({"text": x["w"], "s": x["s"], "e": x["e"]})
    return _rebuilt(transcript, [f for k, f in enumerate(flat) if k not in gone]), report


def _holes(flat: list[tuple[int, dict[str, Any]]], levels: list[float], hop: float, db: float,
           min_hole: float, margin: float = 0.1) -> list[tuple[float, float]]:
    """Stretches of speech no word covers (a word counts `margin` s wider on both sides)."""
    out = []
    for a, b in _speech_runs(0.0, len(levels) * hop, levels, hop, db):
        t = a
        for _, w in flat:
            if w["e"] + margin <= a or w["s"] - margin >= b:
                continue
            if w["s"] - margin - t >= min_hole:
                out.append((t, round(w["s"] - margin, 3)))
            t = max(t, round(w["e"] + margin, 3))
        if b - t >= min_hole:
            out.append((t, b))
    return out


def fill_holes(transcript: dict[str, Any], listen: Listen, levels: list[float], hop: float,
               db: float, min_hole: float = 0.3, min_p: float = 0.6, sure_p: float = 0.8,
               near_words: int = 6) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Speech without any word in the transcript (a short first try, "Ini nomor 02" between
    two long pauses) is heard again and written down, so the review shows it and the cut
    rules see it. Whisper invents words over noise, so what it hears there must be no stock
    phrase (STOCK) and sure: `sure_p` on average, or `min_p` when one of the words comes
    again within `near_words` words (a retry)."""
    flat = _flat(transcript)
    report = []
    for a, b in _holes(flat, levels, hop, db, min_hole):
        at = sum((w["s"] + w["e"]) / 2 < (a + b) / 2 for _, w in flat)
        around = [_norm(w["w"]) for _, w in flat[max(0, at - near_words):at + near_words]]
        best: list[dict[str, Any]] = []
        for pad in (1.5, 0.3):
            heard = _without_stock(listen(round(max(0.0, a - pad), 3), round(b + pad, 3)))
            inside = [h for h in heard
                      if a - 0.1 <= (h["s"] + h["e"]) / 2 <= b + 0.1 and _norm(h["w"])]
            retry = any(_norm(h["w"]) in around for h in inside)
            if _sure(inside, min_p if retry else sure_p) and not _sure(best, _mean_p(inside)):
                best = inside
        if not best:
            continue
        # "cewek-salah" heard in one go: the found word stands on its own
        best = [{**best[0], "w": best[0]["w"].strip().lstrip("-")}, *best[1:]]
        seg = flat[at - 1][0] if at else (flat[0][0] if flat else 0)
        flat[at:at] = [(seg, {"w": h["w"].strip(), "s": h["s"], "e": h["e"],
                              "p": h.get("p", 1.0), "ws": h["s"], "we": h["e"]}) for h in best]
        report.append({"s": a, "e": b, "heard": " ".join(h["w"].strip() for h in best)})
    if not report or not transcript["segments"]:
        return transcript, []
    return _rebuilt(transcript, flat), report
