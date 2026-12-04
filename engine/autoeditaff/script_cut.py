"""The LLM decides the cut from the whole script, like a human editor reading it through.

The transcript goes to the LLM as numbered lines (clauses). It rewrites every line by only
deleting words: earlier tries of a retake, accidental repeats, cut-off words, abandoned
sentences. The rule-based detectors (retakes.py) are passed in as hints, not decisions.
Each rewritten line is aligned back to its words, so the LLM can never add or reorder
anything. An 8B model is noisy, so it runs `votes` times and a word is cut only when most
runs cut it.
"""

from __future__ import annotations

import difflib
import re
from typing import Any

from .llm import LLMError, chat_json

SYSTEM = ("Kamu editor video affiliate TikTok/Shopee berbahasa Indonesia yang merapikan "
          "rekaman satu take, seperti editor CapCut profesional. Jawab hanya dalam JSON.")

PROMPT = """Produk: {product}
Ini transkrip lengkap video satu take, per baris bernomor (detik mulai di depan).
Pembicara sering salah ucap lalu mengulang kalimat dari awal, tersendat, atau mengulang kata.

Baca seluruh naskah dulu, lalu tulis ulang SETIAP baris dengan HANYA MENGHAPUS kata.
Jangan menambah, mengganti, mengeja ulang, atau menukar urutan kata.
- Retake: kalau satu kalimat dicoba beberapa kali, hapus SEMUA percobaan yang lebih awal
  (termasuk sisa-sisanya di baris berikutnya) dan simpan percobaan TERAKHIR yang lengkap.
- Hapus kata yang terulang tanpa sengaja ("jadi jadi" -> "jadi"), kata yang terputus, dan
  kalimat yang ditinggalkan di tengah jalan.
- Kata sambung yang menyambung ke kalimat berikutnya ("dan", "kayak", "jadi", "terus")
  boleh tetap ada kalau hasil gabungannya enak didengar.
- Jangan hapus info produk, harga/promo, atau ajakan beli (CTA) di akhir.
- Kalau ragu, simpan. Baris yang dihapus seluruhnya: "keep": "".
Gabungan semua "keep" harus terbaca seperti naskah yang lancar tanpa pengulangan.

Petunjuk otomatis dari aturan (bisa salah): {hints}

Baris:
{lines}
"""

SCHEMA = {"type": "object", "properties": {"lines": {"type": "array", "items": {
    "type": "object", "properties": {"id": {"type": "integer"}, "keep": {"type": "string"}},
    "required": ["id", "keep"]}}}, "required": ["lines"]}


def _n(w: str) -> str:
    return re.sub(r"[^\w]", "", w.lower())


def kept_in_clause(clause_words: list[str], keep_text: str) -> list[bool]:
    """Which words of the clause the rewritten line keeps (in order, only exact matches)."""
    a = [_n(w) for w in clause_words]
    b = [_n(w) for w in re.split(r"[\s]+", keep_text or "") if _n(w)]
    kept = [False] * len(a)
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for op, i1, i2, _, _ in sm.get_opcodes():
        if op == "equal":
            for i in range(i1, i2):
                kept[i] = True
    return kept


def hints_text(rules: dict[str, Any], words: list[dict[str, Any]],
               cl: list[dict[str, Any]]) -> str:
    """The rule detectors' findings, in words the LLM can check against the lines."""
    line_of = {}
    for c in cl:
        for i in range(c["w0"], c["w1"] + 1):
            line_of[i] = c["id"]
    out = []
    for r in rules.get("reopenings", []):
        out.append(f"baris {r['later']} mengulang awal kalimat baris {r['earlier']} "
                   f"(kemungkinan retake: baris {r['earlier']}-{r['later'] - 1} percobaan lama)")
    for h in rules.get("hints", []):
        if h.get("strong"):
            out.append(f"baris {h['later']} memulai ulang baris {h['earlier']}")
    for s in rules.get("stutters", []):
        out.append(f"kata '{words[s['i']]['w']}' terulang di baris {line_of.get(s['i'])}")
    for r in rules.get("restarts", []):
        out.append(f"di baris {line_of.get(r['i0'])} '{r['text']}' dimulai ulang")
    return "; ".join(out) or "-"


