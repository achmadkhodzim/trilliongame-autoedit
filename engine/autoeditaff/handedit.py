"""Hand edits from the timeline editor, stored as ``fixes.json`` items with ``"by": "timeline"``.

A hand edit is a hard range of the original take: a cut removes it, a put-back keeps it, whatever
the automatic steps decided. Newest edit wins over older timeline edits. A caption edit replaces
the text of one word in the captions (kind ``caption``, matched on the word's times like the Redo
note's caption fixes). Pure stdlib, no numpy.
"""

from __future__ import annotations

import hashlib

Interval = tuple[float, float]

BY = "timeline"
MIN_SLIVER = 0.02
MAX_CAPTION = 40
CUT_KINDS = ("cut", "restore", "hook_off")


def normalize(ranges, duration: float | None = None) -> list[Interval]:
    """Sort, clamp to ``[0, duration]``, merge touching/overlapping, drop slivers."""
    out: list[Interval] = []
    for s, e in sorted((float(a), float(b)) for a, b in ranges):
        if duration is not None:
            s, e = max(0.0, s), min(duration, e)
        if e <= s:
            continue
        if out and s <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return [(s, e) for s, e in out if e - s >= MIN_SLIVER]


def subtract(a, b) -> list[Interval]:
    """Parts of ``a`` not covered by ``b``."""
    cuts = normalize(b)
    out: list[Interval] = []
    for s, e in normalize(a):
        cur = s
        for cs, ce in cuts:
            if ce <= cur or cs >= e:
                continue
            if cs > cur:
                out.append((cur, cs))
            cur = max(cur, ce)
        if cur < e:
            out.append((cur, e))
    return out


def union(a, b) -> list[Interval]:
    return normalize([*a, *b])


def hand_items(fixes: dict | None) -> list[dict]:
    return [i for i in (fixes or {}).get("items", []) if i.get("by") == BY]


def cut_items(fixes: dict | None) -> list[dict]:
    """Timeline items that change the cut (not caption edits)."""
    return [i for i in hand_items(fixes) if i.get("kind") in CUT_KINDS]


def _ranges(fixes: dict | None, kind: str) -> list[Interval]:
    return normalize(
        (i["src"][0], i["src"][1])
        for i in hand_items(fixes)
        if i.get("kind") == kind and i.get("src")
    )


def hand_cuts(fixes: dict | None) -> list[Interval]:
    return _ranges(fixes, "cut")


def hand_restores(fixes: dict | None) -> list[Interval]:
    return _ranges(fixes, "restore")


def apply(keep, fixes: dict | None, duration: float) -> list[list[float]]:
    """``keep`` minus hand cuts, plus hand put-backs, clamped to the take (EDL-style lists)."""
    base = subtract(normalize(keep, duration), hand_cuts(fixes))
    kept = normalize(union(base, hand_restores(fixes)), duration)
    return [[round(s, 3), round(e, 3)] for s, e in kept]


def diff(current, target) -> tuple[list[Interval], list[Interval]]:
    """``(new_cuts, new_restores)`` that turn ``current`` into ``target``."""
    return normalize(subtract(current, target)), normalize(subtract(target, current))


def _t(x: float) -> str:
    tenths = round(x * 10)
    return f"{tenths // 600}:{tenths % 600 / 10:04.1f}"


def _item(kind: str, rng: Interval | None, words: list[dict]) -> dict:
    if rng is None:
        return {
            "id": hashlib.sha1(f"{BY}:{kind}:".encode()).hexdigest()[:10],
            "kind": kind,
            "src": None,
            "text": "",
            "new_text": None,
            "label": "Remove the hook",
            "by": BY,
        }
    s, e = rng
    text = " ".join(
        w["w"] for w in words if s <= (float(w["s"]) + float(w["e"])) / 2 <= e
    ).strip()
    span = f"(take {_t(s)}–{_t(e)})"
    verb = "Cut" if kind == "cut" else "Put back"
    label = f"{verb} “{text}” {span}" if text else f"{verb} a pause {span}"
    return {
        "id": hashlib.sha1(f"{BY}:{kind}:{s:.3f}:{e:.3f}".encode()).hexdigest()[:10],
        "kind": kind,
        "src": [round(s, 3), round(e, 3)],
        "text": text,
        "new_text": None,
        "label": label,
        "by": BY,
    }


