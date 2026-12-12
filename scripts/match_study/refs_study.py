"""Which reference photos work best, for matching and for covers (GDINO base boxes, SigLIP 2 so400m).

Reference sets: shopee (the product's photo), links (every link's main photo), web (image search),
webx (web photos cross-checked: kept only if close to one of the product's link/shopee photos),
own (crops from the other confirmed takes of the product).

Two scores:
- match: pick among the take's candidates (as embed_match.py).
- cover: per product, AUC of "frame crop shows this product" vs crops from other products' takes,
  scored by similarity to the product's references (how well frames with the product rank above
  frames without it, which is what picking a cover frame needs).
"""
import json
import sys
from pathlib import Path

import numpy as np
import torch
from common import RESULTS, STUDY, load_set
from PIL import Image
from transformers import AutoModel, AutoProcessor

WEBX_MIN = float(sys.argv[1]) if len(sys.argv) > 1 else 0.80
data = load_set()
P, takes = data["products"], data["takes"]
boxes = json.loads((RESULTS / "boxes_gdino-base.json").read_text(encoding="utf-8"))["boxes"]
mid = "google/siglip2-so400m-patch16-512"
model = AutoModel.from_pretrained(mid, torch_dtype=torch.float16).to("cuda").eval()
proc = AutoProcessor.from_pretrained(mid)


@torch.inference_mode()
def emb(images):
    out = []
    for i in range(0, len(images), 32):
        x = proc(images=images[i:i + 32], return_tensors="pt").to("cuda")
        x = {k: (v.half() if v.dtype == torch.float32 else v) for k, v in x.items()}
        f = model.get_image_features(**x)
        f = getattr(f, "pooler_output", f)
        out.append(torch.nn.functional.normalize(f.float(), dim=-1).cpu())
    return torch.cat(out).numpy() if out else None


def crop(im, b, m=0.1):
    x0, y0, x1, y1 = b[:4]
    w, h = x1 - x0, y1 - y0
    W, H = im.size
    return im.crop((max(0, x0 - m * w), max(0, y0 - m * h), min(W, x1 + m * w), min(H, y1 + m * h)))


cache = RESULTS / "crops_gdino-base_so400m.npz"
if cache.exists():
    z = np.load(cache, allow_pickle=True)
    crops, cscore = z["crops"].item(), z["cscore"].item()
else:
    crops, cscore = {}, {}
    for t in takes:
        ims, sc = [], []
        for fr in boxes[t["id"]]:
            if fr["boxes"]:
                ims.append(crop(Image.open(STUDY / "frames" / t["id"] / fr["f"]).convert("RGB"), fr["boxes"][0]))
                sc.append(fr["boxes"][0][4])
        e = emb(ims)
        crops[t["id"]] = e if e is not None else np.zeros((0, 1152), np.float32)
        cscore[t["id"]] = np.array(sc)
    np.savez(cache, crops=np.array(crops, dtype=object), cscore=np.array(cscore, dtype=object))


def imgs(d):
    return [Image.open(f).convert("RGB") for f in sorted(Path(d).glob("*.jpg"))]


src = {}
for pid, p in P.items():
    s = {"shopee": emb([Image.open(p["ref_photo"]).convert("RGB")]) if p.get("ref_photo") and Path(p["ref_photo"]).exists() else None,
         "links": emb(imgs(STUDY / "links" / pid)), "web": emb(imgs(STUDY / "web" / pid))}
    anchor = [x for x in (s["shopee"], s["links"]) if x is not None]
    if s["web"] is not None and anchor:
        a = np.concatenate(anchor)
        keep = (s["web"] @ a.T).max(axis=1) >= WEBX_MIN
        s["webx"] = s["web"][keep] if keep.any() else None
    else:
        s["webx"] = None
    src[pid] = s

by_truth = {}
for t in takes:
    by_truth.setdefault(t["truth"], []).append(t["id"])


def own(pid, skip):
    out = [crops[tid][np.argsort(-cscore[tid])[:5]] for tid in by_truth.get(pid, []) if tid != skip and len(crops[tid])]
    return np.concatenate(out) if out else None


def refs(pid, modes, skip):
    r = [own(pid, skip) if m == "own" else src[pid].get(m) for m in modes]
    r = [x for x in r if x is not None]
    return np.concatenate(r) if r else None


def match(modes):
    right = sure_wrong = 0
    for t in takes:
        c = crops[t["id"]]
        q = []
        for pid in t["candidates"]:
            r = refs(pid, modes, t["id"])
            q.append(float(np.percentile((c @ r.T).max(axis=1), 75)) if r is not None and len(c) else -1)
        o = np.argsort(q)[::-1]
        pick = t["candidates"][o[0]]
        ok = pick == t["truth"]
        right += ok
        sure_wrong += (not ok) and (q[o[0]] - q[o[1]] >= 0.03)
    return right / len(takes), sure_wrong


def auc(pos, neg):
    s = np.concatenate([pos, neg])
    r = s.argsort().argsort() + 1
    return (r[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg))


rng = np.random.default_rng(0)


def cover(modes):
    aucs = []
    for pid, tids in by_truth.items():
        for tid in tids:
            r = refs(pid, modes, tid)
            if r is None or not len(crops[tid]):
                continue
            others = [x for x in takes if x["truth"] != pid and len(crops[x["id"]])]
            neg = np.concatenate([crops[x["id"]] for x in rng.choice(others, size=min(15, len(others)), replace=False)])
            pos = (crops[tid] @ r.T).max(axis=1)
            aucs.append(auc(pos, (neg @ r.T).max(axis=1)))
    return float(np.mean(aucs))


kept = {pid: (0 if s["web"] is None else len(s["web"]), 0 if s["webx"] is None else len(s["webx"])) for pid, s in src.items()}
print(f"web photos kept after cross-check (>= {WEBX_MIN}): {sum(k[1] for k in kept.values())} of {sum(k[0] for k in kept.values())}")
for modes in (["shopee"], ["links"], ["web"], ["webx"], ["shopee", "links"], ["shopee", "links", "webx"],
              ["shopee", "links", "web"], ["own"], ["own", "shopee"], ["own", "shopee", "links"], ["own", "shopee", "links", "webx"]):
    a, w = match(modes)
    print(f"{'+'.join(modes):28s} match {a:.3f}  sure-wrong {w:3d}  cover-AUC {cover(modes):.3f}")
