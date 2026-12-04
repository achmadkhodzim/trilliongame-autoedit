"""Cut review: listen back to the cut before rendering and fix what a viewer would hear.

1. Audio-only preview of the EDL's main segments (kept source ranges, concatenated).
2. Re-transcribe it (same whisper settings) and map every heard word back to source time.
3. Edge checks: at each cut, a kept word heard shortened ("lainny"), not heard at all, or
   heard running across the cut ("spray|nya") is a clipped edge.
4. LLM review of the heard transcript with the cuts marked: dangling words, leftover wrong
   takes, repeats, nonsense joins. Every issue is vetted (guardrails below).
5. Fixes, applied once: extra drops on whole words next to a cut, and edge moves to the
   nearest quiet point. The caller re-plans trim/EDL with them.

Guardrails: the LLM may only drop heard words within `near_words` of a cut, never inside
the hook, at most `max_remove_sec` in total, and each issue must name words that were heard.
"""

from __future__ import annotations

import difflib
import re
import wave
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

from .llm import LLMError
from .trim import Interval, all_words, merge

KINDS = ["dangling", "wrong_take", "repeat", "nonsense"]


def _n(w: str) -> str:
    return re.sub(r"[\W_]", "", w.lower())


# ---------------------------------------------------------------- preview + mapping

def kept_ranges(edl: dict[str, Any]) -> list[Interval]:
    """Source ranges of the main segments, contiguous pieces merged (a split is not a cut)."""
    out: list[Interval] = []
    for seg in edl["segments"]:
        if seg["role"] != "main":
            continue
        s, e = float(seg["src"][0]), float(seg["src"][1])
        if out and abs(out[-1][1] - s) < 1e-3:
            out[-1] = (out[-1][0], e)
        else:
            out.append((s, e))
    return out


def offsets(ranges: list[Interval]) -> list[float]:
    """Preview (output) start time of each range."""
    out, t = [], 0.0
    for s, e in ranges:
        out.append(t)
        t += e - s
    return out


