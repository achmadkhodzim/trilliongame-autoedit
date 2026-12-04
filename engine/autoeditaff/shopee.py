"""Product name + reference photo from a Shopee link, without scraping Shopee's API.

Link formats handled:
  1. slug:    https://shopee.co.id/<Product-Title-Slug>-i.<shopid>.<itemid>?...&image_ids=<id>
  2. product: https://shopee.co.id/product/<shopid>/<itemid>?...
  3. short:   https://id.shp.ee/xxxx, https://shope.ee/xxxx (redirect to 1 or 2)
  4. affiliate short: https://s.shopee.co.id/xxxx -> /opaanlp/<shopid>/<itemid> (no name,
     no image_ids: the product is saved by id and the user adds name + photo)

The name comes from the slug (format 1). The photo comes from the link's `image_ids`
parameter, served by Shopee's public image CDN. Format 2 has no slug, so the name must be
given with --product when the link lacks one.
"""

from __future__ import annotations

import html
import re
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import httpx

IMG_CDN = "https://down-id.img.susercontent.com/file/{}"
_SLUG = re.compile(r"/(?P<slug>[^/]+)-i\.(?P<shop>\d+)\.(?P<item>\d+)")
_PRODUCT = re.compile(r"/(?:product|opaanlp)/(?P<shop>\d+)/(?P<item>\d+)")
_SHORT_HOSTS = ("shp.ee", "shope.ee")


def is_shopee(url: str) -> bool:
    host = urlparse(url.strip()).netloc.lower()
    return "shopee." in host or host.endswith(_SHORT_HOSTS)


def is_affiliate_short(url: str) -> bool:
    """s.shopee.co.id links: the affiliate link to keep, though it carries no product info."""
    return urlparse(url.strip()).netloc.lower().startswith("s.shopee.")


def resolve_short(url: str) -> str:
    host = urlparse(url).netloc.lower()
    if not (host.endswith(_SHORT_HOSTS) or is_affiliate_short(url)):
        return url
    r = httpx.head(url, follow_redirects=True, timeout=20)
    return str(r.url)


def parse_link(url: str) -> dict[str, Any]:
    url = html.unescape(url.strip())  # links pasted from chat often carry &amp;
    url = resolve_short(url)
    u = urlparse(url)
    path = unquote(u.path)
    qs = parse_qs(u.query)
    out: dict[str, Any] = {"url": url, "format": None, "shop_id": None, "item_id": None,
                           "slug_name": None, "image_ids": []}
    if m := _SLUG.search(path):
        out.update(format="slug", shop_id=m["shop"], item_id=m["item"])
        name = re.sub(r"[-_]+", " ", m["slug"]).strip()
        out["slug_name"] = re.sub(r"\s+", " ", name)
    elif m := _PRODUCT.search(path):
        out.update(format="product", shop_id=m["shop"], item_id=m["item"])
    for v in qs.get("image_ids", []):
        out["image_ids"] += [i for i in v.split(",") if i]
    return out


def download_image(image_id: str, dest: Path) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", image_id):
        raise ValueError(f"unexpected image id: {image_id!r}")
    r = httpx.get(IMG_CDN.format(image_id), timeout=30, follow_redirects=True)
    r.raise_for_status()
    if not r.headers.get("content-type", "").startswith("image/"):
        raise ValueError("Shopee CDN did not return an image")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(r.content)
    return dest


def short_name(llm_cfg: dict[str, Any], title: str) -> str:
    """Trim an SEO-stuffed listing title to the product name (brand + product line)."""
    from .llm import LLMError, chat_json

    schema = {"type": "object", "properties": {"name": {"type": "string"}},
              "required": ["name"]}
    try:
        res = chat_json(llm_cfg, "Answer in JSON only.",
                        "Shopee listing title:\n" + title + "\n\nReturn just the product name: "
                        "brand + the product line name that follows it + product type, max 6 "
                        "words, original wording. Drop marketing words (Exclusive, Launch, "
                        "Tahan Lama, Pria Wanita, Unisex) and scent/feature descriptions "
                        "(Aroma ..., Fresh, Manis). Example: 'Exclusive Launch ACME Night "
                        "Sky Eau de Parfum Aroma Woody Musk Parfum Pria' -> 'ACME Night Sky "
                        "Eau de Parfum'.",
                        schema)
        name = str(res.get("name", "")).strip()
        return name or title
    except LLMError:
        return title


def fetch_product(url: str, dest_dir: Path, llm_cfg: dict[str, Any]) -> dict[str, Any]:
    info = parse_link(url)
    info["title"] = info["slug_name"]
    info["name"] = short_name(llm_cfg, info["slug_name"]) if info["slug_name"] else None
    info["ref_photo"] = None
    info["note"] = None
    if info["image_ids"]:
        stem = f"shopee_{info['item_id'] or 'item'}"
        try:
            p = download_image(info["image_ids"][0], dest_dir / f"{stem}.jpg")
            info["ref_photo"] = str(p)
        except (httpx.HTTPError, ValueError) as e:
            info["note"] = f"photo download failed: {e}"[:200]
    else:
        info["note"] = ("link has no image_ids; pass --ref with a product photo "
                        "(copy the link from the product's main photo in the Shopee app)")
    return info
