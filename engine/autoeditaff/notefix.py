"""Turn the user's note about a finished edit into fixes they confirm, and apply them.

The user writes what is wrong ("0:12 masih ada 'jadi gini'", "hook-nya gak usah"). The LLM
reads the note next to the cut (every source word numbered, marked in the video or cut, with
times of the finished video) and proposes fixes. Only fixes that make sense for the current
cut are kept (`vet`). Picked fixes go to the job's `fixes.json` and are used on every run:

    {"notes": [{"note": str, "at": float}],
     "items": [{"id": str, "kind": "cut"|"restore"|"caption"|"hook_off",
                "src": [s, e] | None, "text": str, "new_text": str | None, "label": str}]}

`cut` ranges are dropped by trim, `restore` ranges are forced back in (trim and the cut
review), `caption` replaces the caption text of the word at `src`, `hook_off` removes the
hook.
"""

from __future__ import annotations

import copy
import difflib
import hashlib
import re
import unicodedata
from collections.abc import Callable
from typing import Any

from .trim import all_words

KINDS = ["cut", "restore", "caption", "hook_off"]
LLMFn = Callable[[str, str, dict[str, Any]], Any]

SYSTEM = ("You help edit short Indonesian affiliate videos (TikTok / Shopee Video). The user "
          "watched the finished edit and wrote what is wrong. Turn the note into concrete "
          "fixes. Answer only in JSON.")

PROMPT = """The finished video, in the order it was filmed. Every word has a number [n].
<m:ss> marks the time in the FINISHED video. (CUT: ...) holds words that were cut out and are
not in the video.
{hook}
Video:
{text}

Fix kinds:
- cut: remove words that are in the video. "from" and "to" = first and last word number.
- restore: put back words that were cut (inside a CUT part). "from" and "to" = first and last
  word number to bring back.
- caption: a word is in the video but its caption shows the wrong text. "from" = "to" = the
  word number, "new_text" = the right text (the same fix for every place the word is
  shown is added for you). For the other kinds "new_text" is "".
- hook_off: remove the hook at the start of the video ("from" = "to" = 0).
Rules:
- Use only word numbers from the list. When the user gives a time, use the <m:ss> marks to
  find the words at that time. When they quote words, find those words.
- Do everything the note asks that is one of these kinds, and nothing it does not ask.
- Anything else the note asks (zoom, music, speed, colors, cover, caption style, a different
  hook...) goes in "not_possible" as a few words, in the user's language.

The user's note:
{note}
"""

SCHEMA = {"type": "object", "properties": {
    "fixes": {"type": "array", "items": {"type": "object", "properties": {
        "kind": {"type": "string", "enum": KINDS},
        "from": {"type": "integer"},
        "to": {"type": "integer"},
        "new_text": {"type": "string"},
        "reason": {"type": "string"}},
        "required": ["kind", "from", "to", "new_text", "reason"]}},
    "not_possible": {"type": "array", "items": {"type": "string"}}},
    "required": ["fixes", "not_possible"]}


def mmss(t: float) -> str:
    t = max(0.0, t)
    return f"{int(t // 60)}:{int(t % 60):02d}"


def timeline(transcript: dict[str, Any], edl: dict[str, Any]) -> list[dict[str, Any]]:
    """Every source word: {i, w, s, e, kept, out}; `out` is the word's start in the finished
    video (None when cut). Hook segments do not count: they repeat words from later."""
    main = [seg for seg in edl["segments"] if seg["role"] != "hook"]
    res = []
    for i, w in enumerate(all_words(transcript)):
        mid = (w["s"] + w["e"]) / 2
        out = None
        for seg in main:
            s, e = seg["src"]
            if s <= mid < e:
                out = round(seg["out"][0] + max(w["s"], s) - s, 3)
                break
        res.append({"i": i, "w": w["w"], "s": w["s"], "e": w["e"], "kept": out is not None,
                    "out": out})
    return res


def hook_info(edl: dict[str, Any], transcript: dict[str, Any]) -> dict[str, Any] | None:
    seg = next((s for s in edl["segments"] if s["role"] == "hook"), None)
    if not seg:
        return None
    s, e = seg["src"]
    words = [w["w"] for w in all_words(transcript) if s <= (w["s"] + w["e"]) / 2 < e]
    return {"src": [s, e], "out": seg["out"], "text": " ".join(words)}


def video_text(tl: list[dict[str, Any]], every: float = 2.0) -> str:
    parts: list[str] = []
    cut: list[str] = []
    last_mark = None
    prev_kept = False
    for w in tl:
        if not w["kept"]:
            cut.append(f"[{w['i']}]{w['w']}")
            prev_kept = False
            continue
        if cut:
            parts.append(f"(CUT: {' '.join(cut)})")
            cut = []
        if not prev_kept or last_mark is None or w["out"] - last_mark >= every:
            parts.append(f"<{mmss(w['out'])}>")
            last_mark = w["out"]
        parts.append(f"[{w['i']}]{w['w']}")
        prev_kept = True
    if cut:
        parts.append(f"(CUT: {' '.join(cut)})")
    return " ".join(parts)


