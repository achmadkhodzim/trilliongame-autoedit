"""Compare our cuts with a human reference edit (e.g. a CapCut export) of the same take.

The reference is transcribed, then its words are aligned to the raw take's words. Raw words
with no match in the reference were cut by the human. We report, per clause, what the
human kept vs what we kept, plus word-level agreement.
"""

from __future__ import annotations

import difflib
import re
from pathlib import Path
from typing import Any

from .retakes import clauses
from .trim import all_words


def _n(w: str) -> str:
    return re.sub(r"[^\w]", "", w.lower())


def kept_by_reference(raw_words: list[dict[str, Any]],
                      ref_words: list[dict[str, Any]]) -> list[bool]:
    a = [_n(w["w"]) for w in raw_words]
    b = [_n(w["w"]) for w in ref_words]
    kept = [False] * len(a)
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            for i in range(i1, i2):
                kept[i] = True
        elif op == "replace" and (i2 - i1) == (j2 - j1):
            # same-length substitutions are usually ASR spelling noise, not cuts
            for i in range(i1, i2):
                kept[i] = True
    return kept


def kept_by_us(raw_words: list[dict[str, Any]], keep: list[list[float]]) -> list[bool]:
    return [any(s <= (w["s"] + w["e"]) / 2 <= e for s, e in keep) for w in raw_words]


def compare(raw_transcript: dict[str, Any], ref_transcript: dict[str, Any],
            keep: list[list[float]]) -> dict[str, Any]:
    rw = all_words(raw_transcript)
    ref = kept_by_reference(rw, all_words(ref_transcript))
    ours = kept_by_us(rw, keep)
    rows = []
    for c in clauses(rw):
        idx = range(c["w0"], c["w1"] + 1)
        r = sum(ref[i] for i in idx) / len(idx)
        o = sum(ours[i] for i in idx) / len(idx)
        rows.append({"id": c["id"], "t": round(c["start"], 1), "text": c["text"],
                     "ref": "keep" if r >= 0.5 else "cut", "ours": "keep" if o >= 0.5 else "cut"})
    n = len(rw)
    both = sum(a == b for a, b in zip(ref, ours, strict=True))
    return {
        "raw_words": n,
        "ref_kept_words": sum(ref),
        "our_kept_words": sum(ours),
        "word_agreement": round(both / max(1, n), 3),
        "we_keep_ref_cut": [r for r in rows if r["ref"] == "cut" and r["ours"] == "keep"],
        "we_cut_ref_keep": [r for r in rows if r["ref"] == "keep" and r["ours"] == "cut"],
        "clauses": rows,
    }


def transcribe_reference(ref_video: Path, workdir: Path, tcfg: dict[str, Any],
                         product: str) -> dict[str, Any]:
    from .media import extract_audio
    from .transcribe import transcribe

    wav = workdir / "ref_audio16k.wav"
    extract_audio(ref_video, wav)
    return transcribe(wav, tcfg, product)
