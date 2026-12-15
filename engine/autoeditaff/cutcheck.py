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
    out += [{"id": r["id"], "kind": r["kind"], "reason": r.get("reason", "")}
            for r in saved.get("rejected", [])]
    return out


def replay_job(job_dir: Path, tpl: dict[str, Any]) -> dict[str, Any]:
    tr = _read(job_dir, "transcript.json")
    saved = _read(job_dir, "retakes.json")
    info = _read(job_dir, "probe.json")
    plan = retakes.plan_rules(tr, "", {}, {**tpl["retakes"], "use_llm": True},
                              llm_answer=saved_llm_answer(saved), llm_by=saved.get("llm"),
                              read_back=(saved.get("read_back") or {}).get("put_back"),
                              read_back_all=saved.get("read_back_all"))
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


# cuts the replay (retakes rules + trim) does not make: the AI review, script mode, people
NOT_REPLAYED = ("review", "script", "hand", "note")


def _kind_of(why: str) -> str:
    """The kind in a why_cut answer: "retake:blooper: ..." -> "blooper"."""
    return why.split(":")[1] if why.startswith("retake:") else why


def score_verdicts(keep: list, plan: dict[str, Any], words: list[dict[str, Any]],
                   fixes: dict[str, Any], verdicts: dict[str, Any] | None) -> dict[str, Any]:
    """The reviewer's verdicts against the replay. right_cuts_lost: cuts judged right that the
    rules no longer make. unsure_confirmed: clauses the rules held back that the reviewer cut.
    by_kind: right / wrong per kind; a hand restore with no wrong verdict on it counts wrong."""
    from .verdicts import overlap_share

    items = (verdicts or {}).get("items", [])
    cut = [v for v in items if v.get("origin") == "cut"]
    unsure = [v for v in items if v.get("origin") == "unsure"]
    by_kind: dict[str, dict[str, int]] = {}

    def add(kind: str, verdict: str) -> None:
        by_kind.setdefault(kind or "other", {"right": 0, "wrong": 0})[verdict] += 1

    for v in cut:
        add(v.get("kind", ""), v["verdict"])
    wrong = [v["src"] for v in cut if v["verdict"] == "wrong"]
    for x in _items(fixes, "restore"):
        if not any(overlap_share(x["src"], w) >= 0.5 for w in wrong):
            add(_kind_of(why_cut(plan, words, x["src"])), "wrong")

    def row(v: dict[str, Any]) -> dict[str, Any]:
        return {"src": v["src"], "text": v.get("text", ""), "kind": v.get("kind", "")}

    return {"right_cuts_lost": [row(v) for v in cut
                                if v["verdict"] == "right" and v.get("kind") not in NOT_REPLAYED
                                and _kept(keep, v["src"]) >= 0.5],
            "unsure_confirmed": [row(v) for v in unsure if v["verdict"] == "right"],
            "unsure_left": sum(v["verdict"] == "wrong" for v in unsure),
            "by_kind": by_kind}


def score_job(name: str, rep: dict[str, Any], fixes: dict[str, Any],
              verdicts: dict[str, Any] | None = None) -> dict[str, Any]:
    keep, words, plan = rep["keep"], rep["words"], rep["plan"]
    rs, cs = _items(fixes, "restore"), _items(fixes, "cut")
    still_cut = [{"src": x["src"], "text": x.get("text", ""), "why": why_cut(plan, words, x["src"])}
                 for x in rs if _kept(keep, x["src"]) < 0.5]
    still_kept = [{"src": x["src"], "text": x.get("text", "")}
                  for x in cs if _kept(keep, x["src"]) >= 0.5]
    return {"job": name, "restores": len(rs), "restores_still_cut": still_cut,
            "cuts": len(cs), "cuts_still_kept": still_kept,
            **score_verdicts(keep, plan, words, fixes, verdicts),
            "speech_cuts": speech_cuts(keep, words, rep["duration"]), "keep": keep}


def _inside(keep: list, t: float) -> bool:
    return any(k[0] <= t <= k[1] for k in keep)


def _word_runs(job: str, words: list[dict[str, Any]], idx: list[int]) -> list[dict[str, Any]]:
    """Group word indexes into runs of neighbouring words: (job, source range, text)."""
    groups: list[list[int]] = []
    for i in idx:
        if groups and i == groups[-1][-1] + 1:
            groups[-1].append(i)
        else:
            groups.append([i])
    return [{"job": job, "src": [round(words[g[0]]["s"], 3), round(words[g[-1]]["e"], 3)],
             "text": " ".join(words[i]["w"] for i in g), "words": len(g)} for g in groups]