def merge(fixes, new_cuts, new_restores, words, hook_off: bool = False) -> dict:
    """New fixes dict with the new edits folded in; the newest edit wins. Other items untouched."""
    base = dict(fixes or {})
    c0, r0 = hand_cuts(fixes), hand_restores(fixes)
    cn, rn = normalize(new_cuts), normalize(new_restores)
    cuts = normalize(union(subtract(c0, rn), cn))
    restores = normalize(union(subtract(r0, cn), rn))
    old = base.get("items", [])
    items = [i for i in old if i.get("by") != BY or i.get("kind") not in CUT_KINDS]
    items += [_item("cut", r, words) for r in cuts]
    items += [_item("restore", r, words) for r in restores]
    if hook_off or any(i.get("by") == BY and i.get("kind") == "hook_off" for i in old):
        items.append(_item("hook_off", None, words))
    base["items"] = items
    return base


def reset(fixes: dict | None) -> dict:
    """Back to the automatic cut: drop the timeline's cut edits (caption edits stay)."""
    base = dict(fixes or {})
    base["items"] = [i for i in base.get("items", []) if i not in cut_items(fixes)]
    return base


def _same_word(src, s: float, e: float) -> bool:
    return abs(float(src[0]) - s) < 0.03 and abs(float(src[1]) - e) < 0.3


def merge_captions(fixes: dict | None, edits: list[dict], words: list[dict]) -> tuple[dict, bool]:
    """Fold caption edits ``{s, e, text}`` into ``fixes``; ``words`` are the words as now shown.

    One timeline item per word: editing it again replaces it, editing it back to the text it
    had before any timeline edit removes it. Raises ``ValueError`` for empty or too long text, or
    when no word is at ``s``-``e``. Returns ``(fixes, changed)``.
    """
    base = dict(fixes or {})
    items = list(base.get("items", []))
    changed = False
    for ed in edits:
        s, e = float(ed["s"]), float(ed["e"])
        new = " ".join(str(ed.get("text") or "").split())
        if not new or len(new) > MAX_CAPTION:
            raise ValueError(f"caption text must be 1-{MAX_CAPTION} characters")
        word = next((w for w in words if _same_word((w["s"], w["e"]), s, e)), None)
        if word is None:
            raise ValueError(f"no word at take {_t(s)}")
        if new == word["w"]:
            continue
        mine = [i for i in items if i.get("by") == BY and i.get("kind") == "caption"
                and _same_word(i["src"], s, e)]
        orig = mine[0]["text"] if mine else word["w"]
        items = [i for i in items if i not in mine]
        changed = True
        if new == orig:
            continue
        src = [round(float(word["s"]), 3), round(float(word["e"]), 3)]
        items.append({
            "id": hashlib.sha1(f"{BY}:caption:{src[0]:.3f}:{src[1]:.3f}".encode()).hexdigest()[:10],
            "kind": "caption",
            "src": src,
            "text": orig,
            "new_text": new,
            "label": f"Caption “{orig}” → “{new}” (take {_t(src[0])})",
            "by": BY,
        })
    base["items"] = items
    return base, changed


def effective_keep(edl: dict, fixes: dict | None, duration: float) -> list[Interval]:
    """The EDL's main keep with the hand edits applied (right even when the EDL is stale)."""
    main = [s["src"] for s in edl["segments"] if s["role"] != "hook"]
    return normalize(apply(main, fixes, duration), duration)


# Which source names a cut word, when several overlap it: the user's own edits first, then the
# most specific automatic rule.
KINDS_ASSIGN = ("hand", "note", "restart", "reopening", "retake", "false_start", "blooper",
                "crew", "repeat", "script", "review", "stutter", "after_closing", "other")
_HUMAN = ("hand", "note")
_AI_KINDS = ("script", "review")
# "rule: ..." reasons written by retakes.plan_rules -> a short code the web words itself
_RULES = (("rule: restarted in clause", "restarted"),
          ("rule: tried again in clause", "tried_again"),
          ("rule: same opening tried again", "reopened"),
          ("rule: blooper words", "blooper_words"),
          ("rule: dangling words", "dangling"))


def _rule_code(why: str) -> str:
    return next((c for p, c in _RULES if why.startswith(p)), "rule")


