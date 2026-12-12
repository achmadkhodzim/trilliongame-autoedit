"""Product-matching study, step 1: the test set.

Every batch take (several candidate products) whose product the owner kept or set by hand.
Writes MEDIA_ROOT/study/match/set.json. Run from backend/: PYTHONPATH=. uv run python ../scripts/match_study/build_set.py
"""
import json
from pathlib import Path

from app import db, products as prod
from app.config import work_dir

root = work_dir().parent / "study" / "match"
root.mkdir(parents=True, exist_ok=True)
ps = {p["id"]: p for p in prod.list_products()}
takes = []
for j in db.list_jobs():
    c = j.get("candidates") or []
    if len(c) < 2 or not j.get("product_id") or j["product_id"] not in ps:
        continue
    tx = work_dir() / j["id"] / "transcript.json"
    m = j.get("match_info") or {}
    takes.append({"id": j["id"], "video": j["video"], "video_ok": Path(j["video"]).exists(),
                  "truth": j["product_id"], "candidates": [x for x in c if x in ps],
                  "truth_in_candidates": j["product_id"] in c,
                  "transcript": str(tx) if tx.exists() else None,
                  "old": {"product": m.get("product"), "best": m.get("best"),
                          "confident": m.get("confident")}})
used = sorted({x for t in takes for x in [*t["candidates"], t["truth"]]})
products = {pid: {"name": ps[pid].get("name"), "title": (ps[pid].get("title") or "")[:200],
                  "ref_photo": ps[pid].get("ref_photo"), "detect_prompt": ps[pid].get("detect_prompt")}
            for pid in used}
(root / "set.json").write_text(json.dumps({"takes": takes, "products": products}, ensure_ascii=False, indent=1), encoding="utf-8")
from collections import Counter
print(json.dumps({"takes": len(takes), "videos_missing": sum(not t["video_ok"] for t in takes),
                  "truth_not_in_candidates": sum(not t["truth_in_candidates"] for t in takes),
                  "no_transcript": sum(not t["transcript"] for t in takes), "products": len(products),
                  "cand_sizes": Counter(len(t["candidates"]) for t in takes),
                  "truth_counts": Counter(products[t["truth"]]["name"][:30] for t in takes).most_common(40),
                  "old_correct": sum(t["old"]["product"] == t["truth"] for t in takes),
                  "dir": str(root)}, ensure_ascii=False, indent=1))
