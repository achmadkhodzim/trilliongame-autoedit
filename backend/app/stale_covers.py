"""List finished jobs whose covers were picked for an old product.

Changing a finished job's product used to redo captions, render and cover but not the
product search, so products.json still names the old product. `--redo ID ...` redoes
those jobs the way the product switch does now (python -m app.stale_covers [--redo ID ...])."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from . import db, posts, worker
from .config import work_dir


def _name(path: Path) -> str | None:
    try:
        v = json.loads(path.read_text(encoding="utf-8")).get("product")
    except (OSError, ValueError, AttributeError):
        return None
    return v.strip() if isinstance(v, str) else None


def stale_jobs() -> list[dict[str, Any]]:
    """Finished jobs whose product search was made for another product than the current one."""
    out = []
    for j in db.list_jobs(limit=1_000_000):
        if j["status"] != "done":
            continue
        d = work_dir() / j["id"]
        now, found = _name(d / "job.json"), _name(d / "products.json")
        if now and found and now != found:
            out.append({"id": j["id"], "product_name": now, "detected_for": found})
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="app.stale_covers", description=__doc__)
    ap.add_argument("--redo", nargs="+", metavar="ID", help="redo these stale jobs")
    args = ap.parse_args(argv)
    stale = {s["id"]: s for s in stale_jobs()}
    posted = {jid for jid in stale if posts.has_posts(jid)}
    for s in stale.values():
        tag = " [posted]" if s["id"] in posted else ""
        print(f"{s['id']}  {s['product_name']}  (covers picked for: {s['detected_for']}){tag}")
    print(f"{len(stale)} job(s) with covers picked for an old product")
    for jid in args.redo or []:
        if jid not in stale:
            print(f"warning: {jid} is not a finished job in the stale list, skipped")
        elif jid in posted:  # same guard as changing a job's product in the dashboard
            print(f"warning: {jid} has upload reports, skipped (remove them first)")
        else:
            worker.redo_product_search(jid)
            print(f"{jid}: queued from captions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