def _sources(fixes, retakes, review, words) -> list[dict]:
    """``{s, e, kind, sub, reason, by, rule}`` of every place a cut came from. ``by`` is
    ``human`` (hand or note cut), ``ai`` (an LLM choice) or ``rule``."""
    from . import notefix

    def span(i0: int, i1: int) -> tuple[float, float] | None:
        if not (0 <= i0 <= i1 < len(words)):
            return None
        return float(words[i0]["s"]), float(words[i1]["e"])

    def src(s, e, kind, sub="", reason="", by=None, rule="") -> dict:
        by = by or ("human" if kind in _HUMAN else "ai" if kind in _AI_KINDS else "rule")
        return {"s": float(s), "e": float(e), "kind": kind, "sub": sub, "reason": reason,
                "by": by, "rule": rule}

    out: list[dict] = []
    out += [src(s, e, "hand") for s, e in hand_cuts(fixes)]
    out += [src(s, e, "note") for s, e in notefix.cuts(fixes)]
    rt = retakes or {}
    for r in rt.get("restarts", []):
        if (sp := span(int(r["i0"]), int(r["i1"]))) is not None:
            out.append(src(*sp, "restart"))
    for d in rt.get("drops", []):
        why = str(d.get("reason") or "")
        kind = str(d.get("kind") or "retake")
        if why.startswith("rule:"):
            out.append(src(d["start"], d["end"], kind, by="rule", rule=_rule_code(why)))
        else:
            out.append(src(d["start"], d["end"], kind, reason=why, by="ai"))
    wd = sorted(int(i) for i in rt.get("word_drops", []))
    tail = set()
    for i in reversed(wd):  # a run of dropped words reaching the take's end: said after closing
        if i == len(words) - 1 - len(tail):
            tail.add(i)
    for i in wd:
        kind = ("script" if rt.get("mode") == "script" else
                "after_closing" if i in tail else "reopening")
        if (sp := span(i, i)) is not None:
            out.append(src(*sp, kind))
    for st in rt.get("stutters", []):
        if (sp := span(int(st["i"]), int(st["i"]))) is not None:
            out.append(src(*sp, "stutter"))
    for iss in (review or {}).get("issues", []):
        if iss.get("src"):
            out.append(src(iss["src"][0], iss["src"][1], "review", str(iss.get("kind") or ""),
                           str(iss.get("reason") or "")))
    return [x for x in out if x["kind"] in KINDS_ASSIGN]


def _mid_in(w: dict, s: float, e: float) -> bool:
    return s <= (float(w["s"]) + float(w["e"])) / 2 <= e


def _part_id(tag: str, s: float, e: float) -> str:
    return hashlib.sha1(f"{tag}:{s:.3f}:{e:.3f}".encode()).hexdigest()[:10]


def _unsure(tl: list[dict], retakes: dict | None, clauses: list[dict] | None,
            vitems: list[dict]) -> list[dict]:
    """Clauses the LLM wanted to cut that the evidence rule held back and that are still in
    the video: ``{id, s, e, text, words, kind, reason, verdict}``."""
    from . import verdicts as vd

    byid = {c["id"]: c for c in clauses or []}
    out = []
    for r in (retakes or {}).get("rejected", []):
        if "start" in r and "end" in r:
            s, e = float(r["start"]), float(r["end"])
        else:  # saved before the range was stored: rebuild, and only trust a matching text
            c = byid.get(r.get("id"))
            if c is None or c["text"][:60] != r.get("text"):
                continue
            s, e = float(c["start"]), float(c["end"])
        ws = [w for w in tl if _mid_in(w, s, e)]
        kept = [w for w in ws if w["kept"]]
        if not ws or len(kept) * 2 < len(ws):  # already (mostly) cut some other way
            continue
        v = vd.match(vitems, s, e, "unsure")
        out.append({"id": _part_id("unsure", s, e), "s": round(s, 3), "e": round(e, 3),
                    "text": " ".join(w["w"] for w in ws), "words": [w["i"] for w in kept],
                    "kind": str(r.get("kind") or "retake"), "reason": str(r.get("reason") or ""),
                    "verdict": v["verdict"] if v else None})
    return out


