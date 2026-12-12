"""Vision arms, step 1: boxes. Runs one detector over every take's study frames and keeps the
top 3 boxes per frame. Prompt = the candidates' detect prompts joined (as the app does now).

uv run python ../scripts/match_study/detect.py gdino-tiny|gdino-base|yoloe|sam3
"""
import json
import sys
import time
from pathlib import Path

import numpy as np
from common import RESULTS, STUDY, load_set
from PIL import Image

name = sys.argv[1]
MODELS = {"gdino-tiny": "IDEA-Research/grounding-dino-tiny", "gdino-base": "IDEA-Research/grounding-dino-base"}
data = load_set()
P = data["products"]


def prompt_of(t):
    cats = []
    for pid in t["candidates"]:
        c = P[pid].get("detect_prompt") or "product."
        if c not in cats:
            cats.append(c)
    return " ".join(cats)


def frames_of(t):
    d = STUDY / "frames" / t["id"]
    return sorted(d.glob("*.jpg"))


def run_gdino(model_id):
    from autoeditaff.vision import Detector
    det = Detector(model_id, "cuda")

    def f(images, prompt):
        return [[(b, s) for b, s, _ in ds] for ds in det(images, prompt, 0.30, 0.25)]
    return f


def run_yoloe():
    from ultralytics import YOLOE
    m = YOLOE("C:/AIModels/ultralytics/yoloe-11l-seg.pt")
    cache = {}

    def f(images, prompt):
        names = [c.strip() for c in prompt.replace(",", ".").split(".") if c.strip()][:40]
        key = tuple(names)
        if cache.get("k") != key:
            m.set_classes(names, m.get_text_pe(names))
            cache["k"] = key
        out = []
        for r in m.predict([Image.fromarray(im) for im in images], conf=0.1, verbose=False, device=0):
            b = r.boxes
            items = sorted(zip(b.xyxy.tolist(), b.conf.tolist()), key=lambda x: -x[1])[:3]
            out.append(items)
        return out
    return f


fn = run_yoloe() if name == "yoloe" else run_gdino(MODELS[name])
boxes, t0 = {}, time.perf_counter()
for t in data["takes"]:
    fr = frames_of(t)
    pr = prompt_of(t)
    per = []
    for i in range(0, len(fr), 8):
        ims = [np.asarray(Image.open(p).convert("RGB")) for p in fr[i:i + 8]]
        for p, ds in zip(fr[i:i + 8], fn(ims, pr), strict=True):
            per.append({"f": p.name, "boxes": [[round(v, 1) for v in b] + [round(s, 3)] for b, s in ds]})
    boxes[t["id"]] = per
sec = time.perf_counter() - t0
(RESULTS / f"boxes_{name}.json").write_text(json.dumps({"sec": round(sec, 1), "boxes": boxes}), encoding="utf-8")
n = sum(len(v) for v in boxes.values())
print({"detector": name, "sec": round(sec, 1), "sec_per_take": round(sec / len(boxes), 2),
       "frames": n, "frames_with_box": sum(bool(x["boxes"]) for v in boxes.values() for x in v)})
