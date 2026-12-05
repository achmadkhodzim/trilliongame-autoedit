"""Product catalog under $MEDIA_ROOT/products: name + reference photo per product.

Also matches raw videos to catalog products by comparing detected object crops with each
product's reference photo (SigLIP 2), so a folder of takes can be sorted automatically.
"""

from __future__ import annotations

import json
import re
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
    if not info.get("item_id"):
        raise ValueError(f"no Shopee product found in this link: {url}")
    key = info["item_id"]
    entry = {
        "id": key,
        "shop_id": info.get("shop_id"),
        "name": name or info["name"],
        "title": info["title"],
        "url": url.strip() if shopee.is_affiliate_short(url) else info["url"],
        "ref_photo": str(ref.resolve()) if ref else info["ref_photo"],
        "note": info["note"],
    }
    path = catalog_dir() / f"{key}.json"
    if path.exists():  # user edits win over a re-fetch
        try:
            prev = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            prev = {}
        for k in ("cover_title", "cover_title_source", "file_name"):  # typed on the dashboard
            if prev.get(k):
                entry[k] = prev[k]
        if prev.get("name") and not name:
            entry["name"] = prev["name"]
        if prev.get("ref_photo") and not ref and Path(prev["ref_photo"]).exists():
            entry["ref_photo"] = prev["ref_photo"]
        for k in ("title", "shop_id", "filled_from"):  # read from the product page earlier
            if prev.get(k) and not entry.get(k):
                entry[k] = prev[k]
    entry["incomplete"] = not entry.get("name") or not entry.get("ref_photo")
    if not entry["incomplete"] and entry.get("note", "").startswith("link has no image_ids"):
        entry["note"] = None
    if entry["incomplete"] and not info.get("slug_name"):
        entry["note"] = ("This kind of link has no product name or photo in it. Add a name "
                         "and a photo here (or paste the long link from the product page).")
    if not entry.get("cover_title") and entry.get("name"):
        from . import titles

        sug = titles.suggest(entry["name"], entry.get("title") or "", llm_cfg)
        entry["cover_title"] = sug["title"]
        entry["cover_title_source"] = "suggested"
    path.write_text(json.dumps(entry, ensure_ascii=False, indent=1), encoding="utf-8")
    return entry


def image_id_of(image: str) -> str | None:
    """Shopee image id from a bare id or a susercontent URL (thumbnail suffix dropped)."""
    image = (image or "").strip()
    if m := re.search(r"susercontent\.com/file/([A-Za-z0-9_-]+)", image):
        image = m[1]
    elif "/" in image or ":" in image:
        return None
    image = re.sub(r"_tn$", "", image)
    return image if re.fullmatch(r"[A-Za-z0-9_-]{8,}", image) else None


def fill_from_page(item_id: str, shop_id: str | None, title: str | None,
                   image: str | None, llm_cfg: dict[str, Any]) -> dict[str, Any]:
    """Fill a product's name and photo from its Shopee page (sent by the browser extension).

    A name or photo the entry already has is kept (user edits win); the entry is created
    when missing. `image` is a Shopee image id or a susercontent URL."""
    if not re.fullmatch(r"\d{3,20}", str(item_id or "")):
        raise ValueError(f"unexpected item id: {item_id!r}")
    if shop_id and not re.fullmatch(r"\d{1,20}", str(shop_id)):
        raise ValueError(f"unexpected shop id: {shop_id!r}")
    path = catalog_dir() / f"{item_id}.json"
    entry: dict[str, Any] = {}
    if path.exists():
        try:
            entry = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            entry = {}
    entry["id"] = str(item_id)
    if shop_id:
        entry["shop_id"] = str(shop_id)
    if not entry.get("url") and entry.get("shop_id"):
        entry["url"] = f"https://shopee.co.id/product/{entry['shop_id']}/{item_id}"
    title = re.sub(r"\s+", " ", title or "").strip()[:300] or None
    new_title = bool(title and not entry.get("title"))
    if new_title:
        entry["title"] = title
    if title and not entry.get("name"):
        entry["name"] = shopee.short_name(llm_cfg, title)
    notes = []
    has_photo = entry.get("ref_photo") and Path(entry["ref_photo"]).exists()
    if not has_photo and image:
        iid = image_id_of(image)
        if not iid:
            notes.append(f"unexpected image: {image[:80]!r}")
        else:
            try:
                p = shopee.download_image(iid, catalog_dir() / f"shopee_{item_id}.jpg")
                entry["ref_photo"] = str(p)
            except Exception as e:  # noqa: BLE001 - kept as a note on the entry
                notes.append(f"photo download failed: {e}"[:200])
    entry["incomplete"] = not entry.get("name") or not entry.get("ref_photo")
    entry["note"] = "; ".join(notes) or (None if not entry["incomplete"] else entry.get("note"))
    entry["filled_from"] = "page"
    # a suggestion made without the Shopee title is redone now that the type is known
    resuggest = new_title and entry.get("cover_title_source") == "suggested"
    if (not entry.get("cover_title") or resuggest) and entry.get("name"):
        from . import titles

        sug = titles.suggest(entry["name"], entry.get("title") or "", llm_cfg)
        entry["cover_title"] = sug["title"]
        entry["cover_title_source"] = "suggested"
    save(entry)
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


