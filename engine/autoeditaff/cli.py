"""autoeditaff CLI.

  autoeditaff run VIDEO --product "Serum X" [--ref photo.jpg] [--bgm music.mp3] [--template t.yaml]
  autoeditaff step hook --job JOB_ID           # re-run one step
  autoeditaff run --job JOB_ID --from edl      # re-run from a step onward
  autoeditaff show JOB_ID                      # print summary.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import pipeline
from .job import open_job


def _print(obj: object) -> None:
    print(json.dumps(obj, ensure_ascii=False, indent=1))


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

    a = ap.parse_args(argv)
    log = lambda m: print(m, file=sys.stderr, flush=True)  # noqa: E731

    if a.cmd == "run":
        if a.job:
            job = open_job(a.job)
            if not job.has("job.json"):
                ap.error(f"job {a.job} not found")
        else:
            if not a.video or not a.product:
                ap.error("a new job needs VIDEO and --product")
            job = pipeline.create_job(a.video, a.product, a.ref, a.bgm, a.template, a.job_id)
        steps = a.steps.split(",") if a.steps else list(pipeline.STEPS)
        if a.from_step:
            idx = pipeline.STEPS.index(a.from_step)
            forced = pipeline.STEPS[idx:]
            pipeline.run(job, [x for x in steps if x not in forced], log=log)
            res = pipeline.run(job, [x for x in steps if x in forced], force=True, log=log)
        else:
            res = pipeline.run(job, steps, force=a.force, log=log)
        _print({k: res.get(k) for k in ("job_id", "work_dir", "output", "thumbnails")}
               | {"steps": res["steps"]})
    elif a.cmd == "step":
        job = open_job(a.job)
        res = pipeline.run(job, [a.name], force=True, log=log)
        _print(res["steps"][a.name])
    elif a.cmd == "show":
        _print(open_job(a.job).read("summary.json"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
