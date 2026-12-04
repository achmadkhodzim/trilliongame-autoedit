"""Score retake plans against human reference edits (word level, no rendering).

uv run --project engine python scripts/eval_cuts.py <job id> [<job id> ...] [--mode script|rules]
Each job needs reference_transcript.json (autoeditaff compare <ref video> --job <id>).
Writes nothing to the job; prints agreement and the words where we differ.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from autoeditaff import refcompare, retakes
from autoeditaff.config import load_template
from autoeditaff.trim import all_words

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("jobs", nargs="+")
    ap.add_argument("--mode", default="script")
    ap.add_argument("--votes", type=int, default=None)
    a = ap.parse_args()
    for jid in a.jobs:
        w = ROOT / "media" / "work" / jid
        rd = lambda f: json.loads((w / f).read_text(encoding="utf8"))  # noqa: E731
        meta, tr = rd("job.json"), rd("transcript.json")
        tpl = load_template(meta.get("template"))
        cfg = {**tpl["retakes"], "mode": a.mode}
        if a.votes:
            cfg["votes"] = a.votes
        plan = retakes.plan_retakes(tr, meta["product"], tpl["llm"], cfg)
        words = all_words(tr)
        cut = {i for i, x in enumerate(words) if any(
            s <= (x["s"] + x["e"]) / 2 <= e for s, e in retakes.cut_intervals(plan, tr))}
        ours = [i not in cut for i in range(len(words))]
        ref = refcompare.kept_by_reference(words, all_words(rd("reference_transcript.json")))
        agree = sum(x == y for x, y in zip(ref, ours, strict=True)) / len(words)
        print(f"== {jid} mode={plan.get('mode', a.mode)} agree={agree:.3f} "
              f"ref_cut={len(words) - sum(ref)} our_cut={len(cut)} note={plan.get('note')}")
        print(" ".join(x["w"] if r == o else f"{x['w']}[{'R' if r else '-'}{'O' if o else '-'}]"
                       for x, r, o in zip(words, ref, ours, strict=True)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
