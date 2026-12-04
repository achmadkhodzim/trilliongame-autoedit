"""Pipeline steps. Each step reads/writes JSON in the job dir and can be re-run alone."""

from __future__ import annotations

import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from . import captions as cap
from . import edl as edl_mod
from . import gpu, llm, media, render, retakes, transcribe, trim, vision
from . import hook as hook_mod
from .config import get_settings, load_template
from .job import Job, open_job

STEPS = ["probe", "transcribe", "retakes", "trim", "detect", "hook", "edl", "captions", "render",
         "thumbnails"]


def create_job(video: Path, product: str, ref: Path | None = None, bgm: Path | None = None,
               template: Path | None = None, job_id: str | None = None,
               product_id: str | None = None) -> Job:
    video = video.resolve()
    if not video.exists():
        raise FileNotFoundError(video)
    job = open_job(job_id, video)
    job.write("job.json", {
        "job_id": job.job_id,
        "video": str(video),
        "product": product,
        "product_id": product_id,
        "ref_photo": str(ref.resolve()) if ref else None,
        "bgm": str(bgm.resolve()) if bgm else None,
        "template": str(template.resolve()) if template else None,
        "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
    })
    return job


def _ctx(job: Job) -> tuple[dict[str, Any], dict[str, Any]]:
    meta = job.read("job.json")
    return meta, load_template(meta.get("template"))


def step_probe(job: Job) -> dict[str, Any]:
    meta, _ = _ctx(job)
    info = media.probe(Path(meta["video"]))
    job.write("probe.json", info)
    return {"duration": info["duration"], "size": f"{info['width']}x{info['height']}",
            "fps": info["fps"], "has_audio": info["has_audio"]}


