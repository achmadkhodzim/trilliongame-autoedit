"""Product visibility per sampled frame.

Grounding DINO finds candidate boxes for an English prompt; SigLIP 2 re-scores each crop
against the reference photo (or the product name as text). Visibility combines detector
confidence, similarity, box size, centering and sharpness.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from . import gpu
from .media import frame_at, iter_frames, probe


def _sharpness(gray: np.ndarray) -> float:
    g = gray.astype(np.float32)
    lap = (-4 * g[1:-1, 1:-1] + g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:])
    return float(lap.var()) if lap.size else 0.0


def _crop(img: np.ndarray, box: list[float], margin: float = 0.1) -> np.ndarray:
    h, w = img.shape[:2]
    x0, y0, x1, y1 = box
    mx, my = (x1 - x0) * margin, (y1 - y0) * margin
    xa, ya = int(max(0, x0 - mx)), int(max(0, y0 - my))
    xb, yb = int(min(w, x1 + mx)), int(min(h, y1 + my))
    return img[ya:max(ya + 2, yb), xa:max(xa + 2, xb)]


class Detector:
    def __init__(self, model_id: str, dev: str):
        import torch
        from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor

        self.torch = torch
        self.dev = dev
        self.proc = AutoProcessor.from_pretrained(model_id)
        self.model = AutoModelForZeroShotObjectDetection.from_pretrained(model_id).to(dev).eval()

    def __call__(self, images: list[np.ndarray], prompt: str, box_thr: float,
                 text_thr: float) -> list[list[tuple[list[float], float, str]]]:
        pil = [Image.fromarray(im) for im in images]
        inputs = self.proc(images=pil, text=[prompt] * len(pil), return_tensors="pt").to(self.dev)
        with self.torch.inference_mode(), self.torch.autocast(
                "cuda", dtype=self.torch.float16, enabled=self.dev == "cuda"):
            out = self.model(**inputs)
        sizes = [(im.shape[0], im.shape[1]) for im in images]
        pp = self.proc.post_process_grounded_object_detection
        try:
            res = pp(out, inputs.input_ids, threshold=box_thr, text_threshold=text_thr,
                     target_sizes=sizes)
        except TypeError:  # older transformers
            res = pp(out, inputs.input_ids, box_threshold=box_thr, text_threshold=text_thr,
                     target_sizes=sizes)
        batch = []
        for r in res:
            labels = r.get("text_labels", r.get("labels", []))
            dets = [(b.tolist(), float(s), str(lbl))
                    for b, s, lbl in zip(r["boxes"], r["scores"], labels, strict=False)]
            dets.sort(key=lambda d: -d[1])
            batch.append(dets[:3])
        return batch


class Similarity:
    def __init__(self, model_id: str, dev: str):
        import torch
        from transformers import AutoModel, AutoProcessor

        self.torch = torch
        self.dev = dev
        self.proc = AutoProcessor.from_pretrained(model_id)
        self.model = AutoModel.from_pretrained(model_id).to(dev).eval()

    def image_emb(self, images: list[np.ndarray | Image.Image]) -> Any:
        pil = [im if isinstance(im, Image.Image) else Image.fromarray(im) for im in images]
        inputs = self.proc(images=pil, return_tensors="pt").to(self.dev)
        with self.torch.inference_mode():
            f = self.model.get_image_features(**inputs)
        f = getattr(f, "pooler_output", f)
        return f / f.norm(dim=-1, keepdim=True)

    def text_emb(self, text: str) -> Any:
        inputs = self.proc(text=[text], padding="max_length", max_length=64,
                           return_tensors="pt").to(self.dev)
        with self.torch.inference_mode():
            f = self.model.get_text_features(**inputs)
        f = getattr(f, "pooler_output", f)
        return f / f.norm(dim=-1, keepdim=True)

    def text_prob(self, img_emb: Any, txt_emb: Any) -> list[float]:
        m = self.model
        logits = (img_emb @ txt_emb.T) * m.logit_scale.exp() + m.logit_bias
        return self.torch.sigmoid(logits).squeeze(-1).float().cpu().tolist()


def ref_sims(crop_emb: Any, ref_emb: Any) -> list[float]:
    """Per crop, its best cosine over all reference photos (both L2-normalised, rows = images)."""
    return (crop_emb @ ref_emb.T).max(dim=1).values.float().cpu().tolist()


def _embed_refs(sim: Similarity, photos: list[Path]) -> Any:
    """Embeddings of the reference photos that still exist (batches of 32), or None."""
    imgs = []
    for p in photos:
        try:
            with Image.open(p) as im:
                imgs.append(im.convert("RGB"))
        except (OSError, ValueError):  # missing, vanished or truncated photo: skip it
            continue
    if not imgs:
        return None
    parts = [sim.image_emb(imgs[i:i + 32]) for i in range(0, len(imgs), 32)]
    return parts[0] if len(parts) == 1 else sim.torch.cat(parts)


@gpu.turn()
def analyze_products(video: Path, product: str, prompt: str, ref_photos: list[Path],
                     cfg: dict[str, Any]) -> dict[str, Any]:
    gpu.prepare_cuda_dlls()
    dev = gpu.device()
    det = Detector(cfg["model"], dev)
    sim = Similarity(cfg["similarity_model"], dev)
    ref = _embed_refs(sim, ref_photos)
    txt = sim.text_emb(f"a photo of {product}")

    raw: list[dict[str, Any]] = []
    batch: list[tuple[float, np.ndarray]] = []
    fh = fw = 0

    def flush() -> None:
        nonlocal fh, fw
        imgs = [im for _, im in batch]
        fh, fw = imgs[0].shape[:2]
        dets = det(imgs, prompt, cfg["box_threshold"], cfg["text_threshold"])
        crops, owners = [], []
        for (t, im), ds in zip(batch, dets, strict=True):
            entry = {"t": round(t, 2), "cands": []}
            for box, conf, label in ds:
                c = _crop(im, box)
                crops.append(c)
                owners.append((entry, box, conf, label, c))
            raw.append(entry)
        if crops:
            emb = sim.image_emb(crops)
            sims = ref_sims(emb, ref) if ref is not None else sim.text_prob(emb, txt)
            for (entry, box, conf, label, c), s in zip(owners, sims, strict=True):
                gray = c.mean(axis=2)
                entry["cands"].append({"box": box, "conf": conf, "label": label,
                                       "sim": float(s), "sharp": _sharpness(gray)})
        batch.clear()

    for t, frame in iter_frames(video, cfg["sample_fps"], cfg["analysis_width"]):
        batch.append((t, frame))
        if len(batch) == 8:
            flush()
    if batch:
        flush()
    return score_frames(raw, fw, fh, ref is not None, cfg, product, prompt, ref_photos)


@gpu.turn()
class FrameGrabber:
    """Frames of one video at given times, each grabbed once (the face and looks checks ask
    for the same moments)."""

    def __init__(self, video: Path, width: int) -> None:
        self.video, self.width = video, width
        self.info = probe(video)
        self._cache: dict[float, np.ndarray] = {}

    def __call__(self, t: float) -> np.ndarray:
        if t not in self._cache:
            self._cache[t] = frame_at(self.video, t, self.width, self.info)
        return self._cache[t]


def face_scores(video: Path, times: list[float], cfg: dict[str, Any],
                grab: FrameGrabber | None = None) -> dict[float, float]:
    """How clearly a face shows at each time: the detector's best 'face' score (0 when none).
    A face hidden behind a product held up to it scores low (~0.35 vs ~0.85 when clear)."""
    if not times:
        return {}
    gpu.prepare_cuda_dlls()
    det = Detector(cfg["model"], gpu.device())
    grab = grab or FrameGrabber(video, cfg["analysis_width"])
    imgs = [grab(t) for t in times]
    found = det(imgs, "face.", 0.2, 0.2)
    return {t: round(max((s for _, s, _ in ds), default=0.0), 3)
            for t, ds in zip(times, found, strict=True)}


FACE_LANDMARKER = Path(r"C:\AIModels\mediapipe\face_landmarker.task")
_landmarker: Any = None


def _face_landmarker() -> Any:
    """MediaPipe's face landmarker with blendshapes (CPU, ~6 ms a frame), or None when the
    model file is missing ($env:FACE_LANDMARKER overrides the path)."""
    global _landmarker
    if _landmarker is None:
        import os

        path = Path(os.environ.get("FACE_LANDMARKER") or FACE_LANDMARKER)
        if not path.exists():
            print(f"[thumbnails] no face landmarker at {path}: eyes and smile not checked")
            _landmarker = False
            return None
        os.environ.setdefault("GLOG_minloglevel", "2")
        from mediapipe.tasks.python import BaseOptions
        from mediapipe.tasks.python import vision as mpv

        _landmarker = mpv.FaceLandmarker.create_from_options(mpv.FaceLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(path)),
            output_face_blendshapes=True, num_faces=1))
    return _landmarker or None


def look_of(img: np.ndarray) -> dict[str, float] | None:
    """How the talent looks in one RGB frame: `blink` (eyes closed, 0..1; looking down at
    the product reads ~0.45, a real blink 0.7+), `smile` and `jaw` (mouth open). None when no
    face is found or the landmarker is missing."""
    lm = _face_landmarker()
    if lm is None:
        return None
    import mediapipe as mp

    r = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(img)))
    if not r.face_blendshapes:
        return None
    b = {c.category_name: c.score for c in r.face_blendshapes[0]}
    return {"blink": round((b["eyeBlinkLeft"] + b["eyeBlinkRight"]) / 2, 3),
            "smile": round((b["mouthSmileLeft"] + b["mouthSmileRight"]) / 2, 3),
            "jaw": round(b["jawOpen"], 3)}


def look_scores(video: Path, times: list[float], cfg: dict[str, Any],
                grab: FrameGrabber | None = None) -> dict[float, dict[str, float] | None]:
    """look_of() at each time."""
    grab = grab or FrameGrabber(video, cfg["analysis_width"])
    return {t: look_of(grab(t)) for t in times}


def score_frames(raw: list[dict[str, Any]], fw: int, fh: int, has_ref: bool,
                 cfg: dict[str, Any], product: str, prompt: str,
                 ref_photos: list[Path]) -> dict[str, Any]:
    cands = [c for e in raw for c in e["cands"]]
    sharp_ref = float(np.percentile([c["sharp"] for c in cands], 90)) if cands else 1.0
    sim_max = max((c["sim"] for c in cands), default=1.0) or 1.0
    frames = []
    for e in raw:
        best = None
        for c in e["cands"]:
            x0, y0, x1, y1 = c["box"]
            area = max(0.0, (x1 - x0) * (y1 - y0)) / (fw * fh)
            cx, cy = (x0 + x1) / 2 / fw, (y0 + y1) / 2 / fh
            center = max(0.0, 1 - ((cx - 0.5) ** 2 + (cy - 0.5) ** 2) ** 0.5 / 0.7071)
            size = min(1.0, area / cfg.get("size_full", 0.08))
            # Boxes covering almost the whole frame are usually false positives.
            if area > 0.85:
                size *= 0.3
            sharp = min(1.0, c["sharp"] / sharp_ref) if sharp_ref > 0 else 0.0
            det_n = min(1.0, c["conf"] / 0.5)
            if has_ref:  # image-image cosine, calibrated by sim_low/sim_high
                lo, hi = cfg.get("sim_low", 0.5), cfg.get("sim_high", 0.66)
                sim_n = float(np.clip((c["sim"] - lo) / (hi - lo), 0, 1))
                v = det_n * sim_n * (0.4 * size + 0.3 * center + 0.3 * sharp)
            else:
                sim_n = c["sim"] / sim_max
                v = det_n * (0.5 + 0.5 * sim_n) * (0.4 * size + 0.3 * center + 0.3 * sharp)
            if best is None or v > best["vis"]:
                best = {"vis": round(v, 3), "box": [round(x0 / fw, 3), round(y0 / fh, 3),
                        round(x1 / fw, 3), round(y1 / fh, 3)], "conf": round(c["conf"], 3),
                        "sim": round(c["sim"], 3), "size": round(size, 3),
                        "center": round(center, 3), "sharp": round(sharp, 3)}
        frames.append({"t": e["t"], **(best or {"vis": 0.0})})
    thr = cfg["min_visibility"]
    vis = [f["vis"] for f in frames]
    top = sorted(frames, key=lambda f: -f["vis"])[:10]
    return {
        "product": product,
        "prompt": prompt,
        "ref_photos": [str(p) for p in ref_photos],
        "sample_fps": cfg["sample_fps"],
        "n_frames": len(frames),
        "visible_ratio": round(sum(v >= thr for v in vis) / max(1, len(vis)), 3),
        "mean_vis": round(float(np.mean(vis)) if vis else 0.0, 3),
        "top": [{"t": f["t"], "vis": f["vis"]} for f in top],
        "frames": frames,
    }


def visibility_at(products: dict[str, Any], s: float, e: float) -> float:
    vals = [f["vis"] for f in products["frames"] if s <= f["t"] <= e]
    return float(np.mean(vals)) if vals else 0.0


def _iou(a: list[float], b: list[float]) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    inter = max(0.0, w) * max(0.0, h)
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def set_prop_times(products: dict[str, Any], far: float = 20.0, iou: float = 0.6,
                   share: float = 0.05, table: float = 0.5, still_iou: float = 0.9,
                   still_n: int = 3, still_span: float = 4.0) -> set[float]:
    """Frames whose product box is a prop standing on the table (a lineup of variants, a
    bottle on the desk): the box sits in the lower part of the frame (its top below `table`)
    and either comes back at the same spot far apart in the take, in at least `share` of
    the frames, or stands still: the same box to the pixel (`still_iou`) in at least
    `still_n` other frames over `still_span` seconds or more. products.json keeps one box
    per frame, so a lineup item that scores best only now and then never comes back often
    enough, but a hand never holds a product that still. A product the talent holds up is
    raised to the face, even when it is held at the same spot all take long."""
    boxed = [fr for fr in products["frames"] if fr.get("box")]
    if not boxed:
        return set()
    props = set()
    for fr in boxed:
        if fr["box"][1] < table:
            continue
        same = sum(1 for g in boxed
                   if abs(g["t"] - fr["t"]) >= far and _iou(fr["box"], g["box"]) >= iou)
        if same >= share * len(boxed):
            props.add(fr["t"])
            continue
        still = [g["t"] for g in boxed
                 if g is not fr and _iou(fr["box"], g["box"]) >= still_iou]
        if len(still) >= still_n and max(*still, fr["t"]) - min(*still, fr["t"]) >= still_span:
            props.add(fr["t"])
    return props


def box_near(products: dict[str, Any], s: float, e: float, thr: float,
             skip: set[float] = frozenset()) -> list[float] | None:
    """Best visible box within [s, e], normalized [x0, y0, x1, y1], leaving out frames in
    `skip` (a prop on the table, see set_prop_times)."""
    fs = [f for f in products["frames"] if s <= f["t"] <= e and f["vis"] >= thr and "box" in f
          and f["t"] not in skip]
    if not fs:
        return None
    return max(fs, key=lambda f: f["vis"])["box"]
