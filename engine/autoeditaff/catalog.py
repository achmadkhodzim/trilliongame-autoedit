"""Product catalog under $MEDIA_ROOT/products: name + reference photo per product.

Also matches raw videos to catalog products by comparing detected object crops with each
product's reference photo (SigLIP 2), so a folder of takes can be sorted automatically.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from . import gpu, shopee
from .config import get_settings


def catalog_dir() -> Path:
    d = get_settings().media_root / "products"
    d.mkdir(parents=True, exist_ok=True)
    return d


def add_from_link(url: str, llm_cfg: dict[str, Any], name: str | None = None,
                  ref: Path | None = None) -> dict[str, Any]:
    info = shopee.fetch_product(url, catalog_dir(), llm_cfg)
    key = info["item_id"] or "manual"
    entry = {
        "id": key,
        "name": name or info["name"],
        "title": info["title"],
        "url": info["url"],
        "ref_photo": str(ref.resolve()) if ref else info["ref_photo"],
        "note": info["note"],
    }
    path = catalog_dir() / f"{key}.json"
    if path.exists():  # user edits win over a re-fetch
        try:
            prev = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            prev = {}
        if prev.get("cover_title"):
            entry["cover_title"] = prev["cover_title"]
        if prev.get("name") and not name:
            entry["name"] = prev["name"]
        if prev.get("ref_photo") and not ref and Path(prev["ref_photo"]).exists():
            entry["ref_photo"] = prev["ref_photo"]
    if not entry.get("cover_title"):
        from . import titles

        sug = titles.suggest(entry["name"], entry.get("title") or "", llm_cfg)
        entry["cover_title"] = sug["title"]
        entry["cover_title_source"] = "suggested"
    path.write_text(json.dumps(entry, ensure_ascii=False, indent=1), encoding="utf-8")
    return entry


def has(key: str) -> bool:
    return (catalog_dir() / f"{key}.json").exists()


def get(key_or_url: str, llm_cfg: dict[str, Any]) -> dict[str, Any]:
    """Catalog entry by item id, or by Shopee link (fetched and cached on first use)."""
    if shopee.is_shopee(key_or_url):
        item = shopee.parse_link(key_or_url)["item_id"]
        p = catalog_dir() / f"{item}.json"
        if item and p.exists():
            return json.loads(p.read_text(encoding="utf-8"))
        return add_from_link(key_or_url, llm_cfg)
    p = catalog_dir() / f"{key_or_url}.json"
    if not p.exists():
        raise KeyError(f"product {key_or_url} not in catalog")
    return json.loads(p.read_text(encoding="utf-8"))


def save(entry: dict[str, Any]) -> None:
    (catalog_dir() / f"{entry['id']}.json").write_text(
        json.dumps(entry, ensure_ascii=False, indent=1), encoding="utf-8")


def find(product_id: str | None, name: str) -> dict[str, Any] | None:
    """Catalog entry by id, else the first entry whose name equals `name`."""
    if product_id:
        p = catalog_dir() / f"{product_id}.json"
        if p.exists():
            return json.loads(p.read_text(encoding="utf-8"))
    for p in sorted(catalog_dir().glob("*.json")):
        e = json.loads(p.read_text(encoding="utf-8"))
        if e.get("name") == name:
            return e
    return None


def cover_title(entry: dict[str, Any] | None, fallback_name: str) -> str:
    """Cover title for a product; initialises `cover_title` from `name` on first use."""
    if not entry:
        return fallback_name
    if entry.get("cover_title"):
        return entry["cover_title"]
    if entry.get("name"):
        from . import titles

        entry["cover_title"] = titles.rule_title(entry["name"], entry.get("title") or "")
        entry["cover_title_source"] = "suggested"
        save(entry)
        return entry["cover_title"]
    return fallback_name


def match_videos(videos: list[Path], products: list[dict[str, Any]], prompt: str,
                 detect_cfg: dict[str, Any], fps: float = 0.5) -> list[dict[str, Any]]:
    """Assign each video to the catalog product whose photo best matches its object crops."""
    from .media import iter_frames
    from .vision import Detector, Similarity, _crop

    gpu.prepare_cuda_dlls()
    dev = gpu.device()
    det = Detector(detect_cfg["model"], dev)
    sim = Similarity(detect_cfg["similarity_model"], dev)
    refs = sim.image_emb([Image.open(p["ref_photo"]).convert("RGB") for p in products])
    out = []
    for v in videos:
        frames = [f for _, f in iter_frames(v, fps, detect_cfg["analysis_width"])]
        crops = []
        for i in range(0, len(frames), 8):
            batch = frames[i:i + 8]
            for im, ds in zip(batch, det(batch, prompt, detect_cfg["box_threshold"],
                                         detect_cfg["text_threshold"]), strict=True):
                crops += [_crop(im, b) for b, _, _ in ds[:1]]
        if not crops:
            out.append({"video": str(v), "product": None, "scores": [], "crops": 0})
            continue
        s = (sim.image_emb(crops) @ refs.T).float().cpu().numpy()  # crops x products
        # Top-quartile similarity per product: robust to frames where the hand hides it.
        q = [float(np.percentile(s[:, j], 75)) for j in range(len(products))]
        best = int(np.argmax(q))
        margin = sorted(q)[-1] - (sorted(q)[-2] if len(q) > 1 else 0.0)
        out.append({"video": str(v), "product": products[best]["id"],
                    "name": products[best]["name"], "scores": [round(x, 3) for x in q],
                    "margin": round(margin, 3), "crops": len(crops),
                    "confident": margin >= 0.03})  # GUESS threshold
    gpu.free()
    return out