GUESS_SCHEMA = {"type": "object", "properties": {
    "name": {"type": "string"}, "brand": {"type": "string"}, "search": {"type": "string"}},
    "required": ["name", "brand", "search"]}


def guess_product(transcript: dict[str, Any], llm_cfg: dict[str, Any]) -> dict[str, Any]:
    """The product a take promotes, from what the speaker says: {name, brand, search}.
    For a product that is not in the catalog yet, so the user knows which link to find."""
    from .llm import chat_json

    text = " ".join(s.get("text", "").strip() for s in transcript.get("segments", []))
    if not text.strip():
        return {"name": "", "brand": "", "search": ""}
    system = ("Kamu membaca transkrip video promosi affiliate (TikTok/Shopee) berbahasa "
              "Indonesia. Jawab hanya dalam JSON.")
    user = ("Produk apa yang dipromosikan di video ini? Tulis nama produk seperti yang "
            "disebut pembicara (merek + nama/varian + jenis produk), merek saja, dan kata "
            "kunci pencarian Shopee yang singkat (3-6 kata). Kalau tidak disebut, kosongkan."
            f"\n\nTranskrip:\n{text[:5000]}")
    res = chat_json(llm_cfg, system, user, GUESS_SCHEMA, unload=True)
    return {k: str(res.get(k) or "").strip() for k in ("name", "brand", "search")}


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
                 detect_cfg: dict[str, Any], fps: float = 0.5,
                 crops_dir: Path | None = None) -> list[dict[str, Any]]:
    """Assign each video to the catalog product whose photo best matches its object crops.

    `found` is False when even the best product scores below detect.match_min: the video
    shows a product that is not in the catalog (HEURA takes: own product >= 0.635, other
    products <= 0.52). With `crops_dir`, the clearest detection is saved as <stem>.jpg so
    the user can see what was in the video."""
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
        best_crop, best_det = None, -1.0
        for i in range(0, len(frames), 8):
            batch = frames[i:i + 8]
            for im, ds in zip(batch, det(batch, prompt, detect_cfg["box_threshold"],
                                         detect_cfg["text_threshold"]), strict=True):
                for b, sc, _ in ds[:1]:
                    crops.append(_crop(im, b))
                    if sc > best_det:
                        best_crop, best_det = crops[-1], sc
        seen = None
        if crops_dir and best_crop is not None:
            crops_dir.mkdir(parents=True, exist_ok=True)
            seen = crops_dir / f"{v.stem}.jpg"
            im = best_crop if isinstance(best_crop, Image.Image) else Image.fromarray(best_crop)
            im.convert("RGB").save(seen, quality=88)
        if not crops:
            out.append({"video": str(v), "product": None, "scores": [], "crops": 0,
                        "found": False, "seen": None})
            continue
        s = (sim.image_emb(crops) @ refs.T).float().cpu().numpy()  # crops x products
        # Top-quartile similarity per product: robust to frames where the hand hides it.
        q = [float(np.percentile(s[:, j], 75)) for j in range(len(products))]
        best = int(np.argmax(q))
        margin = sorted(q)[-1] - (sorted(q)[-2] if len(q) > 1 else 0.0)
        found = q[best] >= float(detect_cfg.get("match_min", 0.58))
        out.append({"video": str(v), "product": products[best]["id"] if found else None,
                    "best": products[best]["id"], "name": products[best]["name"],
                    "scores": [round(x, 3) for x in q], "margin": round(margin, 3),
                    "crops": len(crops), "found": found,
                    "confident": found and (len(q) == 1 or margin >= 0.03),  # GUESS margin
                    "seen": str(seen) if seen else None})
    gpu.free()
    return out
