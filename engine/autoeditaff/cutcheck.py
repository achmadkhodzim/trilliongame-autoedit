"""Replay the rule part of the cut and score it against the user's hand fixes (fixes.json).

The replay is the AI-only cut: saved LLM answer + current rules, no hand fixes. A hand
"restore" that is still cut, or a hand "cut" that is still kept, is a miss of the rules."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from . import media, retakes, trim
from .config import load_template


def _read(d: Path, name: str) -> Any:
    p = d / name
    if not p.exists():
        raise FileNotFoundError(f"{d.name}: missing {name}")
    return json.loads(p.read_text(encoding="utf-8"))


def saved_llm_answer(saved: dict[str, Any]) -> list[dict[str, Any]]:
    out = [{"id": d["id"], "kind": d["kind"], "reason": d.get("reason", "")}
           for d in saved.get("drops", []) if not str(d.get("reason", "")).startswith("rule:")]
    out += [{"id": r["id"], "kind": r["kind"], "reason": ""} for r in saved.get("rejected", [])]
    return out


def replay_job(job_dir: Path, tpl: dict[str, Any]) -> dict[str, Any]:
    tr = _read(job_dir, "transcript.json")
    saved = _read(job_dir, "retakes.json")
    info = _read(job_dir, "probe.json")
    plan = retakes.plan_rules(tr, "", {}, {**tpl["retakes"], "use_llm": True},
                              llm_answer=saved_llm_answer(saved))
    drops = retakes.cut_intervals(plan, tr)
    c = tpl["trim"]
    wav = job_dir / "audio16k.wav"
    if info.get("has_audio") and wav.exists():
        sil = media.detect_silences(wav, c["silence_db"], c["min_silence"], info["duration"])
        levels = media.audio_levels(wav)
    else:
        sil, levels = [], None
    res = trim.plan_trim(tr, sil, info["duration"], c, drops, levels=levels)
    return {"plan": plan, "keep": [list(k) for k in res["keep"]],
            "words": trim.all_words(tr), "duration": info["duration"]}


def _overlap(a: list[float], b: list[float]) -> float:
    return max(0.0, min(a[1], b[1]) - max(a[0], b[0]))


def _kept(keep: list, src: list[float]) -> float:
    """Fraction of src that lies inside keep."""
    span = src[1] - src[0]
    if span <= 0:
        return 0.0
    return sum(_overlap([k[0], k[1]], src) for k in keep) / span


def speech_cuts(keep: list, words: list[dict[str, Any]], duration: float) -> list[dict[str, Any]]:
    gaps, t = [], 0.0
    for k in sorted(keep, key=lambda x: x[0]):
        if k[0] > t:
            gaps.append([t, k[0]])
        t = max(t, k[1])
    if t < duration:
        gaps.append([t, duration])
    out = []
    for s, e in gaps:
        ws = [w for w in words if s <= (w["s"] + w["e"]) / 2 <= e]
        if ws:
            out.append({"src": [round(s, 3), round(e, 3)], "text": " ".join(w["w"] for w in ws)})
    return out


def _hit(w: dict[str, Any], src: list[float]) -> bool:
    return _overlap([w["s"], w["e"]], src) > 0


def why_cut(plan: dict[str, Any], words: list[dict[str, Any]], src: list[float]) -> str:
    for d in plan.get("drops", []):
        if _overlap([d["start"], d["end"]], src) > 0:
            return f"retake:{d['kind']}: {d.get('reason', '')}"
    for r in plan.get("restarts", []):
        if any(_hit(words[i], src) for i in range(r["i0"], min(r["i1"], len(words) - 1) + 1)):
            return "restart"
    for s in plan.get("stutters", []):
        if s["i"] < len(words) and _hit(words[s["i"]], src):
            return "stutter"
    for i in plan.get("word_drops", []):
        if i < len(words) and _hit(words[i], src):
            return "word_drop"
    return "trim"


def _items(fixes: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    return [x for x in fixes.get("items", []) if x.get("kind") == kind and x.get("src")]


def score_job(name: str, rep: dict[str, Any], fixes: dict[str, Any]) -> dict[str, Any]:
    keep, words, plan = rep["keep"], rep["words"], rep["plan"]
    rs, cs = _items(fixes, "restore"), _items(fixes, "cut")
    still_cut = [{"src": x["src"], "text": x.get("text", ""), "why": why_cut(plan, words, x["src"])}
                 for x in rs if _kept(keep, x["src"]) < 0.5]
    still_kept = [{"src": x["src"], "text": x.get("text", "")}
                  for x in cs if _kept(keep, x["src"]) >= 0.5]
    return {"job": name, "restores": len(rs), "restores_still_cut": still_cut,
            "cuts": len(cs), "cuts_still_kept": still_kept,
            "speech_cuts": speech_cuts(keep, words, rep["duration"]), "keep": keep}


def changed_cuts(before: dict[str, Any], now: dict[str, Any],
                 fixes: dict[str, Any]) -> list[dict[str, Any]]:
    hand = [x["src"] for k in ("restore", "cut") for x in _items(fixes, k)]
    out = []
    for c in before.get("speech_cuts", []):
        if _kept(now["keep"], c["src"]) >= 0.5 and not any(_overlap(c["src"], h) > 0 for h in hand):
            out.append({"job": before.get("job", now.get("job")), "src": c["src"],
                        "text": c["text"]})
    return out


def new_cuts(before: dict[str, Any], now: dict[str, Any],
             fixes: dict[str, Any]) -> list[dict[str, Any]]:
    """Speech the rules now cut that the baseline run kept (at least half of the range) and
    no hand fix touches: new cuts nobody has listened to yet."""
    if "keep" not in before:
        return []
    hand = [x["src"] for k in ("restore", "cut") for x in _items(fixes, k)]
    return [{"job": now.get("job", before.get("job")), "src": c["src"], "text": c["text"]}
            for c in now.get("speech_cuts", [])
            if _kept(before["keep"], c["src"]) >= 0.5
            and not any(_overlap(c["src"], h) > 0 for h in hand)]


def run(work_root: Path, baseline: dict[str, Any] | None) -> dict[str, Any]:
    base = {j["job"]: j for j in (baseline or {}).get("jobs", [])}
    jobs: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    changed: list[dict[str, Any]] = []
    for d in sorted(p for p in work_root.iterdir() if (p / "fixes.json").exists()):
        try:
            meta = _read(d, "job.json")
            fixes = _read(d, "fixes.json")
            rep = replay_job(d, load_template(meta.get("template")))
        except (FileNotFoundError, KeyError, ValueError) as e:
            skipped.append({"job": d.name, "reason": str(e)})
            continue
        sc = score_job(d.name, rep, fixes)
        sc["new_cuts"] = []
        if d.name in base:
            changed += changed_cuts(base[d.name], sc, fixes)
            sc["new_cuts"] = new_cuts(base[d.name], sc, fixes)
        jobs.append(sc)
    tot = {k: sum(len(j[k]) if isinstance(j[k], list) else j[k] for j in jobs)
           for k in ("restores", "restores_still_cut", "cuts", "cuts_still_kept", "new_cuts")}
    tot["changed"] = len(changed)
    return {"jobs": jobs, "skipped": skipped, "totals": tot, "changed": changed}
