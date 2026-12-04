"""Caption wording: Claude corrects words whisper misheard, for the captions only.

Whisper gets product names and Indonesian slang/English mixes wrong ("Ocarin" for Octarine,
"kerennya aku di bawah" for keranjang, "manggan dari sekarang" for amankan). The LLM sees the
numbered words with the product name and returns replacements for single words. Nothing is
added, removed or moved, and a replacement must sound like the word it replaces. The cuts
never use this: it only changes the text shown in the captions.
"""

from __future__ import annotations

import difflib
import hashlib
import re
from typing import Any

from .llm import LLMError, chat_json
from .trim import all_words

SYSTEM = ("Kamu korektor subtitle video affiliate TikTok/Shopee berbahasa Indonesia. "
          "Jawab hanya dalam JSON.")

PROMPT = """Produk: {product}
Di bawah ini transkrip otomatis (Whisper) dari video review produk, kata per kata dengan nomor
(format nomor:kata, satu baris per kalimat/klausa).

Whisper kadang salah dengar: nama produk/merek, istilah bahasa Inggris yang dicampur
(misalnya "blind buy", "budget friendly", "long lasting"), atau kata yang tidak masuk akal di
kalimatnya (misalnya "kerennya aku di bawah" seharusnya "keranjang aku di bawah", "manggan dari
sekarang" seharusnya "amankan dari sekarang").

Tugas: perbaiki HANYA kata yang jelas salah dengar. Untuk setiap perbaikan beri nomor kata dan
teks penggantinya (1 sampai 3 kata). Jangan ubah gaya bicara, kata gaul, pengulangan, atau tata
bahasa yang memang diucapkan begitu. Jangan menambah atau menghapus kata. Kalau ragu, biarkan.

Kata:
{lines}
"""

SCHEMA = {"type": "object", "properties": {"fixes": {"type": "array", "items": {
    "type": "object", "properties": {"i": {"type": "integer"}, "to": {"type": "string"},
                                     "why": {"type": "string"}},
    "required": ["i", "to", "why"]}}}, "required": ["fixes"]}

_TRAIL = re.compile(r"[.,!?]+$")


def _norm(w: str) -> str:
    return re.sub(r"[^\w]", "", w.lower())


def key(transcript: dict[str, Any]) -> str:
    """Changes whenever the words or their timing change (a new transcription)."""
    words = all_words(transcript)
    raw = "|".join(f"{w['w']}@{w['s']:.2f}" for w in words)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def _lines(words: list[dict[str, Any]], pause: float = 0.35) -> str:
    out, cur = [], []
    for i, w in enumerate(words):
        if cur and (w["s"] - words[i - 1]["e"] > pause or len(cur) >= 14):
            out.append(" ".join(cur))
            cur = []
        cur.append(f"{i}:{w['w']}")
        if _TRAIL.search(w["w"]):
            out.append(" ".join(cur))
            cur = []
    if cur:
        out.append(" ".join(cur))
    return "\n".join(out)


def vet(raw: list[dict[str, Any]], words: list[dict[str, Any]], product: str,
        min_sound: float = 0.34, max_share: float = 0.15,
        ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(fixes, rejected). A fix must name a real word, change it, keep to 1-3 words and sound
    like it (or be a word of the product name)."""
    brand = {_norm(t) for t in product.split()}
    fixes, rejected, seen = [], [], set()
    for f in raw:
        i, to = f.get("i"), str(f.get("to") or "").strip()
        why = str(f.get("why") or "")[:80]
        if not isinstance(i, int) or not 0 <= i < len(words) or i in seen:
            rejected.append({**f, "reason": "no such word"})
            continue
        frm = words[i]["w"]
        if not to or len(to.split()) > 3 or _norm(to) == _norm(frm):
            rejected.append({**f, "from": frm, "reason": "empty, too long or unchanged"})
            continue
        sound = difflib.SequenceMatcher(None, _norm(frm), _norm(to).replace(" ", "")).ratio()
        if sound < min_sound and not ({_norm(t) for t in to.split()} & brand):
            rejected.append({**f, "from": frm, "reason": f"does not sound alike ({sound:.2f})"})
            continue
        tail = _TRAIL.search(frm)
        if tail and not _TRAIL.search(to):
            to += tail.group(0)  # keep the sentence punctuation the captions break on
        seen.add(i)
        fixes.append({"i": i, "s": words[i]["s"], "e": words[i]["e"], "from": frm, "to": to,
                      "why": why})
    cap = max(5, int(len(words) * max_share))
    if len(fixes) > cap:
        rejected += [{**f, "reason": "too many changes"} for f in fixes[cap:]]
        fixes = fixes[:cap]
    return fixes, rejected


def _ask(cfg: dict[str, Any]) -> Any:
    if cfg.get("provider") == "claude-cli":
        from . import claude_cli

        return claude_cli.chat_json
    return chat_json


def propose(transcript: dict[str, Any], product: str, cfg: dict[str, Any],
            ask: Any = None) -> dict[str, Any]:
    """{key, llm, fixes, rejected, note}. `ask(cfg, system, user, schema)` replaces the LLM."""
    words = all_words(transcript)
    out: dict[str, Any] = {"key": key(transcript), "llm": f"{cfg.get('provider')}:"
                           f"{cfg.get('model')}", "fixes": [], "rejected": [], "note": None}
    if not words:
        return out
    try:
        res = (ask or _ask(cfg))(cfg, SYSTEM, PROMPT.format(product=product or "-",
                                                            lines=_lines(words)), SCHEMA)
    except LLMError as e:
        out["note"] = f"wording not checked: {e}"[:200]
        return out
    out["fixes"], out["rejected"] = vet(res.get("fixes") or [], words, product or "",
                                        cfg.get("min_sound", 0.34), cfg.get("max_share", 0.15))
    return out


def apply(transcript: dict[str, Any], plan: dict[str, Any] | None) -> dict[str, Any]:
    """A copy of the transcript with the corrected words (only when the plan was made for
    this transcript)."""
    if not plan or not plan.get("fixes") or plan.get("key") != key(transcript):
        return transcript
    import copy

    t = copy.deepcopy(transcript)
    # matched on start time: all_words glues whisper's "manis" "-manis", so indices differ
    for seg in t["segments"]:
        for w in seg["words"]:
            for f in plan["fixes"]:
                if abs(w["s"] - f["s"]) < 0.005 and not w["w"].startswith("-"):
                    w["w"] = f["to"]
    return t