def cut_parts(transcript: dict, edl: dict, fixes: dict | None, retakes: dict | None,
              review: dict | None, fillers, duration: float,
              wording_plan: dict | None = None, verdicts: dict | None = None,
              clauses: list[dict] | None = None) -> dict:
    """What was cut out of the take's speech and why, one part per decision, for the job page.

    Consecutive cut words go in one part while the same source explains them (the hook is
    ignored); filler-only parts are left out. Each part: ``{id, s, e, text, words, kind, sub,
    reason, by, rule, verdict}``, in time order. ``unsure``: clauses the AI held back (see
    `_unsure`; ``clauses`` rebuilds old ones that stored no range)."""
    from . import notefix, trim, wording
    from . import verdicts as vd

    cap = notefix.caption_transcript(wording.apply(transcript, wording_plan), fixes)
    tl = notefix.timeline(cap, edl)
    raw = trim.all_words(transcript)
    srcs = _sources(fixes, retakes, review, raw)
    fill = normalize(fillers or [])
    vitems = (verdicts or {}).get("items", [])

    def best(w: dict) -> int | None:
        hits = [k for k, x in enumerate(srcs) if _mid_in(w, x["s"], x["e"])]
        return min(hits, key=lambda k: KINDS_ASSIGN.index(srcs[k]["kind"]), default=None)

    groups: list[tuple[int | None, list[dict]]] = []
    for w in tl:
        if w["kept"]:
            continue
        b = best(w)
        if groups and groups[-1][1][-1]["i"] == w["i"] - 1 and groups[-1][0] == b:
            groups[-1][1].append(w)
        else:
            groups.append((b, [w]))
    parts = []
    for b, run in groups:
        if all(any(_mid_in(w, a, z) for a, z in fill) for w in run):
            continue
        x = srcs[b] if b is not None else {"kind": "other", "sub": "", "reason": "",
                                           "by": "rule", "rule": ""}
        s, e = float(run[0]["s"]), float(run[-1]["e"])
        v = vd.match(vitems, s, e, "cut")
        parts.append({
            "id": _part_id("part", s, e), "s": round(s, 3), "e": round(e, 3),
            "text": " ".join(w["w"] for w in run), "words": [w["i"] for w in run],
            "kind": x["kind"], "sub": x["sub"], "reason": x["reason"], "by": x["by"],
            "rule": x["rule"], "verdict": v["verdict"] if v else None,
        })
    keep = effective_keep(edl, fixes, duration)
    main = [s for s in edl["segments"] if s["role"] != "hook" and s.get("out")]
    return {
        "duration": duration,
        "keep": [[round(a, 3), round(b, 3)] for a, b in keep],
        "out_offset": round(float(main[0]["out"][0]), 3) if main else 0.0,
        "words": [{k: w[k] for k in ("i", "w", "s", "e", "kept", "out")} for w in tl],
        "parts": parts,
        "unsure": _unsure(tl, retakes, clauses, vitems),
    }


def timeline_data(info: dict, transcript: dict, edl: dict, fixes: dict | None,
                  wording_plan: dict | None, levels: list[float] | None,
                  source_exists: bool) -> dict:
    """Everything the timeline editor draws: audio levels, caption words, the kept ranges."""
    from . import notefix, wording

    cap = notefix.caption_transcript(wording.apply(transcript, wording_plan), fixes)
    keep = effective_keep(edl, fixes, float(info["duration"]))
    words = [{"i": i, "w": w["w"], "s": w["s"], "e": w["e"],
              "kept": any(a <= (w["s"] + w["e"]) / 2 < b for a, b in keep)}
             for i, w in enumerate(notefix.timeline(cap, edl))]
    hook = notefix.hook_info(edl, cap)
    has_audio = bool(info.get("has_audio", True))
    # finished-video time of the first main piece: the hook plus its flash play before it
    main = [s for s in edl["segments"] if s["role"] != "hook" and s.get("out")]
    out_offset = float(main[0]["out"][0]) if main else 0.0
    return {
        "duration": float(info["duration"]),
        "fps": float(info["fps"]),
        "has_audio": has_audio,
        "source_missing": not source_exists,
        "hop": 0.05,
        "levels": [round(float(v), 1) for v in levels] if has_audio and levels else [],
        "words": words,
        "keep": [[round(a, 3), round(b, 3)] for a, b in keep],
        "hook": {"src": hook["src"], "text": hook["text"]} if hook else None,
        "out_offset": round(out_offset, 3),
        "hook_off": any(i.get("kind") == "hook_off" for i in cut_items(fixes)),
        "edits": hand_items(fixes),
    }
