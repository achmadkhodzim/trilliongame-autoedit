"""Pipeline steps. Each step reads/writes JSON in the job dir and can be re-run alone."""

from __future__ import annotations

import json
import shutil
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from . import (
    align,
    catalog,
    gpu,
    handedit,
    llm,
    media,
    notefix,
    refs,
    render,
    retakes,
    social,
    transcribe,
    trim,
    vision,
    voice,
    wording,
)
from . import captions as cap
from . import cover as cover_mod
from . import edl as edl_mod
from . import hook as hook_mod
from . import review as review_mod
from . import tagline as tagline_mod
from .config import get_settings, load_template
from .job import Job, open_job

SKIP_REVIEW = "skip_review.json"
STEPS = ["probe", "transcribe", "retakes", "trim", "detect", "hook", "edl", "review", "captions",
         "render", "thumbnails", "cover", "social"]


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


def set_product(job: Job, entry: dict[str, Any]) -> None:
    """Point the job at a catalog product (name, id and Shopee photo)."""
    meta = job.read("job.json")
    meta["product"] = entry["name"]
    meta["product_id"] = entry["id"]
    meta["ref_photo"] = str(Path(entry["ref_photo"]).resolve()) if entry.get("ref_photo") else None
    job.write("job.json", meta)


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
    t = transcribe.hear(wav, tpl["transcribe"], meta["product"],
                       tpl["trim"]["silence_db"])
    job.write("transcript.json", t)
    job.path("transcript.srt").write_text(transcribe.to_srt(t), encoding="utf-8")
    text = " ".join(s["text"] for s in t["segments"])
    return {"words": t["n_words"], "segments": t["n_segments"], "lang": t["language"],
            "preview": text[:160]}


def _trim_inputs(job: Job, tpl: dict[str, Any]) -> dict[str, Any]:
    info = job.read("probe.json")
    c = tpl["trim"]
    wav = job.path("audio16k.wav")
    sil = media.detect_silences(wav, c["silence_db"], c["min_silence"], info["duration"]) \
        if info["has_audio"] else []
    tr = job.read("transcript.json")
    drops = retakes.cut_intervals(job.read("retakes.json"), tr) if job.has("retakes.json") else []
    # word edges follow the audio level (same threshold as the silence detection)
    levels = media.audio_levels(wav) if info["has_audio"] else None
    # the user's confirmed fixes from a redo note: cut these, keep these
    fx = _fixes(job)
    return {"transcript": tr, "silences": sil, "duration": info["duration"], "cfg": c,
            "drops": drops + notefix.cuts(fx), "levels": levels,
            "keeps": notefix.restores(fx)}


def _fixes(job: Job) -> dict[str, Any] | None:
    return job.read("fixes.json") if job.has("fixes.json") else None


def step_trim(job: Job) -> dict[str, Any]:
    _, tpl = _ctx(job)
    a = _trim_inputs(job, tpl)
    plan = trim.plan_trim(a["transcript"], a["silences"], a["duration"], a["cfg"], a["drops"],
                          levels=a["levels"], keeps=a["keeps"] or None)
    job.write("silences.json", plan)
    if job.has("silences.base.json"):  # a fresh trim: the next review starts from this plan
        job.path("silences.base.json").unlink()
    return {k: plan[k] for k in ("duration_in", "duration_kept", "removed", "n_silences_cut",
                                 "n_fillers_cut", "n_retake_cuts", "retake_sec")} | {
        "pieces": len(plan["keep"])}


def ensure_aligned(job: Job, tpl: dict[str, Any]) -> None:
    """Jobs transcribed before word alignment existed get aligned on their next re-plan."""
    if not tpl["transcribe"].get("align", True) or not job.has("transcript.json"):
        return
    tr = job.read("transcript.json")
    if not tr.get("aligned"):
        job.write("transcript.json", align.align_transcript(tr, job.path("audio16k.wav")))


def retakes_llm(tpl: dict[str, Any]) -> dict[str, Any]:
    """The retake judge: `retakes.llm` when set (e.g. Claude on the user's plan) with the main
    `llm` as its fallback, else the main `llm`."""
    own = tpl["retakes"].get("llm")
    return {**own, "fallback": tpl["llm"]} if own else tpl["llm"]