def _norm(text: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFKC", text).lower() if ch.isalnum())


QUOTE = re.compile(r"[\"“”'‘’]([^\"“”'‘’\n]{3,}?)[\"“”'‘’]")


def quotes(note: str) -> list[str]:
    """Phrases the user put in quotes (2 words or more)."""
    return [q.strip() for q in QUOTE.findall(note) if len(q.split()) >= 2]


def snap(a: int, b: int, tl: list[dict[str, Any]], phrases: list[str],
         near: int = 0, min_ratio: float = 0.75) -> tuple[int, int] | None:
    """The word span that best matches one of the user's quotes, when it overlaps the LLM's
    span [a, b]: the LLM often gets only part of a quoted sentence. A quote elsewhere may
    describe what is wrong ("it cuts on 'kan dari'"), so a fix is never moved onto it."""
    best: tuple[float, int, int] | None = None
    for q in phrases:
        qn = _norm(q)
        n = len(q.split())
        if not qn:
            continue
        for size in range(max(1, n - 2), n + 3):
            for s in range(0, len(tl) - size + 1):
                e = s + size - 1
                gap = max(0, s - b, a - e)
                if gap > near:
                    continue
                r = difflib.SequenceMatcher(None, qn, "".join(_norm(w["w"]) for w in tl[s:e + 1]),
                                            autojunk=False).ratio()
                if r >= min_ratio and (best is None or r > best[0]):
                    best = (r, s, e)
    return (best[1], best[2]) if best else None


TIME = re.compile(r"(?<![\d:.,])(\d{1,2}):([0-5]\d)(?:[.,](\d{1,2}))?(?![\d:])")


def times(note: str) -> list[float]:
    """Video times the user wrote ("0:51", "1:02.5"), in seconds."""
    return [int(m) * 60 + int(sec) + (float(f"0.{frac}") if frac else 0.0)
            for m, sec, frac in TIME.findall(note)]


def snap_times(a: int, b: int, tl: list[dict[str, Any]], ts: list[float],
               near: float = 1.5) -> tuple[int, int]:
    """A cut's edges moved onto the times the user wrote, when within `near` seconds: the
    LLM often lands a word early or late. A word belongs before T when it starts before T
    (what the player shows), so "delete all after 0:51" keeps a word starting at 0:50.9."""
    kept = [w for w in tl[a: b + 1] if w["kept"]]
    if not kept or not ts:
        return a, b
    start = kept[0]["out"]
    end = kept[-1]["out"] + kept[-1]["e"] - kept[-1]["s"]
    tol = 0.05
    used = None
    t = min(ts, key=lambda x: abs(x - start))
    if abs(t - start) <= near:
        first = next((w["i"] for w in tl if w["kept"] and w["out"] >= t - tol), None)
        if first is not None and first <= b:
            a, used = first, t
    rest = [x for x in ts if x != used]
    if rest:
        t = min(rest, key=lambda x: abs(x - end))
        if abs(t - end) <= near:
            before = [w["i"] for w in tl if w["kept"] and w["out"] < t - tol]
            if before and before[-1] >= a:
                b = before[-1]
    return a, b


def _short(text: str, n: int = 60) -> str:
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


def _fid(kind: str, src: list[float] | None, extra: str = "") -> str:
    key = f"{kind}:{src}:{extra}"
    return hashlib.sha1(key.encode()).hexdigest()[:10]


def vet(raw: list[dict[str, Any]], tl: list[dict[str, Any]], hook: dict[str, Any] | None,
        phrases: list[str] | None = None, when: list[float] | None = None,
        ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(fixes, rejected): only fixes that fit the current cut, with labels and source ranges.
    `phrases`: the user's quotes; a cut / restore span is snapped to a matching quote.
    `when`: times the user wrote; a cut's edges are snapped to them."""
    fixes: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    seen: set[str] = set()
    n = len(tl)

    def add(f: dict[str, Any]) -> None:
        if f["id"] not in seen:
            seen.add(f["id"])
            fixes.append(f)

    for r in raw:
        kind = r.get("kind")
        reason = str(r.get("reason") or "")
        try:
            a, b = int(r.get("from", -1)), int(r.get("to", -1))
        except (TypeError, ValueError):
            rejected.append({**r, "why": "no word numbers"})
            continue
        if kind == "hook_off":
            if not hook:
                rejected.append({**r, "why": "the video has no hook"})
                continue
            add({"id": _fid("hook_off", None), "kind": "hook_off", "src": None,
                 "text": hook["text"], "new_text": None, "reason": reason,
                 "label": f"Remove the hook “{_short(hook['text'])}”"})
            continue
        if kind not in KINDS or not (0 <= a <= b < n):
            rejected.append({**r, "why": "unknown kind or word numbers"})
            continue
        if kind in ("cut", "restore") and phrases:
            a, b = snap(a, b, tl, phrases) or (a, b)
        if kind == "cut" and when:
            a, b = snap_times(a, b, tl, when)
        ws = tl[a: b + 1]
        if kind == "cut":
            kept = [w for w in ws if w["kept"]]
            if not kept:
                rejected.append({**r, "why": "those words are already cut"})
                continue
            src = [kept[0]["s"], kept[-1]["e"]]
            text = " ".join(w["w"] for w in kept)
            end = kept[-1]["out"] + kept[-1]["e"] - kept[-1]["s"]
            add({"id": _fid("cut", src), "kind": "cut", "src": src, "text": text,
                 "new_text": None, "reason": reason,
                 "label": f"Cut “{_short(text)}” ({mmss(kept[0]['out'])}–{mmss(end)})"})
        elif kind == "restore":
            gone = [w for w in ws if not w["kept"]]
            if not gone:
                rejected.append({**r, "why": "those words are already in the video"})
                continue
            src = [gone[0]["s"], gone[-1]["e"]]
            text = " ".join(w["w"] for w in gone)
            before = [w for w in tl[: gone[0]["i"]] if w["kept"]]
            at = f"after {mmss(before[-1]['out'])}" if before else "at the start"
            add({"id": _fid("restore", src), "kind": "restore", "src": src, "text": text,
                 "new_text": None, "reason": reason,
                 "label": f"Put back “{_short(text)}” ({at})"})
        else:  # caption
            new = " ".join(str(r.get("new_text") or "").split())
            parts = new.split()
            if not parts or len(new) > 40:
                rejected.append({**r, "why": "no new caption text"})
                continue
            pairs = [(ws[0], new)] if len(ws) == 1 else (
                list(zip(ws, parts, strict=True)) if len(ws) == len(parts) else [])
            if not pairs:
                rejected.append({**r, "why": "caption fix must map word by word"})
                continue
            for w0, t in pairs:
                if t.lower() == w0["w"].lower():
                    continue
                # a misheard name is misheard everywhere: same fix wherever the word is shown
                same = [w0]
                if len(_norm(w0["w"])) >= 4:
                    same = [x for x in tl if _norm(x["w"]) == _norm(w0["w"])]
                for w in (x for x in same if x["kept"]):
                    src = [w["s"], w["e"]]
                    tail = w["w"][len(w["w"].rstrip(".,!?;:")):]  # keep "Melisil," -> "X,"
                    t = t.rstrip(".,!?;:") + tail if tail else t
                    add({"id": _fid("caption", src, t), "kind": "caption", "src": src,
                         "text": w["w"], "new_text": t, "reason": reason,
                         "label": f"Caption “{w['w']}” → “{t}” ({mmss(w['out'])})"})
    return fixes, rejected


def propose(note: str, transcript: dict[str, Any], edl: dict[str, Any],
            llm_fn: LLMFn) -> dict[str, Any]:
    """{note, fixes, not_possible, rejected} for the user to confirm."""
    tl = timeline(transcript, edl)
    hook = hook_info(edl, transcript)
    head = (f"HOOK at the start of the video ({mmss(hook['out'][0])}–{mmss(hook['out'][1])}, "
            f"a line repeated from later): \"{hook['text']}\"\n" if hook else
            "The video has no hook.\n")
    res = llm_fn(SYSTEM, PROMPT.format(hook=head, text=video_text(tl), note=note.strip()),
                 SCHEMA)
    raw = list(res.get("fixes") or []) if isinstance(res, dict) else []
    fixes, rejected = vet(raw, tl, hook, quotes(note), times(note))
    nope = [str(x).strip() for x in (res.get("not_possible") or [])
            if str(x).strip()] if isinstance(res, dict) else []
    return {"note": note.strip(), "fixes": fixes, "not_possible": nope, "rejected": rejected}


# ---- applying stored fixes on a run ----

def _items(fixes: dict[str, Any] | None, kind: str) -> list[dict[str, Any]]:
    return [i for i in (fixes or {}).get("items", []) if i.get("kind") == kind]


def _soft(fixes: dict[str, Any] | None, kind: str) -> list[tuple[float, float]]:
    """Ranges of a kind from redo notes; timeline hand edits are applied hard in the EDL."""
    return [(float(i["src"][0]), float(i["src"][1])) for i in _items(fixes, kind)
            if i.get("by") != "timeline"]


def cuts(fixes: dict[str, Any] | None) -> list[tuple[float, float]]:
    return _soft(fixes, "cut")


def restores(fixes: dict[str, Any] | None) -> list[tuple[float, float]]:
    return _soft(fixes, "restore")


def hook_off(fixes: dict[str, Any] | None) -> bool:
    return bool(_items(fixes, "hook_off"))


def outside(drops: list[tuple[float, float]],
            keep: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Drops that do not touch any of the user's restored ranges."""
    return [d for d in drops if not any(d[0] < k[1] and k[0] < d[1] for k in keep)]


def caption_transcript(transcript: dict[str, Any],
                       fixes: dict[str, Any] | None) -> dict[str, Any]:
    """A copy of the transcript with the user's caption corrections (matched on word times)."""
    items = _items(fixes, "caption")
    if not items:
        return transcript
    t = copy.deepcopy(transcript)
    for seg in t["segments"]:
        for w in seg["words"]:
            for it in items:
                s, e = it["src"]
                if abs(w["s"] - s) < 0.03 and abs(w["e"] - e) < 0.3:
                    w["w"] = it["new_text"]
    return t