def step_transcribe(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    wav = job.path("audio16k.wav")
    if not wav.exists():
        media.extract_audio(Path(meta["video"]), wav)
    t = transcribe.transcribe(wav, tpl["transcribe"], meta["product"])
    job.write("transcript.json", t)
    job.path("transcript.srt").write_text(transcribe.to_srt(t), encoding="utf-8")
    text = " ".join(s["text"] for s in t["segments"])
    return {"words": t["n_words"], "segments": t["n_segments"], "lang": t["language"],
            "preview": text[:160]}


def step_trim(job: Job) -> dict[str, Any]:
    _, tpl = _ctx(job)
    info = job.read("probe.json")
    c = tpl["trim"]
    wav = job.path("audio16k.wav")
    sil = media.detect_silences(wav, c["silence_db"], c["min_silence"], info["duration"]) \
        if info["has_audio"] else []
    tr = job.read("transcript.json")
    drops = retakes.cut_intervals(job.read("retakes.json"), tr) if job.has("retakes.json") else []
    plan = trim.plan_trim(tr, sil, info["duration"], c, drops)
    job.write("silences.json", plan)
    return {k: plan[k] for k in ("duration_in", "duration_kept", "removed", "n_silences_cut",
                                 "n_fillers_cut", "n_retake_cuts", "retake_sec")} | {
        "pieces": len(plan["keep"])}


def step_retakes(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    plan = retakes.plan_retakes(job.read("transcript.json"), meta["product"], tpl["llm"],
                                tpl["retakes"])
    job.write("retakes.json", plan)
    return {"clauses": plan["n_clauses"], "stutters": len(plan["stutters"]),
            "drops": [{k: d[k] for k in ("start", "kind", "text")} for d in plan["drops"]],
            "note": plan["note"]}


def step_detect(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    d = tpl["detect"]
    prompt = d.get("prompt")
    cat = None
    if not prompt:
        try:
            cat = llm.product_category(tpl["llm"], meta["product"])
            labels = [cat["category"], *cat.get("prompts", [])]
        except llm.LLMError:
            labels = ["product"]
        seen: list[str] = []
        for lbl in labels:
            lbl = lbl.strip().lower().rstrip(".")
            if lbl and lbl not in seen:
                seen.append(lbl)
        prompt = " ".join(f"{lbl}." for lbl in seen[:4])
    ref = Path(meta["ref_photo"]) if meta.get("ref_photo") else None
    res = vision.analyze_products(Path(meta["video"]), meta["product"], prompt, ref, d)
    gpu.free()
    res["llm_category"] = cat
    job.write("products.json", res)
    return {"prompt": prompt, "frames": res["n_frames"], "visible_ratio": res["visible_ratio"],
            "mean_vis": res["mean_vis"], "top": res["top"][:3]}


def step_hook(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    products = job.read("products.json") if job.has("products.json") else None
    tr = job.read("transcript.json")
    ex = retakes.cut_intervals(job.read("retakes.json"), tr) if job.has("retakes.json") else []
    h = hook_mod.pick_hook(tr, products, meta["product"], tpl["hook"], tpl["llm"], exclude=ex)
    job.write("hook.json", h)
    c = h["chosen"]
    return {"hook": None if not c else {k: c[k] for k in ("start", "end", "text", "text_score",
                                                          "vis", "score", "reason")},
            "note": h["note"]}


def step_edl(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    e = edl_mod.build_edl(
        job.read("probe.json"), job.read("transcript.json"), job.read("silences.json"),
        job.read("hook.json") if job.has("hook.json") else None,
        job.read("products.json") if job.has("products.json") else None,
        tpl, meta.get("bgm"))
    job.write("edl.json", e)
    return {"segments": len(e["segments"]), "duration": e["duration"],
            "zoomed": sum(s["zoom"] > 1 for s in e["segments"]),
            "hook": e["segments"][0]["role"] == "hook" if e["segments"] else False}


def step_captions(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    e = job.read("edl.json")
    words = edl_mod.out_words(e, job.read("transcript.json"))
    ass = cap.build_ass(words, e, tpl["captions"], tpl["cta"], meta["product"])
    job.path("captions.ass").write_text(ass, encoding="utf-8")
    return {"words": len(words), "events": ass.count("\nDialogue:")}


def _out_stem(job: Job) -> str:
    return job.job_id


def step_render(job: Job) -> dict[str, Any]:
    _, tpl = _ctx(job)
    out = get_settings().output_root / f"{_out_stem(job)}.mp4"
    t0 = time.time()
    r = render.render(job.read("edl.json"), tpl, job.dir, out)
    r["seconds"] = round(time.time() - t0, 1)
    job.write("render.json", r)
    return r


def step_thumbnails(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    products = job.read("products.json") if job.has("products.json") else None
    th = render.thumbnails(Path(meta["video"]), job.read("probe.json"), products, tpl,
                           get_settings().output_root, _out_stem(job))
    job.write("thumbnails.json", th)
    return {"thumbnails": th}


RUNNERS: dict[str, Callable[[Job], dict[str, Any]]] = {
    "probe": step_probe, "transcribe": step_transcribe, "retakes": step_retakes,
    "trim": step_trim,
    "detect": step_detect, "hook": step_hook, "edl": step_edl, "captions": step_captions,
    "render": step_render, "thumbnails": step_thumbnails,
}
OUTPUTS = {"probe": "probe.json", "transcribe": "transcript.json", "retakes": "retakes.json",
           "trim": "silences.json",
           "detect": "products.json", "hook": "hook.json", "edl": "edl.json",
           "captions": "captions.ass", "render": "render.json", "thumbnails": "thumbnails.json"}


def run(job: Job, steps: list[str] | None = None, force: bool = False,
        log: Callable[[str], None] = print) -> dict[str, Any]:
    steps = steps or STEPS
    summary: dict[str, Any] = {"job_id": job.job_id, "work_dir": str(job.dir), "steps": {}}
    for name in steps:
        if not force and job.has(OUTPUTS[name]) and name not in ("edl", "captions"):
            summary["steps"][name] = {"skipped": "exists"}
            log(f"[{name}] exists, skipped")
            continue
        t0 = time.time()
        log(f"[{name}] ...")
        res = RUNNERS[name](job)
        res["sec"] = round(time.time() - t0, 1)
        summary["steps"][name] = res
        log(f"[{name}] done in {res['sec']}s")
    full = job.read("summary.json") if job.has("summary.json") else {}
    full.update({k: v for k, v in summary.items() if k != "steps"})
    full.setdefault("steps", {}).update(summary["steps"])
    if job.has("render.json"):
        full["output"] = job.read("render.json")["path"]
    if job.has("thumbnails.json"):
        full["thumbnails"] = [t["path"] for t in job.read("thumbnails.json")]
    job.write("summary.json", full)
    return full
