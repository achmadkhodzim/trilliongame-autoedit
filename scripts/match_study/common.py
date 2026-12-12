"""Shared bits for the product-matching study (scripts/match_study)."""
import json
import os
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "engine"))


def media_root() -> Path:
    return Path(os.environ.get("MEDIA_ROOT") or REPO / "media").resolve()


STUDY = media_root() / "study" / "match"
RESULTS = STUDY / "results"
RESULTS.mkdir(parents=True, exist_ok=True)


def load_set() -> dict:
    return json.loads((STUDY / "set.json").read_text(encoding="utf-8"))


def transcript_text(path: str) -> str:
    t = json.loads(Path(path).read_text(encoding="utf-8"))
    return " ".join(s.get("text", "").strip() for s in t.get("segments", []))


def save(name: str, rows: list[dict], meta: dict) -> Path:
    p = RESULTS / f"{name}.json"
    p.write_text(json.dumps({"meta": meta, "rows": rows}, ensure_ascii=False, indent=1), encoding="utf-8")
    return p


def score(rows: list[dict], takes: list[dict]) -> dict:
    """rows: {id, pick (product id or None), confident (bool)}."""
    truth = {t["id"]: t["truth"] for t in takes}
    listed = {t["id"]: t["truth_in_candidates"] for t in takes}
    n = len(rows)

    def ok(r):  # a product that is not on the batch's list: "none" is the right answer
        return r["pick"] == truth[r["id"]] or (r["pick"] is None and not listed[r["id"]])

    right = sum(ok(r) for r in rows)
    none = sum(r["pick"] is None and listed[r["id"]] for r in rows)
    wrong = n - right - none
    conf = [r for r in rows if r.get("confident") and r["pick"] is not None]
    conf_wrong = sum(not ok(r) for r in conf)
    return {"n": n, "right": right, "acc": round(right / n, 3) if n else 0, "none": none, "wrong": wrong,
            "confident": len(conf), "confident_wrong": conf_wrong}


class Timer:
    def __enter__(self):
        self.t = time.perf_counter()
        return self

    def __exit__(self, *a):
        self.s = time.perf_counter() - self.t