def write_preview(src_wav: Path, ranges: list[Interval], out_wav: Path,
                  fade_in: float = 0.01, fade_out: float = 0.015) -> float:
    """Concatenate the kept ranges of a mono PCM16 wav, with the render's tiny fades."""
    with wave.open(str(src_wav), "rb") as w:
        sr, ch, sw = w.getframerate(), w.getnchannels(), w.getsampwidth()
        x = np.frombuffer(w.readframes(w.getnframes()), np.int16)
    if ch != 1 or sw != 2:
        raise ValueError("expected mono 16-bit wav")
    parts = []
    for s, e in ranges:
        p = x[int(round(s * sr)):int(round(e * sr))].astype(np.float32)
        a, b = min(len(p), int(fade_in * sr)), min(len(p), int(fade_out * sr))
        if a:
            p[:a] *= np.linspace(0.0, 1.0, a, endpoint=False)
        if b:
            p[len(p) - b:] *= np.linspace(1.0, 0.0, b)
        parts.append(p)
    y = np.concatenate(parts) if parts else np.zeros(0, np.float32)
    with wave.open(str(out_wav), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(np.clip(y, -32768, 32767).astype(np.int16).tobytes())
    return round(len(y) / sr, 3)


def map_heard(heard: list[dict[str, Any]], ranges: list[Interval],
              slack: float = 0.05) -> list[dict[str, Any]]:
    """Place heard preview words on the source timeline. `seg` is the kept range holding the
    word's middle; `split` is the cut index a word runs across (both sides heard)."""
    offs = offsets(ranges)
    out = []
    for i, w in enumerate(heard):
        s, e = float(w["s"]), float(w["e"])
        mid = (s + e) / 2
        k = max([j for j, o in enumerate(offs) if o <= mid + 1e-9] or [0])
        o, (rs, re_) = offs[k], ranges[k]
        split = None
        if k > 0 and s < o - slack:
            split = k - 1
        elif k + 1 < len(ranges) and e > offs[k + 1] + slack:
            split = k
        out.append({"i": i, "w": w["w"], "s": round(s, 3), "e": round(e, 3), "seg": k,
                    "src_s": round(rs + min(max(0.0, s - o), re_ - rs), 3),
                    "src_e": round(rs + min(max(0.0, e - o), re_ - rs), 3), "split": split})
    return out


def near_cuts(mapped: list[dict[str, Any]], n_ranges: int, n: int = 2) -> dict[int, list[int]]:
    """Heard word index -> cuts it is within `n` words of. Cut k joins range k and k+1."""
    near: dict[int, list[int]] = {}
    for k in range(n_ranges - 1):
        before = [m["i"] for m in mapped if m["seg"] <= k][-n:]
        after = [m["i"] for m in mapped if m["seg"] >= k + 1][:n]
        for i in before + after:
            near.setdefault(i, []).append(k)
    return near


def intended_words(transcript: dict[str, Any], ranges: list[Interval]) -> list[dict[str, Any]]:
    """Source words we meant to keep (middle inside a kept range), with their range index."""
    out = []
    for w in all_words(transcript):
        mid = (w["s"] + w["e"]) / 2
        for k, (s, e) in enumerate(ranges):
            if s <= mid < e:
                out.append({**w, "seg": k})
                break
    return out


# ---------------------------------------------------------------- edge checks + fixes

def quiet_point(t: float, levels: list[float], hop: float, silence_db: float,
                forward: bool, max_move: float) -> float | None:
    """Nearest quiet bin beyond `t` (forward or backward, at most max_move): its middle."""
    n = len(levels)
    k = int(t / hop + 1e-6) if forward else int((t - 1e-6) / hop)
    steps = int(round(max_move / hop))
    for d in range(steps + 1):
        j = k + d if forward else k - d
        if not 0 <= j < n:
            break
        if levels[j] < silence_db:
            return round((j + 0.5) * hop, 3)
    return None


def edge_checks(mapped: list[dict[str, Any]], intended: list[dict[str, Any]],
                ranges: list[Interval], levels: list[float] | None = None, hop: float = 0.05,
                silence_db: float = -35.0, max_move: float = 0.3,
                src_words: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """Clipped / missing / split kept words at each cut, each with the edge move that fixes
    it (`keep`: a source range to force back in), or none when no quiet point is near.
    src_words: all source words; a fix never re-opens a word the plan dropped on purpose."""
    issues: list[dict[str, Any]] = []
    for k in range(len(ranges) - 1):
        for side, seg in (("end", k), ("start", k + 1)):
            words = [w for w in intended if w["seg"] == seg]
            if not words:
                continue
            w = words[-1] if side == "end" else words[0]
            edge = ranges[k][1] if side == "end" else ranges[k + 1][0]
            need = 0.25 * max(0.01, w["e"] - w["s"])
            hits = [m for m in mapped if (m["seg"] == seg or m["split"] == k)
                    and min(m["src_e"], w["e"]) - max(m["src_s"], w["s"]) > need]
            wn = _n(w["w"])
            issue: dict[str, Any] | None = None
            if not hits:
                issue = {"kind": "missing", "heard": None}
            else:
                h = min(hits, key=lambda m: abs((m["src_s"] + m["src_e"]) / 2
                                                - (w["s"] + w["e"]) / 2))
                hn = _n(h["w"])
                if h["split"] == k and len(hn) >= 2:
                    issue = {"kind": "split", "heard": h["w"], "i": h["i"]}
                elif hn != wn and 0 < len(hn) < len(wn) and (
                        wn.startswith(hn) if side == "end" else wn.endswith(hn)):
                    issue = {"kind": "clipped", "heard": h["w"], "i": h["i"]}
            if not issue:
                continue
            issue.update(cut=k, side=side, word=w["w"], src=[w["s"], w["e"]], edge=edge,
                         keep=None)
            if issue["kind"] == "split":
                gap = (ranges[k][1], ranges[k + 1][0])
                # a stutter / retake word inside the pause stays cut ("sekali | jadi | jadi")
                inside = [x for x in src_words or []
                          if gap[0] < (x["s"] + x["e"]) / 2 < gap[1]]
                if inside:
                    hi = min(x["s"] for x in inside)
                    gap = (gap[0], hi) if hi - gap[0] > 0.01 else (gap[0], gap[0])
                if gap[1] - gap[0] <= 0.01:
                    issue["fix"] = "none: the pause holds a word the plan dropped"
                elif gap[1] - gap[0] <= 1.0:
                    issue["keep"] = [round(gap[0], 3), round(gap[1], 3)]
                    issue["fix"] = "keep the pause inside the word"
                else:
                    issue["fix"] = "none: the pause across the cut is too long to keep"
            elif issue["kind"] == "missing" and (w["e"] <= edge - 0.05 if side == "end"
                                                 else w["s"] >= edge + 0.05):
                continue  # fully inside the kept audio: whisper just did not hear it
            elif levels:
                fwd = side == "end"
                # past the whisper edge of the word, then on to the next quiet point
                start = max(edge, w["e"]) if fwd else min(edge, w["s"])
                q = quiet_point(start, levels, hop, silence_db, fwd, max_move)
                if q is not None and abs(q - edge) <= max_move + 0.3:
                    lo, hi = (edge, q) if fwd else (q, edge)
                    other = ranges[k + 1][0] if fwd else ranges[k][1]
                    if hi - lo > 0.01 and (q < other if fwd else q > other):
                        issue["keep"] = [round(lo, 3), round(hi, 3)]
                        issue["fix"] = "move the cut to the next quiet point"
            if issue["keep"] is None:
                issue.setdefault("fix", "none: no quiet point nearby")
            issues.append(issue)
    return issues


# ---------------------------------------------------------------- LLM review

SYSTEM = ("Kamu editor video affiliate TikTok/Shopee berbahasa Indonesia. Kamu memeriksa "
          "hasil potongan video satu take sebelum dirender. Jawab hanya dalam JSON.")

PROMPT = """Produk: {product}
Di bawah ini transkrip HASIL POTONGAN: yang benar-benar terdengar setelah video diedit.
Setiap kata bernomor [n]. Tanda || menandai titik potong (bagian sebelum dan sesudahnya
disambung langsung).

Periksa sambungan di daftar bawah, terutama yang bertanda (!). Untuk tiap sambungan (!),
baca kalimatnya seperti penonton: kalau kata yang dicurigai adalah sisa kalimat yang
ditinggalkan (kata sambung atau awal kalimat yang tidak dilanjutkan, potongan pendek yang
tidak nyambung), laporkan dan buang. Kata tepat sesudah potongan pendek yang ikut tidak
nyambung boleh ikut dibuang. Kalau kalimatnya tetap enak didengar, jangan laporkan.
Jenis masalah:
- dangling: kata menggantung / sisa kalimat yang sudah dibuang.
- wrong_take: sisa percobaan yang salah/ditinggalkan, padahal versi benarnya ada.
- repeat: kata/frasa yang terdengar dua kali karena sambungan ("ini. ini").
- nonsense: sambungan yang membuat kalimat tidak masuk akal.
Contoh: "harganya murah banget [20]terus || [21]jadi [22]teksturnya ringan" -> buang [20]
("terus" menggantung). "[51]cocok [52]buat || [53]yang [54]botolnya || [55]wanginya
[56]tahan [57]lama" -> buang [52] [53] [54] (sisa kalimat yang ditinggalkan).
Aturan:
- Hanya kata yang berjarak paling jauh 2 kata dari tanda || boleh dibuang.
- Sebutkan nomor kata yang harus DIBUANG di "words" dan tulis persis kata-kata itu di "text".
- Jangan buang kata yang membawa informasi penting (nama produk, harga, manfaat, ajakan).
- Kalau sambungan sudah terdengar wajar, jangan laporkan.

Transkrip lengkap:
{text}

Daftar sambungan:
{joins}
"""

SCHEMA = {"type": "object", "properties": {"issues": {"type": "array", "items": {
    "type": "object", "properties": {
        "kind": {"type": "string", "enum": KINDS},
        "words": {"type": "array", "items": {"type": "integer"}},
        "text": {"type": "string"},
        "reason": {"type": "string"}},
    "required": ["kind", "words", "text", "reason"]}}}, "required": ["issues"]}


def heard_text(mapped: list[dict[str, Any]], numbered: bool = True) -> str:
    parts: list[str] = []
    for j, m in enumerate(mapped):
        if j and m["seg"] != mapped[j - 1]["seg"]:
            parts.append("||")
        parts.append(f"[{m['i']}]{m['w']}" if numbered else m["w"])
    return " ".join(parts)


def join_lines(mapped: list[dict[str, Any]], n_ranges: int, ev: dict[int, str],
               ctx: int = 6) -> str:
    """One line per cut: `ctx` heard words each side. Joins with leftover evidence (see
    `evidence`) are marked (!) with the suspected words, so a small model looks there."""
    lines = []
    for k in range(n_ranges - 1):
        before = [m for m in mapped if m["seg"] <= k][-ctx:]
        after = [m for m in mapped if m["seg"] >= k + 1][:ctx]
        if not before or not after:
            continue
        sus = [m for m in before[-2:] + after[:2] if m["i"] in ev]
        mark = ""
        if sus:
            why = ("kalimat terputus di titik potong"
                   if any(ev[m["i"]] == "hanging" for m in sus)
                   else "potongan sangat pendek di antara dua titik potong")
            mark = (f"  (!) dicurigai: {' '.join(f'[{m['i']}]{m['w']}' for m in sus)}"
                    f" - {why}")
        lines.append(f"{len(lines) + 1}. {heard_text(before + after)}{mark}")
    return "\n".join(lines) or "-"


_PUNCT = re.compile(r"[.,!?]$")


# Words that cannot end a sentence: left before a cut, the sentence was abandoned there.
_CONNECT = {"kalau", "kalo", "yang", "dan", "terus", "trus", "tapi", "karena", "karna",
            "soalnya", "sama", "atau", "buat", "untuk", "dari", "di", "ke", "dengan", "kayak",
            "misalnya", "misal", "biar", "supaya", "pas", "waktu", "makanya", "apalagi"}


def evidence(mapped: list[dict[str, Any]], n_ranges: int,
             intended: list[dict[str, Any]] | None = None) -> dict[int, str]:
    """Heard words the transcript itself marks as leftovers (an 8B model over-cuts, so an LLM
    drop needs one of these, like retakes.py):
    `hanging`: a connector ending a piece with no punctuation ("testernya ini kalau ||");
    `fragment`: a piece of at most 2 heard words between two cuts ("|| yang ||");
    `orphan`: a word at a piece edge with no kept source word behind it: the tail of a
    word cut elsewhere ("|| spray|nya" heard as "spraynya" before "bener-bener")."""
    ev: dict[int, str] = {}
    for k in range(n_ranges):
        piece = [m for m in mapped if m["seg"] == k]
        if not piece:
            continue
        if 0 < k < n_ranges - 1 and len(piece) <= 2:
            for m in piece:
                ev[m["i"]] = "fragment"
        last = piece[-1]
        if k < n_ranges - 1 and not _PUNCT.search(last["w"]) and _n(last["w"]) in _CONNECT:
            ev.setdefault(last["i"], "hanging")
        if intended is not None:
            for m in {piece[0]["i"]: piece[0], last["i"]: last}.values():
                if (n_ranges > 1 and m["i"] not in ev
                        and not any(min(m["src_e"], w["e"]) - max(m["src_s"], w["s"]) > 0.02
                                    for w in intended)):
                    ev[m["i"]] = "orphan"
    return ev


def rule_issues(mapped: list[dict[str, Any]], ev: dict[int, str]) -> list[dict[str, Any]]:
    """Strong pattern, applied without the LLM (it misses it about half the time): a
    sentence breaks off on a connector right before a fragment piece between two cuts
    ("testernya ini kalau || yang || spraynya bener-bener"): both are leftovers."""
    out = []
    for m in mapped:
        i = m["i"]
        if ev.get(i) != "hanging":
            continue
        frag = [x["i"] for x in mapped
                if x["seg"] == m["seg"] + 1 and ev.get(x["i"]) == "fragment"]
        if frag:
            idx = [i, *frag]
            out.append({"kind": "dangling", "words": idx,
                        "text": " ".join(mapped[j]["w"] for j in idx),
                        "reason": "rule: sentence breaks off on a connector, then a short "
                                  "fragment between two cuts"})
    return out


def vet_issues(issues: list[dict[str, Any]], mapped: list[dict[str, Any]],
               near: dict[int, list[int]], hook: Interval | None, max_remove: float,
               used: float = 0.0,
               ev: dict[int, str] | None = None) -> tuple[list[dict[str, Any]],
                                                          list[dict[str, Any]]]:
    """Guardrails on LLM issues. Returns (accepted, rejected), each with a reason.
    ev: evidence per heard word (see `evidence`); when given, every removed word needs it
    (a repeat of a nearby heard word counts too). The first word after a dropped fragment
    may go with it ("|| yang || spraynya")."""
    accepted: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    taken: set[int] = set()
    for iss in issues:
        raw = iss.get("words") or []
        idx = sorted({int(i) for i in raw if isinstance(i, int | float)})
        item = {"kind": iss.get("kind"), "words": idx, "text": str(iss.get("text", ""))[:80],
                "reason": str(iss.get("reason", ""))[:120]}

        def no(why: str, item: dict[str, Any] = item) -> None:
            rejected.append({**item, "rejected": why})

        if not idx:
            no("names no words")
            continue
        if any(i < 0 or i >= len(mapped) for i in idx):
            no("unknown word number")
            continue
        heard = "".join(_n(mapped[i]["w"]) for i in idx)
        named = _n(item["text"])
        if not named or difflib.SequenceMatcher(None, named, heard).ratio() < 0.8:
            no(f"text does not match the heard words ({' '.join(mapped[i]['w'] for i in idx)})")
            continue
        if any(i not in near for i in idx):
            no("not within 2 words of a cut")
            continue
        if item["kind"] == "repeat" and not any(
                _n(mapped[j]["w"]) == _n(mapped[i]["w"])
                for i in idx for j in range(max(0, i - 4), min(len(mapped), i + 5))
                if j != i and j not in idx):
            no("a repeat must repeat a nearby heard word")
            continue
        idx = [i for i in idx if i not in taken]
        if not idx:
            no("already removed")
            continue
        if ev is not None:
            keep_idx = []
            with_frag = any(ev.get(i) == "fragment" for i in idx)
            for i in idx:
                prev_frag = (i - 1 in keep_idx and ev.get(i - 1) == "fragment"
                             and mapped[i]["seg"] != mapped[i - 1]["seg"])
                hanging = ev.get(i) == "hanging" and with_frag
                if (hanging or ev.get(i) == "fragment" or item["kind"] == "repeat"
                        or prev_frag):
                    keep_idx.append(i)
            if not keep_idx:
                no("no evidence in the transcript (the sentence is not cut off here)")
                continue
            if len(keep_idx) < len(idx):
                item["kept"] = " ".join(mapped[i]["w"] for i in idx if i not in keep_idx)
            idx = keep_idx
            # an orphan word tail right next to a removed fragment goes with it
            for i in list(idx):
                for j in (i - 1, i + 1):
                    if (ev.get(i) == "fragment" and 0 <= j < len(mapped)
                            and ev.get(j) == "orphan" and j not in idx
                            and j not in taken and mapped[j]["seg"] != mapped[i]["seg"]):
                        idx.append(j)
            idx.sort()
        spans = [(mapped[i]["src_s"], mapped[i]["src_e"]) for i in idx]
        if hook and any(s < hook[1] and e > hook[0] for s, e in spans):
            no("inside the hook")
            continue
        sec = sum(e - s for s, e in spans)
        if used + sec > max_remove:
            no(f"over the {max_remove:g} s removal cap")
            continue
        used += sec
        taken.update(idx)
        accepted.append({**item, "words": idx, "heard": " ".join(mapped[i]["w"] for i in idx),
                         "sec": round(sec, 3),
                         "src": [round(min(s for s, _ in spans), 3),
                                 round(max(e for _, e in spans), 3)]})
    return accepted, rejected


def drop_ranges(accepted: list[dict[str, Any]], mapped: list[dict[str, Any]],
                src_words: list[dict[str, Any]], ranges: list[Interval] | None = None,
                ev: dict[int, str] | None = None) -> list[Interval]:
    """Source ranges to drop: the source words behind each heard word, whole words (also
    words only partly kept, e.g. one a silence cut split, or the trim re-opens their kept
    half). A removed fragment takes its whole piece."""
    out: list[Interval] = []
    for iss in accepted:
        for i in iss["words"]:
            if ranges and ev and ev.get(i) == "fragment":
                s, e = ranges[mapped[i]["seg"]]
            else:
                s, e = mapped[i]["src_s"], mapped[i]["src_e"]
            src = [w for w in src_words
                   if min(e, w["e"]) - max(s, w["s"]) > 0.3 * max(0.01, w["e"] - w["s"])]
            if src:
                s, e = min(s, *(w["s"] for w in src)), max(e, *(w["e"] for w in src))
            out.append((round(s, 3), round(e, 3)))
    return merge(out)


LLMFn = Callable[[str, str, dict[str, Any]], Any]


def review_cut(heard_transcript: dict[str, Any], edl: dict[str, Any],
               transcript: dict[str, Any], product: str, cfg: dict[str, Any],
               llm_fn: LLMFn | None, levels: list[float] | None = None, hop: float = 0.05,
               silence_db: float = -35.0, hook: Interval | None = None) -> dict[str, Any]:
    """Pure review of one heard preview. Returns issues, vetted LLM issues and the actions
    (`drops`, `keeps` in source time) to re-plan the trim with."""
    ranges = kept_ranges(edl)
    mapped = map_heard(all_words(heard_transcript), ranges)
    intended = intended_words(transcript, ranges)
    near = near_cuts(mapped, len(ranges), cfg.get("near_words", 2))
    edges = edge_checks(mapped, intended, ranges, levels, hop, silence_db,
                        cfg.get("max_extend", 0.3), all_words(transcript))
    note = None
    ev = evidence(mapped, len(ranges), intended)
    raw: list[dict[str, Any]] = []
    if llm_fn is not None and len(ranges) > 1 and mapped:
        try:
            res = llm_fn(SYSTEM, PROMPT.format(
                product=product, text=heard_text(mapped),
                joins=join_lines(mapped, len(ranges), ev)), SCHEMA)
            raw = list(res.get("issues", [])) if isinstance(res, dict) else []
        except LLMError as e:
            note = f"LLM unavailable, only edge checks: {e}"[:200]
    raw = rule_issues(mapped, ev) + raw
    accepted, rejected = vet_issues(raw, mapped, near, hook, cfg.get("max_remove_sec", 6.0),
                                    ev=ev)
    drops = drop_ranges(accepted, mapped, all_words(transcript), ranges, ev)
    keeps = []
    for iss in edges:
        ws, we = iss["src"]
        if any(ds <= (ws + we) / 2 <= de for ds, de in drops):
            iss["fix"] = "none: the word is removed by the review"
            iss["removed"] = True
            continue  # the word goes anyway: no point un-clipping it
        if not iss["keep"]:
            continue
        ks, ke = iss["keep"]
        iss["applied"] = True
        keeps.append((ks, ke))
    return {
        "n_cuts": max(0, len(ranges) - 1),
        "heard": heard_text(mapped, numbered=False),
        "edges": edges,
        "llm_issues": accepted,
        "rejected": rejected,
        "note": note,
        "drops": [list(d) for d in drops],
        "keeps": [list(k) for k in merge(keeps)],
    }
