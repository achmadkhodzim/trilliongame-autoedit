"""Vision arms, step 2: crop each frame's best box, embed crops and reference photos, pick
the candidate with the best top-quartile similarity (as the app does now).

uv run python ../scripts/match_study/embed_match.py <detector> <embedder> <refs,...>
refs: shopee (listing photo) | web (image search) | own (crops from the other confirmed takes)
"""
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
from common import RESULTS, STUDY, load_set, save, score
from PIL import Image

det_name, emb_name, ref_modes = sys.argv[1], sys.argv[2], sys.argv[3].split(",")
EMB = {"siglip2-base": "google/siglip2-base-patch16-224", "siglip2-so400m": "google/siglip2-so400m-patch16-512",
       "dinov3-l": "facebook/dinov3-vitl16-pretrain-lvd1689m"}
data = load_set()
P, takes = data["products"], data["takes"]
boxes = json.loads((RESULTS / f"boxes_{det_name}.json").read_text(encoding="utf-8"))["boxes"]

from transformers import AutoImageProcessor, AutoModel, AutoProcessor  # noqa: E402

mid = EMB[emb_name]
model = AutoModel.from_pretrained(mid, torch_dtype=torch.float16).to("cuda").eval()
proc = AutoProcessor.from_pretrained(mid) if "siglip" in mid else AutoImageProcessor.from_pretrained(mid)


@torch.inference_mode()
def emb(images):
    out = []
    for i in range(0, len(images), 32):
        x = proc(images=images[i:i + 32], return_tensors="pt").to("cuda")
        x = {k: (v.half() if v.dtype == torch.float32 else v) for k, v in x.items()}
        f = model.get_image_features(**x) if "siglip" in mid else model(**x).pooler_output
        f = getattr(f, "pooler_output", f)
        out.append(torch.nn.functional.normalize(f.float(), dim=-1).cpu())
    return torch.cat(out).numpy() if out else np.zeros((0, 1), np.float32)


def crop(im, b, m=0.1):
    x0, y0, x1, y1 = b[:4]
    w, h = x1 - x0, y1 - y0
    W, H = im.size
    return im.crop((max(0, x0 - m * w), max(0, y0 - m * h), min(W, x1 + m * w), min(H, y1 + m * h)))


t0 = time.perf_counter()
crops, cscore = {}, {}  # take -> embeddings of the best box per frame, and their detector scores
for t in takes:
    ims, sc = [], []
    for fr in boxes[t["id"]]:
        if fr["boxes"]:
            im = Image.open(STUDY / "frames" / t["id"] / fr["f"]).convert("RGB")
            ims.append(crop(im, fr["boxes"][0]))
            sc.append(fr["boxes"][0][4])
    crops[t["id"]] = emb(ims)
    cscore[t["id"]] = np.array(sc)
crop_sec = time.perf_counter() - t0

refs = {}
for pid, p in P.items():
    ims = []
    if "shopee" in ref_modes and p.get("ref_photo") and Path(p["ref_photo"]).exists():
        ims.append(Image.open(p["ref_photo"]).convert("RGB"))
    if "web" in ref_modes:
        ims += [Image.open(f).convert("RGB") for f in sorted((STUDY / "web" / pid).glob("*.jpg"))]
    refs[pid] = emb(ims) if ims else None

by_truth = {}
for t in takes:
    by_truth.setdefault(t["truth"], []).append(t["id"])


def own_refs(pid, skip):
    out = []
    for tid in by_truth.get(pid, []):
        if tid == skip or not len(crops[tid]):
            continue
        top = np.argsort(-cscore[tid])[:5]  # the 5 clearest detections of that take
        out.append(crops[tid][top])
    return np.concatenate(out) if out else None


rows = []
for t in takes:
    c = crops[t["id"]]
    if not len(c):
        rows.append({"id": t["id"], "pick": None, "confident": False, "margin": 0, "top": 0})
        continue
    q = []
    for pid in t["candidates"]:
        r = [x for x in (refs[pid], own_refs(pid, t["id"]) if "own" in ref_modes else None) if x is not None]
        if not r:
            q.append(-1.0)
            continue
        s = (c @ np.concatenate(r).T).max(axis=1)  # each crop's best reference
        q.append(float(np.percentile(s, 75)))
    order = np.argsort(q)[::-1]
    best, margin = int(order[0]), float(q[order[0]] - q[order[1]]) if len(q) > 1 else 1.0
    rows.append({"id": t["id"], "pick": t["candidates"][best], "confident": margin >= 0.03,
                 "margin": round(margin, 3), "top": round(q[best], 3)})
sec = time.perf_counter() - t0
name = f"vision_{det_name}_{emb_name}_{'+'.join(ref_modes)}"
s = score(rows, takes)
meta = {"arm": "vision", "detector": det_name, "embedder": emb_name, "refs": ref_modes,
        "embed_sec_per_take": round(crop_sec / len(takes), 2), **s}
save(name, rows, meta)
print(meta)
