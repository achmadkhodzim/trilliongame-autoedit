"""Retake / false-start / stutter / blooper removal at transcript level.

1. Split words into short clauses (punctuation, pauses, max length).
2. Cheap rules: immediate word repeats ("aku aku", "karena Karena") and cut-off word
   fragments ("pa parfum") drop the earlier copy.
3. Hints: a clause whose wording is restarted by one of the next few clauses is a likely
   retake (the earlier attempt).
4. The local LLM sees the numbered clauses + hints and returns which clauses to drop,
   keeping the last complete attempt. Scenes are never reordered: we only delete.
"""

from __future__ import annotations

import difflib
import re
from typing import Any

from .llm import LLMError, chat_json
from .trim import all_words

_PUNCT = re.compile(r"[.,!?]$")
_BLOOPER = re.compile(r"\b(eh|eeh|ehh|salah|bentar|sebentar|ulang|ulangi|maaf|sorry|"
                      r"wkwk\w*|haha\w*|hehe\w*|astaga|aduh|lupa)\b", re.I)
_STOP = {"yang", "ini", "itu", "aku", "kalian", "tuh", "nih", "dan", "di", "ke", "dari", "ya",
         "jadi", "terus", "tapi", "kan", "sih", "deh", "gitu", "juga", "banget", "untuk", "buat"}


def _n(w: str) -> str:
    return re.sub(r"[^\w-]", "", w.lower())


def clauses(words: list[dict[str, Any]], pause: float = 0.35,
            max_words: int = 14) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    cur: list[int] = []
    for i, w in enumerate(words):
        if cur and (w["s"] - words[i - 1]["e"] > pause or len(cur) >= max_words):
            out.append(cur)
            cur = []
        cur.append(i)
        if _PUNCT.search(w["w"]):
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    return [{"id": k, "w0": c[0], "w1": c[-1], "start": words[c[0]]["s"],
             "end": words[c[-1]]["e"], "text": " ".join(words[i]["w"] for i in c)}
            for k, c in enumerate(out)]