def _flipped(before: dict[str, Any], now: dict[str, Any], words: list[dict[str, Any]],
             fixes: dict[str, Any], kept_now: bool) -> list[dict[str, Any]]:
    """Words whose midpoint is cut in one run and kept in the other (kept_now: cut in the
    baseline, kept now), leaving out every word a hand fix touches."""
    if "keep" not in before or "keep" not in now:
        return []
    hand = [x["src"] for k in ("restore", "cut") for x in _items(fixes, k)]
    idx = []
    for i, w in enumerate(words):
        mid = (w["s"] + w["e"]) / 2
        if (_inside(now["keep"], mid) == kept_now and _inside(before["keep"], mid) != kept_now
                and not any(_hit(w, h) for h in hand)):
            idx.append(i)
    return _word_runs(now.get("job", before.get("job", "")), words, idx)


def changed_cuts(before: dict[str, Any], now: dict[str, Any], words: list[dict[str, Any]],
                 fixes: dict[str, Any]) -> list[dict[str, Any]]:
    """Words the baseline run cut that the rules now keep and no hand fix touches: AI cuts
    that came back, for the user to listen to."""
    return _flipped(before, now, words, fixes, kept_now=True)


def new_cuts(before: dict[str, Any], now: dict[str, Any], words: list[dict[str, Any]],
             fixes: dict[str, Any]) -> list[dict[str, Any]]:
    """Words the baseline run kept that the rules now cut and no hand fix touches: new cuts
    nobody has listened to yet."""
    return _flipped(before, now, words, fixes, kept_now=False)


def _totals(jobs: list[dict[str, Any]]) -> dict[str, Any]:
    tot: dict[str, Any] = {k: sum(len(j[k]) if isinstance(j[k], list) else j[k] for j in jobs)
                           for k in ("restores", "restores_still_cut", "cuts", "cuts_still_kept",
                                     "changed", "new_cuts", "right_cuts_lost",
                                     "unsure_confirmed", "unsure_left")}
    tot["changed_words"] = sum(r["words"] for j in jobs for r in j["changed"])
    tot["new_cut_words"] = sum(r["words"] for j in jobs for r in j["new_cuts"])
    kinds: dict[str, dict[str, Any]] = {}
    for j in jobs:
        for k, c in j["by_kind"].items():
            t = kinds.setdefault(k, {"right": 0, "wrong": 0})
            t["right"] += c["right"]
            t["wrong"] += c["wrong"]
    for t in kinds.values():
        t["share_right"] = round(t["right"] / (t["right"] + t["wrong"]), 2)
    tot["by_kind"] = dict(sorted(kinds.items()))
    return tot


def run(work_root: Path, baseline: dict[str, Any] | None,
        all_jobs: bool = False) -> dict[str, Any]:
    """Replay every job with fixes.json and score it. all_jobs: also every other job with
    retakes.json, only compared with the baseline (changed / new cuts)."""
    base = {j["job"]: j for j in (baseline or {}).get("jobs", [])}
    jobs: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    for d in sorted(p for p in work_root.iterdir() if p.is_dir()):
        has_fixes = (d / "fixes.json").exists()
        fixed = has_fixes or (d / "verdicts.json").exists()
        if not fixed and not (all_jobs and (d / "retakes.json").exists()):
            continue
        try:
            meta = _read(d, "job.json")
            fixes = _read(d, "fixes.json") if has_fixes else {"items": []}
            verdicts = _read(d, "verdicts.json") if (d / "verdicts.json").exists() else None
            if _read(d, "retakes.json").get("mode") == "script":
                # a script-mode plan saved no clause drops to replay: the rules alone would
                # pass for the AI cut, and they were not it
                skipped.append({"job": d.name, "reason": "script mode: not replayed"})
                continue
            rep = replay_job(d, load_template(meta.get("template")))
        except (FileNotFoundError, KeyError, ValueError) as e:
            skipped.append({"job": d.name, "reason": str(e)})
            continue
        sc = score_job(d.name, rep, fixes, verdicts)
        sc["fixed"] = fixed
        b = base.get(d.name, {})
        sc["changed"] = changed_cuts(b, sc, rep["words"], fixes)
        sc["new_cuts"] = new_cuts(b, sc, rep["words"], fixes)
        jobs.append(sc)
    tot: dict[str, Any] = _totals([j for j in jobs if j["fixed"]])
    if all_jobs:
        rest = [j for j in jobs if not j["fixed"]]
        tot["unfixed"] = {"jobs": len(rest), **{
            k: v for k, v in _totals(rest).items()
            if k in ("changed", "changed_words", "new_cuts", "new_cut_words")}}
    changed = [{**r, "fixed": j["fixed"]} for j in jobs for r in j["changed"]]
    return {"jobs": jobs, "skipped": skipped, "totals": tot, "changed": changed}