def step_retakes(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    ensure_aligned(job, tpl)
    plan = retakes.plan_retakes(job.read("transcript.json"), meta["product"],
                                retakes_llm(tpl), tpl["retakes"])
    job.write("retakes.json", plan)
    return {"clauses": plan["n_clauses"], "stutters": len(plan["stutters"]),
            "drops": [{k: d[k] for k in ("start", "kind", "text")} for d in plan["drops"]],
            "note": plan["note"], "llm": plan.get("llm")}


def step_detect(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    d = tpl["detect"]
    prompt = d.get("prompt")
    cat = None
    if not prompt:
        try:
            cat = llm.product_category(llm.main(tpl), meta["product"])
            labels = [cat["category"], *cat.get("prompts", [])]
        except llm.LLMError:
            labels = ["product"]
        seen: list[str] = []
        for lbl in labels:
            lbl = lbl.strip().lower().rstrip(".")
            if lbl and lbl not in seen:
                seen.append(lbl)
        prompt = " ".join(f"{lbl}." for lbl in seen[:4])
    entry = catalog.find(meta.get("product_id"), meta["product"])
    if entry:
        try:
            refs.ensure_refs(entry)
        except Exception as e:  # noqa: BLE001 - detect still runs with the photos we have
            print(f"[detect] reference photos: {e!r}")
        photos = refs.cover_refs(entry)
    else:
        photos = [Path(meta["ref_photo"])] if meta.get("ref_photo") else []
    res = vision.analyze_products(Path(meta["video"]), meta["product"], prompt, photos, d)
    gpu.free()
    res["llm_category"] = cat
    job.write("products.json", res)
    return {"prompt": prompt, "frames": res["n_frames"], "visible_ratio": res["visible_ratio"],
            "mean_vis": res["mean_vis"], "top": res["top"][:3]}


def pick_crop_frames(products: dict[str, Any], sim_low: float, min_vis: float, n: int = 5,
                     gap: float = 2.0) -> list[dict[str, Any]]:
    """Frames that clearly show the product (box, similar enough, visible), most visible first,
    at least `gap` s apart, at most `n`."""
    ok = [f for f in products.get("frames", [])
          if f.get("box") and f.get("sim", -1.0) >= sim_low and f.get("vis", 0.0) >= min_vis]
    picked: list[dict[str, Any]] = []
    for f in sorted(ok, key=lambda f: -f["vis"]):
        if len(picked) < n and all(abs(f["t"] - p["t"]) >= gap for p in picked):
            picked.append(f)
    return sorted(picked, key=lambda f: f["t"])


def save_crops(job: Job) -> dict[str, Any]:
    """Keep crops of the product from a take whose product a person confirmed, as reference
    photos for later matching and covers. Needs a detection made for the job's current product."""
    from PIL import Image

    meta, tpl = _ctx(job)
    pid = meta.get("product_id")
    if not pid:
        return {"saved": 0, "product_id": pid}
    if not job.has("products.json"):
        refs.save_job_crops(pid, job.job_id, [])
        return {"saved": 0, "product_id": pid}
    res = job.read("products.json")
    if res.get("product") != meta.get("product"):
        refs.save_job_crops(pid, job.job_id, [])
        return {"saved": 0, "product_id": pid}
    d = tpl["detect"]
    frames = pick_crop_frames(res, d.get("sim_low", 0.60), d.get("min_visibility", 0.20))
    if not frames:
        refs.save_job_crops(pid, job.job_id, [])
        return {"saved": 0, "product_id": pid}
    grab = vision.FrameGrabber(Path(meta["video"]), d["analysis_width"])
    crops = []
    for f in frames:
        img = grab(f["t"])
        h, w = img.shape[:2]
        x0, y0, x1, y1 = f["box"]
        crops.append(Image.fromarray(vision._crop(img, [x0 * w, y0 * h, x1 * w, y1 * h])))
    refs.save_job_crops(pid, job.job_id, crops)
    return {"saved": len(crops), "product_id": pid}


def step_hook(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    products = job.read("products.json") if job.has("products.json") else None
    tr = job.read("transcript.json")
    ex = retakes.cut_intervals(job.read("retakes.json"), tr) if job.has("retakes.json") else []
    fx = _fixes(job)
    if notefix.hook_off(fx):
        h = {"chosen": None, "candidates": [], "note": "hook removed by your redo note"}
        job.write("hook.json", h)
        return {"hook": None, "note": h["note"]}
    ex = ex + notefix.cuts(fx) + handedit.hand_cuts(fx)
    info = job.read("probe.json")
    levels = media.audio_levels(job.path("audio16k.wav")) if info["has_audio"] else None
    h = hook_mod.pick_hook(tr, products, meta["product"], tpl["hook"], llm.main(tpl), exclude=ex,
                           levels=levels, silence_db=tpl["trim"]["silence_db"])
    job.write("hook.json", h)
    c = h["chosen"]
    return {"hook": None if not c else {k: c[k] for k in ("start", "end", "text", "text_score",
                                                          "vis", "score", "reason")},
            "note": h["note"]}


def _build_edl(job: Job, meta: dict[str, Any], tpl: dict[str, Any],
               plan: dict[str, Any]) -> dict[str, Any]:
    probe = job.read("probe.json")
    # the user's timeline edits come last, over whatever the automatic steps planned
    plan = {**plan, "keep": handedit.apply(plan["keep"], _fixes(job), probe["duration"])}
    return edl_mod.build_edl(
        probe, job.read("transcript.json"), plan,
        job.read("hook.json") if job.has("hook.json") else None,
        job.read("products.json") if job.has("products.json") else None,
        tpl, meta.get("bgm"))


def step_edl(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    e = _build_edl(job, meta, tpl, job.read("silences.json"))
    job.write("edl.json", e)
    return {"segments": len(e["segments"]), "duration": e["duration"],
            "zoomed": sum(s["zoom"] > 1 for s in e["segments"]),
            "hook": e["segments"][0]["role"] == "hook" if e["segments"] else False}


def _off_hand(items: list[dict[str, Any]],
              hand: list[tuple[float, float]]) -> list[dict[str, Any]]:
    """Review items whose source range does not touch a hand-edited range (the user's hand
    edits win, so the review must not report changes there)."""
    def touches(i: dict[str, Any]) -> bool:
        src = i.get("src")
        return bool(src) and any(src[0] < e and s < src[1] for s, e in hand)
    return [i for i in items if not touches(i)]


def _kept_sec(e: dict[str, Any]) -> float:
    return sum(b - a for a, b in review_mod.kept_ranges(e))


def _review_summary(r: dict[str, Any]) -> dict[str, Any]:
    return {k: r.get(k) for k in ("status", "note", "n_issues", "n_applied", "removed_sec",
                                  "added_sec", "kept_before", "kept_after")}


def step_review(job: Job) -> dict[str, Any]:
    """Listen back to the cut, re-transcribe it, let the LLM judge what is heard, and apply
    the fixes once (extra drops, edge moves) by re-planning trim + EDL. Never fails the job:
    on any problem the pre-review plan is kept and the reason is logged in review.json."""
    if job.has(SKIP_REVIEW):  # a timeline save already is the final cut: review once, not twice
        job.path(SKIP_REVIEW).unlink()
        return {"status": "skipped", "note": "saved from the timeline"}
    meta, tpl = _ctx(job)
    cfg = tpl.get("review") or {}
    # Always review the plain trim plan, so re-running this step alone does not stack fixes.
    cur = job.read("silences.json")
    if cur.get("reviewed") and job.has("silences.base.json"):
        base = job.read("silences.base.json")
    else:
        base = cur
        job.write("silences.base.json", base)
    e0 = _build_edl(job, meta, tpl, base)
    job.write("silences.json", base)
    job.write("edl.json", e0)
    k_before = round(_kept_sec(e0), 3)  # of the EDL, so it includes the hand edits
    out: dict[str, Any] = {"enabled": bool(cfg.get("enabled", True)), "status": "ok",
                           "note": None, "n_issues": 0, "n_applied": 0, "removed_sec": 0.0,
                           "added_sec": 0.0, "kept_before": k_before,
                           "kept_after": k_before, "applied": [],
                           "issues": [], "rejected": [], "edges": []}
    info = job.read("probe.json")
    if not out["enabled"]:
        out["status"] = "disabled"
    elif not info["has_audio"]:
        out["status"] = "skipped"
        out["note"] = "no audio"
    if out["status"] != "ok":
        job.write("review.json", out)
        return _review_summary(out)
    try:
        a = _trim_inputs(job, tpl)
        fx = _fixes(job)
        hand = handedit.hand_cuts(fx) + handedit.hand_restores(fx)
        ranges = review_mod.kept_ranges(e0)
        wav = job.path("review_preview.wav")
        review_mod.write_preview(job.path("audio16k.wav"), ranges, wav)
        heard = transcribe.hear(wav, tpl["transcribe"], meta["product"],
                                tpl["trim"]["silence_db"])
        hook = job.read("hook.json").get("chosen") if job.has("hook.json") else None
        llm_cfg = {**llm.main(tpl), "think": cfg.get("think", True)}

        def llm_fn(system: str, user: str, schema: dict[str, Any]) -> Any:
            return llm.chat_json(llm_cfg, system, user, schema, unload=True)

        r = review_mod.review_cut(
            heard, e0, a["transcript"], meta["product"], cfg,
            llm_fn if cfg.get("use_llm", True) else None, a["levels"], 0.05,
            a["cfg"]["silence_db"], (hook["start"], hook["end"]) if hook else None)
        r_edges = _off_hand(r["edges"], hand)
        r_issues = _off_hand(r["llm_issues"], hand)
        out.update(note=r["note"], heard_before=r["heard"], edges=r_edges,
                   issues=r_issues, rejected=r["rejected"],
                   n_issues=len(r_edges) + len(r_issues) + len(r["rejected"]))
        out["applied"] = (
            [{"kind": i["kind"], "action": "removed", "text": i["heard"], "reason": i["reason"],
              "sec": i["sec"]} for i in r_issues]
            + [{"kind": i["kind"], "action": "edge moved", "text": i["word"],
                "reason": i["fix"], "sec": round(i["keep"][1] - i["keep"][0], 3)}
               for i in r_edges if i.get("applied")])
        out["n_applied"] = len(out["applied"])
        # never re-cut a part the user asked to put back
        r_drops = notefix.outside([tuple(d) for d in r["drops"]], a["keeps"] + hand)
        if r_drops or r["keeps"]:
            plan = trim.plan_trim(a["transcript"], a["silences"], a["duration"], a["cfg"],
                                  a["drops"] + r_drops, levels=a["levels"],
                                  keeps=a["keeps"] + [tuple(k) for k in r["keeps"]])
            plan.update(reviewed=True, review_drops=r["drops"], review_keeps=r["keeps"])
            e1 = _build_edl(job, meta, tpl, plan)
            job.write("silences.json", plan)
            job.write("edl.json", e1)
            k1 = _kept_sec(e1)
            removed = sum(e - s for s, e in trim.subtract(
                trim.merge(review_mod.kept_ranges(e0)),
                trim.merge(review_mod.kept_ranges(e1))))
            out.update(kept_after=round(k1, 3), removed_sec=round(removed, 3),
                       added_sec=round(k1 - k_before + removed, 3))
            if cfg.get("verify", True):
                review_mod.write_preview(job.path("audio16k.wav"),
                                         review_mod.kept_ranges(e1), wav)
                after = transcribe.transcribe(wav, tpl["transcribe"], meta["product"])
                out["heard_after"] = " ".join(w["w"] for w in trim.all_words(after))
    except Exception as exc:  # never fail the job on review problems
        print(f"[review] skipped: {exc!r}")
        job.write("silences.json", base)
        job.write("edl.json", e0)
        out.update(status="skipped", note=f"review failed, cut kept as planned: {exc!r}"[:300],
                   applied=[], n_applied=0, kept_after=k_before,
                   removed_sec=0.0, added_sec=0.0)
    finally:
        if job.has("review_preview.wav"):
            job.path("review_preview.wav").unlink()
    job.write("review.json", out)
    return _review_summary(out)


def step_captions(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    e = job.read("edl.json")
    tr = job.read("transcript.json")
    fw = tpl["captions"].get("fix_words") or {}
    if fw.get("enabled"):
        plan = job.read("wording.json") if job.has("wording.json") else None
        if not plan or plan.get("key") != wording.key(tr):  # once per transcript
            plan = wording.propose(tr, meta["product"], fw)
            job.write("wording.json", plan)
        tr = wording.apply(tr, plan)
    # the user's own caption fixes (redo notes) go on top
    words = edl_mod.out_words(e, notefix.caption_transcript(tr, _fixes(job)))
    ass = cap.build_ass(words, e, tpl["captions"], tpl["cta"], meta["product"])
    job.path("captions.ass").write_text(ass, encoding="utf-8")
    return {"words": len(words), "events": ass.count("\nDialogue:")}


def _out_stem(job: Job) -> str:
    return job.job_id


def clean_voice(job: Job, meta: dict[str, Any], tpl: dict[str, Any]) -> Path | None:
    """The template's voice clean-up (off / auto / always): measures the background noise
    between words, removes it with DeepFilterNet when asked or when auto finds it noisy, and
    writes voice.json. Returns the clean whole-take track, or None to use the video's sound."""
    cfg = tpl.get("voice") or {}
    if not job.read("probe.json")["has_audio"]:
        return None
    wav = job.path("audio16k.wav")
    if not wav.exists():
        media.extract_audio(Path(meta["video"]), wav)
    profile = voice.noise_profile(media.audio_levels(wav),
                                  trim.all_words(job.read("transcript.json")))
    on, why = voice.decide(cfg, profile)
    rec: dict[str, Any] = {"mode": cfg.get("mode", "off"), **profile, "cleaned": False,
                           "reason": why}
    out = job.path("voice_clean.wav")
    prev = job.read("voice.json") if job.has("voice.json") else {}
    if on:
        exe = voice.exe_path()
        key = {"video": meta["video"], "strength_db": cfg.get("strength_db", 24)}
        if not exe.exists():
            rec["reason"] = f"voice cleaner not found at {exe}; kept the original sound"
        else:
            if not (out.exists() and prev.get("key") == key):
                voice.clean(Path(meta["video"]), out, key["strength_db"], exe)
            rec.update(cleaned=True, key=key)
    elif out.exists():
        out.unlink()  # not used any more; it's a big file
    job.write("voice.json", rec)
    return out if rec["cleaned"] else None


def step_render(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    out = get_settings().output_root / f"{_out_stem(job)}.mp4"
    t0 = time.time()
    clean = clean_voice(job, meta, tpl)
    r = render.render(job.read("edl.json"), tpl, job.dir, out, clean)
    v = job.read("voice.json") if job.has("voice.json") else {}
    r["voice"] = {k: v.get(k) for k in ("mode", "cleaned", "gap_db", "reason")}
    r["seconds"] = round(time.time() - t0, 1)
    job.write("render.json", r)
    return r


def step_thumbnails(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    products = job.read("products.json") if job.has("products.json") else None
    frames_dir = job.dir / "frames"
    speech_end = _speech_end(job)
    faces, looks = _face_checks(meta, tpl, products)
    th = render.thumbnails(Path(meta["video"]), job.read("probe.json"), products, tpl,
                           frames_dir, "frame", speech_end, faces, looks)
    job.write("thumbnails.json", th)
    return {"thumbnails": th}


def _speech_end(job: Job) -> float | None:
    """Where the talent's pose starts: the end of the kept speech (stray words Whisper hears
    in the silence are not in the edit), else the last transcribed word."""
    end = render.edit_end(job.read("edl.json")) if job.has("edl.json") else None
    if end is None and job.has("transcript.json"):
        end = render.last_spoken(job.read("transcript.json"))
    return end


def _face_checks(meta: dict[str, Any], tpl: dict[str, Any], products: dict[str, Any] | None
                 ) -> tuple[render.FaceScores | None, render.Looks | None]:
    """The cover picker's face check (Grounding DINO: is the face clear?) and looks check
    (MediaPipe: eyes open, smile, mouth), sharing the frames they grab."""
    cfg = tpl["thumbnails"]
    if not products:
        return None, None
    from .vision import FrameGrabber, face_scores, look_scores  # torch only when checking

    video, det = Path(meta["video"]), tpl["detect"]
    grab = FrameGrabber(video, det["analysis_width"])
    faces = looks = None
    if cfg.get("face_check", True):
        def faces(times: list[float]) -> dict[float, float]:
            return face_scores(video, times, det, grab)
    if cfg.get("looks", True):
        def looks(times: list[float]) -> dict[float, dict[str, float] | None]:
            return look_scores(video, times, det, grab)
    return faces, looks


def more_covers(job: Job) -> dict[str, Any]:
    """Find other covers: add up to `thumbnails.more` frames from moments not offered yet, drawn
    with the cover's current title and tagline (nothing else re-runs: the tagline, post captions
    and the covers already there stay). Returns {added, total}."""
    meta, tpl = _ctx(job)
    shown = job.read("thumbnails.json") if job.has("thumbnails.json") else []
    products = job.read("products.json") if job.has("products.json") else None
    info = job.read("probe.json")
    faces, looks = _face_checks(meta, tpl, products)
    picks = render.more_cover_picks(shown, products, info["duration"], tpl["thumbnails"],
                                    tpl["detect"]["min_visibility"], _speech_end(job),
                                    faces, looks)
    if not picks:
        return {"added": 0, "total": len(shown)}
    new = render.grab_thumbnails(Path(meta["video"]), info, picks, tpl["thumbnails"],
                                 tpl["output"], job.dir / "frames", "frame",
                                 start=len(shown) + 1)
    out_dir = get_settings().output_root
    outs = [out_dir / f"{_out_stem(job)}_thumb{k}.jpg"
            for k in range(len(shown) + 1, len(shown) + len(new) + 1)]
    frames = [Path(t["path"]) for t in new]
    state = job.read("cover.json") if job.has("cover.json") else None
    overflow: list[bool] = [False] * len(new)
    out_dir.mkdir(parents=True, exist_ok=True)
    if state and state.get("template"):
        cfg = tpl["cover"]
        infos = cover_mod.render_covers_info(frames, state["title"], state.get("tagline"),
                                             state["template"], outs, cfg.get("quality", 92),
                                             {"blur": cfg.get("blur", 40)})
        overflow = [bool(i.get("overflow")) for i in infos]
    else:  # covers off or drawn plain: the new ones are plain frames too
        for src, dst in zip(frames, outs, strict=True):
            shutil.copyfile(src, dst)
    job.write("thumbnails.json", [*shown, *new])
    if state:
        state["covers"] = [*state.get("covers", []), *(str(p) for p in outs)]
        state["overflow"] = [*state.get("overflow", []), *overflow]
        job.write("cover.json", state)
    full = job.read("summary.json") if job.has("summary.json") else {}
    full["thumbnails"] = state["covers"] if state else [t["path"] for t in [*shown, *new]]
    job.write("summary.json", full)
    return {"added": len(new), "total": len(shown) + len(new)}


def merge_cover_state(old: dict[str, Any] | None, picked: dict[str, Any]) -> dict[str, Any]:
    """Combine a fresh tagline pick with any previous cover.json; user edits always win."""
    if old and old.get("edited"):
        return {"tagline": old.get("tagline"), "source": old.get("source"), "edited": True,
                "start": old.get("start"), "end": old.get("end"), "needs_review": False}
    return {"tagline": picked.get("text"), "source": picked["source"], "edited": False,
            "start": picked.get("start"), "end": picked.get("end"),
            "needs_review": bool(picked.get("needs_review", picked["source"] == "none"))}


def _frames_are_plain(job: Job, frames: list[Path], outs: list[Path]) -> bool:
    root = (job.dir / "frames").resolve()
    out_set = {o.resolve() for o in outs}
    for f in frames:
        r = f.resolve()
        if r in out_set or root not in r.parents:
            return False
    return True


def step_cover(job: Job) -> dict[str, Any]:
    meta, tpl = _ctx(job)
    cfg = tpl["cover"]
    out_dir = get_settings().output_root
    frames = [Path(t["path"]) for t in job.read("thumbnails.json")]
    outs = [out_dir / f"{_out_stem(job)}_thumb{k}.jpg" for k in range(1, len(frames) + 1)]
    if not _frames_are_plain(job, frames, outs):
        # legacy job: thumbnails.json points at finished covers; redraw plain frames first
        print("[cover] thumbnails are not plain frames, regenerating")
        step_thumbnails(job)
        frames = [Path(t["path"]) for t in job.read("thumbnails.json")]
        outs = [out_dir / f"{_out_stem(job)}_thumb{k}.jpg" for k in range(1, len(frames) + 1)]
    entry = catalog.find(meta.get("product_id"), meta["product"])
    title = catalog.cover_title(entry, meta["product"])
    old = job.read("cover.json") if job.has("cover.json") else None

    def copy_plain() -> None:
        out_dir.mkdir(parents=True, exist_ok=True)
        for src, dst in zip(frames, outs, strict=True):
            shutil.copyfile(src, dst)

    if not cfg.get("enabled", True):
        copy_plain()
        state = merge_cover_state(old, {"text": None, "source": "none", "needs_review": False})
        state["template"] = None
    else:
        if old and old.get("edited"):
            picked: dict[str, Any] = {}
        else:
            try:
                picked = tagline_mod.pick_tagline(job.read("transcript.json"),
                                                  job.read("edl.json"), meta["product"], cfg,
                                                  llm.main(tpl))
            except Exception as exc:  # never fail the job on tagline problems
                print(f"[cover] tagline failed: {exc!r}")
                picked = {"text": None, "source": "none", "needs_review": True}
        state = merge_cover_state(old, picked)
        try:
            infos = cover_mod.render_covers_info(frames, title, state["tagline"],
                                                 cfg["template"], outs, cfg.get("quality", 92),
                                                 {"blur": cfg.get("blur", 40)})
            state["template"] = cfg["template"]
            state["overflow"] = [bool(i.get("overflow")) for i in infos]
            if any(state["overflow"]):
                print("[cover] template text overflowed on some covers")
                state["needs_review"] = True
        except Exception as exc:  # e.g. Chromium missing: ship plain frames, flag for review
            print(f"[cover] render failed, using plain frames: {exc!r}")
            copy_plain()
            state["template"] = None
            state["overflow"] = []
            state["needs_review"] = True
    state["title"] = title
    state["covers"] = [str(p) for p in outs]
    # A cover whose frame does not show the product (fallback frame) needs a look.
    shown = [bool(t.get("product_confirmed", True)) for t in job.read("thumbnails.json")]
    state["product_shown"] = shown
    if shown and not shown[0]:
        state["needs_review"] = True
    job.write("cover.json", state)
    return {k: state[k] for k in ("title", "tagline", "source", "needs_review")}


def step_social(job: Job) -> dict[str, Any]:
    """Post captions for TikTok/Shopee -> social.json. Never fails the job."""
    marker = job.path("social_request.json")
    request: Any = {}
    try:
        if marker.exists():
            request = json.loads(marker.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        request = {}
    finally:
        marker.unlink(missing_ok=True)
    if not isinstance(request, dict):
        request = {}
    old = job.read("social.json") if job.has("social.json") else {}
    if not isinstance(old, dict):
        old = {}
    old_platforms = old.get("platforms") if isinstance(old.get("platforms"), dict) else {}
    attempts = int(old.get("attempts") or 0) + 1
    created = time.strftime("%Y-%m-%dT%H:%M:%S")
    try:
        meta, tpl = _ctx(job)
        soc = tpl["social"]
        platforms = list(request.get("platforms") or soc["platforms"])
        mode = request.get("mode") or soc["mode"]
        try:
            entry = catalog.find(meta.get("product_id"), meta["product"]) or {}
        except Exception:  # noqa: BLE001 - template captions still work from the job's own name
            entry = {}
        product = {"name": entry.get("name") or meta["product"],
                   "title": entry.get("title") or "",
                   "cover_title": entry.get("cover_title") or ""}
        spoken = ""
        try:
            if job.has("transcript.json") and job.has("edl.json"):
                spoken = tagline_mod.spoken_text(job.read("transcript.json"), job.read("edl.json"))
        except Exception:  # noqa: BLE001 - no spoken words: no benefits, still a caption
            spoken = ""
        product_id = entry.get("id") or meta.get("product_id")
        sibling_ids: list[str] = []
        try:
            conn = catalog.db()
        except Exception:  # noqa: BLE001 - no dashboard database: fall back
            conn = None
        try:
            variety = social.variety_key(conn, job.job_id, product_id)
            if conn is not None and product_id:
                try:
                    sibling_ids = [j for j in social.product_job_ids(conn, product_id)
                                   if j != job.job_id]
                except Exception:  # noqa: BLE001 - no jobs table
                    sibling_ids = []
        finally:
            if conn is not None:
                conn.close()
        siblings = social.sibling_captions(job.dir.parent, sibling_ids)
        log_path = get_settings().media_root / "logs" / "social_ai.jsonl"
        log_path.parent.mkdir(parents=True, exist_ok=True)
        cfg = {**soc, "timeout": soc.get("timeout", 120)}
        if tpl.get("ai", {}).get("bin"):
            cfg["bin"] = tpl["ai"]["bin"]
        result = social.make_social(product, spoken, variety, siblings, cfg, platforms, mode,
                                    log_path=log_path)
        result["platforms"] = {**{k: v for k, v in old_platforms.items()
                                  if k not in platforms}, **result["platforms"]}
    except Exception as exc:  # noqa: BLE001 - a caption failure must never fail the job
        print(f"[social] failed: {exc!r}", file=sys.stderr, flush=True)
        result = {"prompt_version": social.SOCIAL_PROMPT_VERSION, "error": repr(exc)[:300],
                  "platforms": old_platforms}
    result["created"] = created
    result["attempts"] = attempts
    job.write("social.json", result)
    return {"mode": result.get("mode"),
            "sources": {p: v.get("source") for p, v in result["platforms"].items()}}


RUNNERS: dict[str, Callable[[Job], dict[str, Any]]] = {
    "probe": step_probe, "transcribe": step_transcribe, "retakes": step_retakes,
    "trim": step_trim,
    "detect": step_detect, "hook": step_hook, "edl": step_edl, "review": step_review,
    "captions": step_captions,
    "render": step_render, "thumbnails": step_thumbnails, "cover": step_cover,
    "social": step_social,
}
OUTPUTS = {"probe": "probe.json", "transcribe": "transcript.json", "retakes": "retakes.json",
           "trim": "silences.json",
           "detect": "products.json", "hook": "hook.json", "edl": "edl.json",
           "review": "review.json",
           "captions": "captions.ass", "render": "render.json", "thumbnails": "thumbnails.json",
           "cover": "cover.json", "social": "social.json"}


def run(job: Job, steps: list[str] | None = None, force: bool = False,
        log: Callable[[str], None] = print) -> dict[str, Any]:
    steps = steps or STEPS
    summary: dict[str, Any] = {"job_id": job.job_id, "work_dir": str(job.dir), "steps": {}}
    for name in steps:
        if not force and job.has(OUTPUTS[name]) and name not in ("edl", "captions"):
            log(f"[{name}] exists, skipped")
            prev = (job.read("summary.json").get("steps", {}).get(name)
                    if job.has("summary.json") else None)
            if not prev:
                summary["steps"][name] = {"skipped": "exists"}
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
    if job.has("cover.json"):
        full["thumbnails"] = job.read("cover.json")["covers"]
    elif job.has("thumbnails.json"):
        full["thumbnails"] = [t["path"] for t in job.read("thumbnails.json")]
    job.write("summary.json", full)
    return full