def stutters(words: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Word indexes to drop: immediate repeats and cut-off fragments of the next word."""
    drops = []
    for i in range(len(words) - 1):
        a, b = _n(words[i]["w"]), _n(words[i + 1]["w"])
        if not a or "-" in words[i + 1]["w"]:
            continue
        gap = words[i + 1]["s"] - words[i]["e"]
        if a == b and gap < 1.0:
            drops.append({"i": i, "kind": "repeat", "text": words[i]["w"]})
        elif 1 <= len(a) <= 4 and len(b) > len(a) + 1 and b.startswith(a) and gap < 0.6:
            drops.append({"i": i, "kind": "fragment", "text": words[i]["w"]})
    return drops


def _content(text: str) -> list[str]:
    return [t for t in (_n(x) for x in text.split()) if t and t not in _STOP]


def retake_hints(cl: list[dict[str, Any]], look: int = 4) -> list[dict[str, Any]]:
    hints = []
    for i, a in enumerate(cl):
        ca = _content(a["text"])
        if not ca:
            continue
        for b in cl[i + 1:i + 1 + look]:
            cb = _content(b["text"])
            if not cb:
                continue
            ratio = difflib.SequenceMatcher(None, ca, cb).ratio()
            head = len(ca) >= 1 and ca[:2] == cb[:2]
            if ratio >= 0.5 or head:
                hints.append({"earlier": a["id"], "later": b["id"], "ratio": round(ratio, 2)})
                break
    return hints


SYSTEM = ("Kamu editor video affiliate TikTok/Shopee berbahasa Indonesia yang merapikan "
          "rekaman satu take, seperti editor CapCut profesional. Jawab hanya dalam JSON.")

PROMPT = """Produk: {product}
Di bawah ini transkrip video satu take, dipecah per klausa bernomor (detik mulai di depan).
Tugasmu: tentukan klausa mana yang DIBUANG supaya video terdengar lancar tanpa salah ucap.

Buang:
- retake: kalimat yang diulang karena salah ucap / diulang dari awal. Buang percobaan yang
  LEBIH AWAL, simpan percobaan TERAKHIR yang lengkap.
- false_start: kalimat yang terputus / ditinggalkan lalu dimulai ulang.
- blooper: "eh", "bentar", "salah", "ulang ya", tertawa, ngomong ke kru, kata pengisi.
- repeat: frasa yang terucap dua kali berturut-turut tanpa menambah info.
Jangan buang kalimat yang hanya mirip tapi menambah informasi baru. Jangan buang klausa
penutup (CTA) yang lengkap. Kalau ragu, simpan.

Petunjuk otomatis (kemungkinan retake, belum pasti): {hints}

Klausa:
{lines}
"""


def plan_retakes(transcript: dict[str, Any], product: str, llm_cfg: dict[str, Any],
                 cfg: dict[str, Any]) -> dict[str, Any]:
    words = all_words(transcript)
    cl = clauses(words, cfg.get("pause", 0.35), cfg.get("max_words", 14))
    st = stutters(words) if cfg.get("stutters", True) else []
    hints = retake_hints(cl)
    result: dict[str, Any] = {"n_clauses": len(cl), "drops": [], "stutters": st,
                              "hints": hints, "note": None}
    if not cfg.get("enabled", True) or not words:
        result["drops"], result["stutters"] = [], []
        return result
    llm_drops: list[dict[str, Any]] = []
    if cfg.get("use_llm", True):
        schema = {"type": "object", "properties": {"drop": {"type": "array", "items": {
            "type": "object", "properties": {
                "id": {"type": "integer"},
                "kind": {"type": "string",
                         "enum": ["retake", "false_start", "blooper", "repeat"]},
                "reason": {"type": "string"}},
            "required": ["id", "kind", "reason"]}}}, "required": ["drop"]}
        lines = "\n".join(f"[{c['id']}] {c['start']:.1f}s: {c['text']}" for c in cl)
        hint_txt = ", ".join(f"{h['earlier']}->{h['later']}" for h in hints) or "-"
        try:
            res = chat_json({**llm_cfg, "think": cfg.get("think", True)}, SYSTEM,
                            PROMPT.format(product=product, hints=hint_txt, lines=lines), schema)
            llm_drops = res.get("drop", [])
        except LLMError as e:
            result["note"] = f"LLM unavailable, only rule-based cuts: {e}"[:200]
    byid = {c["id"]: c for c in cl}
    hinted = {h["earlier"] for h in hints}
    seen = set()
    drops = []
    rejected = []
    for d in llm_drops:
        c = byid.get(d.get("id"))
        if c is None or c["id"] in seen:
            continue
        seen.add(c["id"])
        # An 8B model over-cuts (it dropped CTAs in tests), so every drop needs evidence:
        # a retake hint, blooper words, or a tiny clause.
        prev = byid.get(c["id"] - 1)
        standalone = prev is None or bool(_PUNCT.search(prev["text"]))
        tiny = len(c["text"].split()) <= cfg.get("tiny_clause", 2) and standalone
        if not (c["id"] in hinted or _BLOOPER.search(c["text"]) or tiny):
            rejected.append({"id": c["id"], "kind": d.get("kind"), "text": c["text"][:60]})
            continue
        drops.append({**{k: c[k] for k in ("id", "start", "end", "text")},
                      "kind": d.get("kind"), "reason": str(d.get("reason", ""))[:80]})
    # Safety: never let the LLM delete more than max_drop_share of the speech.
    total = sum(c["end"] - c["start"] for c in cl) or 1.0
    dropped = sum(d["end"] - d["start"] for d in drops)
    if dropped / total > cfg.get("max_drop_share", 0.3):
        result["note"] = (f"LLM wanted to drop {dropped / total:.0%} of speech; kept only "
                          "drops backed by a retake hint")
        drops = [d for d in drops if d["id"] in hinted]
    result["drops"] = sorted(drops, key=lambda d: d["start"])
    result["rejected"] = rejected
    return result


def cut_intervals(plan: dict[str, Any], transcript: dict[str, Any]) -> list[tuple[float, float]]:
    """Source time ranges to remove. Edges sit halfway into the neighbouring gaps."""
    words = all_words(transcript)
    idx: set[int] = {s["i"] for s in plan["stutters"]}
    for d in plan["drops"]:
        idx |= {i for i, w in enumerate(words) if w["s"] >= d["start"] - 1e-3
                and w["e"] <= d["end"] + 1e-3}
    out = []
    for i in sorted(idx):
        s = words[i]["s"]
        e = words[i]["e"]
        if i > 0 and i - 1 not in idx:
            s = max(words[i - 1]["e"], s - 0.08)
        if i + 1 < len(words):
            # inside a dropped run, bridge the gap; at its end, stop just before the next word
            e = words[i + 1]["s"] if i + 1 in idx else min(words[i + 1]["s"], e + 0.08)
        out.append((round(s, 3), round(e, 3)))
    return out