def plan_script(words: list[dict[str, Any]], cl: list[dict[str, Any]], product: str,
                llm_cfg: dict[str, Any], cfg: dict[str, Any], hints: str = "-",
                ask: Any = None) -> dict[str, Any]:
    """{word_drops, runs, script, note}. `ask(system, user, schema)` overrides the LLM call."""
    lines = "\n".join(f"[{c['id']}] {c['start']:.1f}s: {c['text']}" for c in cl)
    user = PROMPT.format(product=product, hints=hints, lines=lines)
    lcfg = {**llm_cfg, "think": cfg.get("think", True),
            "temperature": cfg.get("temperature", 0.3)}
    ask = ask or (lambda s, u, sc: chat_json(lcfg, s, u, sc))
    votes = max(1, int(cfg.get("votes", 3)))
    cut_count = [0] * len(words)
    runs = 0
    errors = []
    for _ in range(votes):
        try:
            res = ask(SYSTEM, user, SCHEMA)
        except LLMError as e:
            errors.append(str(e)[:160])
            continue
        got = {int(x["id"]): str(x.get("keep", "")) for x in (res or {}).get("lines", [])
               if isinstance(x, dict) and isinstance(x.get("id"), int | float)}
        runs += 1
        for c in cl:
            if c["id"] not in got:
                continue  # a line the model skipped stays as it is
            idx = list(range(c["w0"], c["w1"] + 1))
            kept = kept_in_clause([words[i]["w"] for i in idx], got[c["id"]])
            for i, k in zip(idx, kept, strict=True):
                if not k:
                    cut_count[i] += 1
    if not runs:
        return {"word_drops": [], "runs": 0, "script": "", "note": "; ".join(errors) or None}
    need = runs // 2 + 1
    drops = [i for i, n in enumerate(cut_count) if n >= need]
    dropped = set(drops)
    script = " ".join(w["w"] for i, w in enumerate(words) if i not in dropped)
    return {"word_drops": drops, "runs": runs, "votes": cut_count, "script": script,
            "note": "; ".join(errors) or None}


# ------------------------------------------------------------------ judge mode
# An 8B model copies lines back instead of editing them (it cut 2 of 28 words on the HEURA
# Her reference). It is better at judging: rules mark every possible cut in the whole
# script, the LLM reads it all and decides cut / keep for each.

JUDGE_PROMPT = """Produk: {product}
Ini naskah lengkap video satu take. Bagian bertanda [A]..[Z] adalah KANDIDAT potongan
yang ditemukan otomatis (bisa benar, bisa salah).

{script}

Untuk SETIAP kandidat, putuskan "cut": true kalau bagian itu memang harus dibuang supaya
video terdengar lancar seperti hasil editor CapCut profesional, atau false kalau harus
tetap ada. Buang kalau: percobaan lama dari kalimat yang diulang (simpan yang terakhir dan
lengkap), kata terulang tanpa sengaja, kalimat yang ditinggalkan, salah ucap, ngomong ke
kru / "mana sih", "gak keliatan". Jangan buang kalau bagian itu menambah info baru, atau
kalau setelah dibuang kalimatnya jadi tidak nyambung. Baca kalimat sebelum dan sesudahnya.

Kandidat:
{cands}
"""

JUDGE_SCHEMA = {"type": "object", "properties": {"decisions": {"type": "array", "items": {
    "type": "object", "properties": {"id": {"type": "string"}, "cut": {"type": "boolean"},
                                     "reason": {"type": "string"}},
    "required": ["id", "cut"]}}}, "required": ["decisions"]}


def _label(k: int) -> str:
    return chr(65 + k) if k < 26 else f"A{k - 25}"


