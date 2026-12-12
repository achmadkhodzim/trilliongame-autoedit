"""autoeditaff CLI.

  autoeditaff run VIDEO --product "Serum X" [--ref photo.jpg] [--bgm music.mp3] [--template t.yaml]
  autoeditaff step hook --job JOB_ID           # re-run one step
  autoeditaff run --job JOB_ID --from edl      # re-run from a step onward
  autoeditaff show JOB_ID                      # print summary.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime
from pathlib import Path

from afstore.products import LinkExists

from . import catalog, llm, notefix, pipeline, shopee
from .config import load_template
from .job import open_job

VIDEO_EXT = {".mp4", ".mov", ".mkv", ".m4v", ".webm"}


def timeline_save(job, keep: list, hook_off: bool, captions: list | None = None) -> dict:
    """Store the hand edits that turn the job's effective keep into ``keep``, plus caption edits
    ``[{s, e, text}]``. ``from_step`` says where the rebuild starts (None: nothing to do)."""
    from . import handedit, trim, wording

    fixes = job.read("fixes.json") if job.has("fixes.json") else None
    info, edl = job.read("probe.json"), job.read("edl.json")
    target = handedit.normalize(keep, info["duration"])
    current = handedit.effective_keep(edl, fixes, float(info["duration"]))
    cuts, restores = handedit.diff(current, target)
    had_off = any(i.get("kind") == "hook_off" for i in handedit.cut_items(fixes))
    hook_changed = bool(hook_off) and not had_off
    stale = (job.has("fixes.json")
             and job.path("edl.json").stat().st_mtime < job.path("fixes.json").stat().st_mtime)
    plan = job.read("wording.json") if job.has("wording.json") else None
    shown = wording.apply(job.read("transcript.json"), plan)
    new, cap_changed = handedit.merge_captions(
        fixes, captions or [], trim.all_words(notefix.caption_transcript(shown, fixes)))
    cut_changed = bool(cuts or restores or hook_changed)
    if cut_changed:
        words = trim.all_words(notefix.caption_transcript(shown, new))
        new = handedit.merge(new, cuts, restores, words, hook_off=hook_off)
    if cut_changed or cap_changed:
        job.write("fixes.json", new)
        if not (cut_changed or stale):
            # words only: the cut in edl.json is still right, so it must not look stale now
            os.utime(job.path("edl.json"))
    from_step = ("hook" if hook_changed else "edl" if cut_changed or stale
                 else "captions" if cap_changed else None)
    return {"changed": from_step is not None, "hook_changed": hook_changed,
            "from_step": from_step, "edits": handedit.hand_items(new)}


def _timeline_cmd(a: argparse.Namespace) -> int:
    from . import handedit, media

    job = open_job(a.job)
    fixes = job.read("fixes.json") if job.has("fixes.json") else None

    def has_hook_off(fx: dict | None) -> bool:
        return any(i.get("kind") == "hook_off" for i in handedit.hand_items(fx))

    def opt(name: str) -> dict | None:
        return job.read(name) if job.has(name) else None

    if a.cmd == "timeline-data":
        info = job.read("probe.json")
        wav = job.path("audio16k.wav")
        levels = media.audio_levels(wav) if info.get("has_audio") and wav.exists() else None
        plan = job.read("wording.json") if job.has("wording.json") else None
        _print(handedit.timeline_data(
            info, job.read("transcript.json"), job.read("edl.json"), fixes, plan, levels,
            Path(info["path"]).exists()))
    elif a.cmd == "cut-parts":
        info, tr, rt = job.read("probe.json"), job.read("transcript.json"), opt("retakes.json")
        cl = None
        if any("start" not in r for r in (rt or {}).get("rejected", [])):
            # held-back clauses saved before their range was: rebuild the clauses
            from . import retakes, trim
            try:
                c = load_template(job.read("job.json").get("template"))["retakes"]
            except (FileNotFoundError, KeyError, ValueError):
                c = {}
            cl = retakes.clauses(trim.all_words(tr), c.get("pause", 0.35), c.get("max_words", 14))
        _print(handedit.cut_parts(
            tr, job.read("edl.json"), fixes, rt, opt("review.json"),
            (opt("silences.json") or {}).get("fillers"), float(info["duration"]),
            opt("wording.json"), opt("verdicts.json"), cl))
    elif a.cmd == "verdict-save":
        from . import verdicts
        new = json.loads(a.json.read_text(encoding="utf-8"))["items"]
        try:
            out = verdicts.merge(opt("verdicts.json"), new, a.user,
                                 datetime.now().isoformat(timespec="seconds"))
        except ValueError as e:
            raise SystemExit(f"ValueError: {e}") from e
        job.write("verdicts.json", out)
        _print({"saved": len(new), "items": len(out["items"])})
    elif a.cmd == "timeline-save":
        target = json.loads(a.keep_file.read_text(encoding="utf-8"))
        try:
            _print(timeline_save(job, target["keep"], a.hook_off, target.get("captions")))
        except ValueError as e:
            raise SystemExit(f"ValueError: {e}") from e
    elif a.cmd == "timeline-reset":
        new = handedit.reset(fixes)
        changed = bool(handedit.cut_items(fixes))
        if changed:
            job.write("fixes.json", new)
        hook = has_hook_off(fixes)
        _print({"changed": changed, "hook_changed": hook,
                "from_step": ("hook" if hook else "edl") if changed else None})
    else:
        info, edl = job.read("probe.json"), job.read("edl.json")
        src = Path(info["path"])
        out, part = job.path("preview.mp4"), job.path("preview.part.mp4")
        for p in (part, out, job.path("preview.json")):
            p.unlink(missing_ok=True)
        try:
            media.run_ffmpeg(media.preview_command(src, info, edl["base_crop"], part))
            os.replace(part, out)
        except Exception:
            part.unlink(missing_ok=True)
            raise
        meta = {"source": str(src), "mtime": os.path.getmtime(src),
                "size": out.stat().st_size}
        job.write("preview.json", meta)
        _print(meta)
    return 0


def _print(obj: object) -> None:
    print(json.dumps(obj, ensure_ascii=False, indent=1))


def _videos(inputs: list[Path]) -> list[Path]:
    out: list[Path] = []
    for p in inputs:
        if p.is_dir():
            out += sorted(f for f in p.iterdir() if f.suffix.lower() in VIDEO_EXT)
        elif p.suffix.lower() in VIDEO_EXT:
            out.append(p)
    return out


def _prompt_for(name: str, tpl: dict) -> str:
    from . import llm

    try:
        cat = llm.product_category(llm.main(tpl), name)
        return f"{cat['category'].strip().lower().rstrip('.')}."
    except llm.LLMError:
        return "product."


def _match_prompt(prods: list[dict], tpl: dict) -> str:
    """Detector prompt covering every candidate's category (cached in the catalog entry)."""
    cats: list[str] = []
    for p in prods:
        if not p.get("detect_prompt"):
            p["detect_prompt"] = _prompt_for(p["name"], tpl)
            catalog.save(p)
        if p["detect_prompt"] not in cats:
            cats.append(p["detect_prompt"])
    return " ".join(cats)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="autoeditaff", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("run", help="run the pipeline (new job, or resume with --job)")
    r.add_argument("video", nargs="?", type=Path)
    r.add_argument("--product", help="product name (Indonesian is fine)")
    r.add_argument("--ref", type=Path, help="product reference photo")
    r.add_argument("--bgm", type=Path, help="background music file")
    r.add_argument("--template", type=Path, help="YAML/JSON template overriding defaults")
    r.add_argument("--job", help="existing job id to resume")
    r.add_argument("--job-id", help="id for a new job (default: timestamp + file name)")
    r.add_argument("--steps", help=f"comma list from: {','.join(pipeline.STEPS)}")
    r.add_argument("--from", dest="from_step", choices=pipeline.STEPS,
                   help="force re-run from this step onward")
    r.add_argument("--force", action="store_true", help="re-run steps even if output exists")

    s = sub.add_parser("step", help="run a single step on an existing job")
    s.add_argument("name", choices=pipeline.STEPS)
    s.add_argument("--job", required=True)

    sh = sub.add_parser("show", help="print a job's summary.json")
    sh.add_argument("job")

    pa = sub.add_parser("product", help="add a product to the catalog from a Shopee link")
    pa.add_argument("url")
    pa.add_argument("--name", help="override the product name")
    pa.add_argument("--ref", type=Path, help="use this photo instead of the link's image")
    pa.add_argument("--to", metavar="PRODUCT_ID",
                    help="add the link to this product (P0012) instead of a new one")

    pp = sub.add_parser("product-page",
                        help="fill name/photo from Shopee page data")
    pp.add_argument("item_id")
    pp.add_argument("--shop")
    pp.add_argument("--title")
    pp.add_argument("--name", help="name a new product this (default: LLM short name of --title)")
    pp.add_argument("--image", help="Shopee image id or susercontent URL")

    ti = sub.add_parser("title", help="suggest a short cover title for a catalog product")
    ti.add_argument("product", help="catalog id")

    m = sub.add_parser("match", help="sort videos by product (compares with catalog photos)")
    m.add_argument("inputs", nargs="+", type=Path, help="video files or folders")
    m.add_argument("--products", nargs="+", required=True, help="catalog ids or Shopee links")
    m.add_argument("--crops-dir", type=Path, help="save each video's clearest product crop here")

    gp = sub.add_parser("guess-product", help="which product a job's take talks about")
    gp.add_argument("--job", required=True)

    nf = sub.add_parser("note-fixes", help="turn a note about a finished edit into fixes "
                        "to confirm (writes note_fixes.json)")
    nf.add_argument("--job", required=True)
    nf.add_argument("--note", required=True)

    td = sub.add_parser("timeline-data", help="timeline editor data for a job (JSON)")
    td.add_argument("--job", required=True)
    cp = sub.add_parser("cut-parts", help="the cut speech runs with their reasons (JSON)")
    cp.add_argument("--job", required=True)
    vs = sub.add_parser("verdict-save", help="store reviewer verdicts on AI cuts (verdicts.json)")
    vs.add_argument("--job", required=True)
    vs.add_argument("--json", type=Path, required=True, help='{"items": [...]}')
    vs.add_argument("--user", default="")
    ts = sub.add_parser("timeline-save", help="store hand edits so the take matches --keep-file")
    ts.add_argument("--job", required=True)
    ts.add_argument("--keep-file", type=Path, required=True)
    ts.add_argument("--hook-off", action="store_true")
    tr_ = sub.add_parser("timeline-reset",
                         help="drop the timeline's cut edits (caption edits stay)")
    tr_.add_argument("--job", required=True)
    mc = sub.add_parser("more-covers", help="add covers from moments not offered yet")
    mc.add_argument("--job", required=True)
    pv = sub.add_parser("preview", help="low-res 9:16 copy of the take for the timeline")
    pv.add_argument("--job", required=True)
    dl = sub.add_parser("download", help="the edit with its cover as the first frames")
    dl.add_argument("--job", required=True)
    dl.add_argument("--cover", type=Path, required=True)
    dl.add_argument("--out", type=Path, required=True)

    b = sub.add_parser("batch", help="match a folder of takes to products, then edit each")
    b.add_argument("inputs", nargs="+", type=Path)
    b.add_argument("--products", nargs="+", required=True)
    b.add_argument("--bgm", type=Path)
    b.add_argument("--template", type=Path)

    rc = sub.add_parser("compare", help="compare a job's cuts with a human reference edit")
    rc.add_argument("reference", type=Path, help="the human-edited video of the same take")
    rc.add_argument("--job", required=True)

    cc = sub.add_parser("cut-check", help="replay the cut rules against the hand fixes")
    cc.add_argument("--save-baseline", action="store_true")
    cc.add_argument("--all", action="store_true",
                    help="also replay jobs without fixes.json (changed / new cuts only)")

    a = ap.parse_args(argv)
    log = lambda m: print(m, file=sys.stderr, flush=True)  # noqa: E731
    tpl = load_template(getattr(a, "template", None))

    if a.cmd == "cut-check":
        from . import cutcheck
        from .config import get_settings

        root = get_settings().media_root
        bp = root / "cut_check.baseline.json"
        base = json.loads(bp.read_text(encoding="utf-8")) \
            if bp.exists() and not a.save_baseline else None
        res = cutcheck.run(root / "work", base, all_jobs=a.all)
        txt = json.dumps(res, ensure_ascii=False, indent=1)
        (root / "cut_check.json").write_text(txt, encoding="utf-8")
        if a.save_baseline:
            bp.write_text(txt, encoding="utf-8")
        _print({"totals": res["totals"], "skipped": res["skipped"]})

        def at(r: dict) -> str:
            t = int(r["src"][0])
            return f"{t // 60}:{t % 60:02d}"

        for j in res["jobs"]:
            for r in j["restores_still_cut"]:
                print(f"{j['job']}  {at(r)}  {r['why']}  | {r['text']}")
        # what the user listens to: AI cuts that came back, and cuts nobody has heard yet
        for j in res["jobs"]:
            tag = "" if j["fixed"] else " (no fixes)"
            for r in j["changed"]:
                print(f"CHANGED {j['job']}{tag}  {at(r)}  | {r['text']}")
            for r in j["new_cuts"]:
                print(f"NEW CUT {j['job']}{tag}  {at(r)}  | {r['text']}")
        return 0
    if a.cmd == "compare":
        from . import refcompare

        job = open_job(a.job)
        meta = job.read("job.json")
        jt = load_template(meta.get("template"))
        if not job.has("reference_transcript.json"):
            job.write("reference_transcript.json", refcompare.transcribe_reference(
                a.reference.resolve(), job.dir, jt["transcribe"], meta["product"]))
        res = refcompare.compare(job.read("transcript.json"),
                                 job.read("reference_transcript.json"),
                                 job.read("silences.json")["keep"])
        job.write("reference_compare.json", res)
        _print({k: v for k, v in res.items() if k != "clauses"})
        return 0
    if a.cmd == "title":
        from . import titles

        p = catalog.get(a.product, llm.main(tpl))
        _print(titles.suggest(p.get("name") or "", p.get("title") or "", llm.main(tpl)))
        return 0
    if a.cmd == "product":
        try:
            _print(catalog.add_from_link(a.url, llm.main(tpl), a.name, a.ref, a.to))
        except LinkExists as e:  # one line for the dashboard to show
            print(e, file=sys.stderr)
            return 3
        return 0
    if a.cmd == "product-page":
        _print(catalog.fill_from_page(a.item_id, a.shop, a.title, a.image, llm.main(tpl),
                                      name=a.name))
        return 0
    if a.cmd in ("match", "batch"):
        prods = [catalog.get(p, llm.main(tpl)) for p in a.products]
        missing = [p["id"] for p in prods if not p.get("ref_photo")]
        if missing:
            ap.error(f"products without a reference photo: {missing} (use `product --ref`)")
        videos = _videos(a.inputs)
        prompt = tpl["detect"].get("prompt") or _match_prompt(prods, tpl)
        matches = catalog.match_videos(videos, prods, prompt, tpl["detect"],
                                       crops_dir=getattr(a, "crops_dir", None))
        (catalog.catalog_dir() / "last_match.json").write_text(
            json.dumps(matches, ensure_ascii=False, indent=1), encoding="utf-8")
        if a.cmd == "match":
            _print(matches)
            return 0
        byid = {p["id"]: p for p in prods}
        results = []
        for mt in matches:
            if not mt["product"]:
                results.append({"video": mt["video"], "error": "no product seen"})
                continue
            p = byid[mt["product"]]
            log(f"== {Path(mt['video']).name} -> {p['name']}")
            job = pipeline.create_job(Path(mt["video"]), p["name"], Path(p["ref_photo"]),
                                      a.bgm, a.template, product_id=p["id"])
            try:
                res = pipeline.run(job, log=log)
                results.append({"video": mt["video"], "product": p["name"],
                                "confident_match": mt["confident"], "job": job.job_id,
                                "output": res.get("output")})
            except Exception as e:  # keep going; report per video
                results.append({"video": mt["video"], "job": job.job_id, "error": str(e)[:300]})
        _print(results)
        return 0

    if a.cmd in ("timeline-data", "cut-parts", "verdict-save", "timeline-save", "timeline-reset",
                 "preview"):
        return _timeline_cmd(a)

    if a.cmd == "download":
        from .package import make_download

        job = open_job(a.job)
        out_cfg = load_template(job.read("job.json").get("template"))["output"]
        video = Path(job.read("render.json")["path"])
        _print(make_download(video, a.cover, a.out, out_cfg))
        return 0

    if a.cmd == "note-fixes":
        job = open_job(a.job)
        jt = load_template(job.read("job.json").get("template"))

        def llm_fn(system: str, user: str, schema: dict) -> object:
            return llm.chat_json(llm.main(jt), system, user, schema, unload=True)

        prop = notefix.propose(a.note, job.read("transcript.json"), job.read("edl.json"),
                               llm_fn)
        job.write("note_fixes.json", prop)
        _print(prop)
        return 0

    if a.cmd == "guess-product":
        job = open_job(a.job)
        g = catalog.guess_product(job.read("transcript.json"), llm.main(tpl))
        job.write("product_guess.json", g)
        _print(g)
        return 0

    if a.cmd == "run":
        if a.job:
            job = open_job(a.job)
            if not job.has("job.json"):
                ap.error(f"job {a.job} not found")
        else:
            if not a.video or not a.product:
                ap.error("a new job needs VIDEO and --product (a name, catalog id or Shopee link)")
            name, ref, pid = a.product, a.ref, None
            if shopee.is_shopee(a.product) or catalog.has(a.product):
                p = catalog.get(a.product, llm.main(tpl))
                pid = p["id"]
                name = p["name"] or ap.error("link has no product name; use `product --name`")
                ref = ref or (Path(p["ref_photo"]) if p.get("ref_photo") else None)
            job = pipeline.create_job(a.video, name, ref, a.bgm, a.template, a.job_id,
                                      product_id=pid)
        steps = a.steps.split(",") if a.steps else list(pipeline.STEPS)
        if a.from_step:
            idx = pipeline.STEPS.index(a.from_step)
            forced = pipeline.STEPS[idx:]
            if a.from_step == "trim":  # product detection does not depend on the cut
                forced = [x for x in forced if x != "detect"]
            pipeline.run(job, [x for x in steps if x not in forced], log=log)
            res = pipeline.run(job, [x for x in steps if x in forced], force=True, log=log)
        else:
            res = pipeline.run(job, steps, force=a.force, log=log)
        _print({k: res.get(k) for k in ("job_id", "work_dir", "output", "thumbnails")}
               | {"steps": res["steps"]})
    elif a.cmd == "more-covers":
        _print(pipeline.more_covers(open_job(a.job)))
    elif a.cmd == "step":
        job = open_job(a.job)
        res = pipeline.run(job, [a.name], force=True, log=log)
        _print(res["steps"][a.name])
    elif a.cmd == "show":
        _print(open_job(a.job).read("summary.json"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