def candidates(words: list[dict[str, Any]], cl: list[dict[str, Any]],
               rules: dict[str, Any], weak_hints: list[dict[str, Any]],
               blooper: Any) -> list[dict[str, Any]]:
    """Word spans [i0, i1] that might be cut, merged when they overlap."""
    spans: list[tuple[int, int, str]] = []
    byid = {c["id"]: c for c in cl}
    for d in rules.get("drops", []):
        c = byid.get(d["id"])
        if c:
            spans.append((c["w0"], c["w1"], d.get("kind") or "retake"))
    for s in rules.get("stutters", []):
        spans.append((s["i"], s["i"], "repeat"))
    for r in rules.get("restarts", []):
        spans.append((r["i0"], r["i1"], "restart"))
    for h in weak_hints:
        c = byid.get(h["earlier"])
        if c:
            spans.append((c["w0"], c["w1"], "similar to a later line"))
    for c in cl:
        if blooper.search(c["text"]):
            spans.append((c["w0"], c["w1"], "blooper"))
    spans.sort()
    out: list[dict[str, Any]] = []
    for i0, i1, kind in spans:
        if out and i0 <= out[-1]["i1"] + 1 and i0 <= out[-1]["i1"]:
            out[-1]["i1"] = max(out[-1]["i1"], i1)
            if kind not in out[-1]["kinds"]:
                out[-1]["kinds"].append(kind)
        else:
            out.append({"i0": i0, "i1": i1, "kinds": [kind]})
    for k, c in enumerate(out):
        c["id"] = _label(k)
        c["text"] = " ".join(words[i]["w"] for i in range(c["i0"], c["i1"] + 1))
    return out


def judge(words: list[dict[str, Any]], cands: list[dict[str, Any]], product: str,
          llm_cfg: dict[str, Any], cfg: dict[str, Any], ask: Any = None) -> dict[str, Any]:
    """{word_drops, runs, decisions, note}: candidates most runs said to cut."""
    if not cands:
        return {"word_drops": [], "runs": 1, "decisions": [], "note": None}
    start = {c["i0"]: c for c in cands}
    end = {c["i1"]: c for c in cands}
    parts = []
    for i, w in enumerate(words):
        if i in start:
            parts.append(f"[{start[i]['id']}: ")
        parts.append(w["w"])
        if i in end:
            parts.append("]")
    script = " ".join(parts).replace("[A", "[A").replace(" ]", "]")
    lines = "\n".join(f"[{c['id']}] \"{c['text']}\" (petunjuk: {', '.join(c['kinds'])})"
                      for c in cands)
    user = JUDGE_PROMPT.format(product=product, script=script, cands=lines)
    lcfg = {**llm_cfg, "think": cfg.get("think", True),
            "temperature": cfg.get("temperature", 0.3)}
    ask = ask or (lambda s, u, sc: chat_json(lcfg, s, u, sc))
    votes = max(1, int(cfg.get("votes", 3)))
    yes = {c["id"]: 0 for c in cands}
    runs, errors, reasons = 0, [], {}
    for _ in range(votes):
        try:
            res = ask(SYSTEM, user, JUDGE_SCHEMA)
        except LLMError as e:
            errors.append(str(e)[:160])
            continue
        runs += 1
        for d in (res or {}).get("decisions", []):
            if isinstance(d, dict) and d.get("id") in yes and d.get("cut") is True:
                yes[d["id"]] += 1
                reasons.setdefault(d["id"], str(d.get("reason", ""))[:80])
    need = runs // 2 + 1 if runs else 1
    decided = [{**c, "votes": yes[c["id"]], "cut": runs > 0 and yes[c["id"]] >= need,
                "reason": reasons.get(c["id"])} for c in cands]
    drops = [i for c in decided if c["cut"] for i in range(c["i0"], c["i1"] + 1)]
    return {"word_drops": drops, "runs": runs, "decisions": decided,
            "note": "; ".join(errors) or None}
