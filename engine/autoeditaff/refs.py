"""Reference photos per catalog product, kept on disk.

refs/<pid>/   Shopee link photos (link_<item>.jpg) and web search photos (web_<n>.jpg)
crops/<pid>/  crops of the product confirmed in finished jobs (<job>_<n>.jpg)
"""

import os
import re
from collections.abc import Callable
from io import BytesIO
from pathlib import Path

from PIL import Image

from . import catalog

LINK_IMAGE = re.compile(r"https://[a-z0-9.-]+\.susercontent\.com/file/[A-Za-z0-9_-]+")
REF_MAX = 768
CROP_MAX = 384
WEB_WANTED = 8
WEB_TRIES = 16
CROPS_PER_JOB = 5
CROPS_PER_PRODUCT = 40
FETCH_MAX = 10 * 1024 * 1024


def refs_dir(pid: str) -> Path:
    return catalog.catalog_dir() / "refs" / pid


def crops_dir(pid: str) -> Path:
    return catalog.catalog_dir() / "crops" / pid


def _default_fetch(url: str) -> bytes:
    import httpx
    with httpx.stream("GET", url, timeout=15, follow_redirects=True) as r:
        r.raise_for_status()
        body = bytearray()
        for chunk in r.iter_bytes():
            body += chunk
            if len(body) > FETCH_MAX:
                raise ValueError("photo is larger than 10 MB")
    return bytes(body)


def _default_search(query: str, n: int) -> list[str]:
    from ddgs import DDGS
    hits = DDGS().images(query, region="id-id", safesearch="moderate", max_results=n)
    return [u for h in hits if (u := h.get("image") or h.get("thumbnail"))]


def _save_jpeg(img: Image.Image, dest: Path, longest: int) -> None:
    img = img.convert("RGB")
    img.thumbnail((longest, longest))
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".{dest.name}.{os.getpid()}.tmp")
    try:
        img.save(tmp, "JPEG", quality=90)
        os.replace(tmp, dest)
    finally:
        tmp.unlink(missing_ok=True)


def _download(fetch: Callable[[str], bytes], url: str, dest: Path) -> bool:
    try:
        with Image.open(BytesIO(fetch(url))) as im:
            _save_jpeg(im, dest, REF_MAX)
    except Exception:  # noqa: BLE001 - one bad photo must not stop the rest
        return False
    return True


def ensure_refs(
    product: dict,
    fetch: Callable[[str], bytes] | None = None,
    search: Callable[[str, int], list[str]] | None = None,
) -> None:
    """Fetch the product's link photos and web photos once; later calls only add new links."""
    fetch = fetch or _default_fetch
    d = refs_dir(product["id"])
    for link in product.get("links") or []:
        url, item = link.get("image"), link.get("item_id")
        dest = d / f"link_{item}.jpg"
        if item and url and LINK_IMAGE.fullmatch(url) and not dest.exists():
            _download(fetch, url, dest)
    name = product.get("name")
    if not name or (d / "web.done").exists():
        return
    try:
        urls = (search or _default_search)(name, WEB_TRIES)
    except Exception:  # noqa: BLE001 - no network or rate limit: try again next time
        return
    saved = 0
    urls = urls[:WEB_TRIES]
    for url in urls:
        if saved >= WEB_WANTED:
            break
        if _download(fetch, url, d / f"web_{saved}.jpg"):
            saved += 1
    if saved or not urls:  # all downloads failing is likely a network blip: try again later
        d.mkdir(parents=True, exist_ok=True)
        (d / "web.done").write_text("")


def _own_crops(pid: str) -> list[Path]:
    return sorted(crops_dir(pid).glob("*.jpg"))


def _shopee_photo(product: dict) -> list[Path]:
    p = product.get("ref_photo")
    return [Path(p)] if p and Path(p).exists() else []


def match_refs(product: dict) -> list[Path]:
    """References for matching a take to this product: own crops and the Shopee photo."""
    return _own_crops(product["id"]) + _shopee_photo(product)


def cover_refs(product: dict) -> list[Path]:
    """References for finding the product in a take: own crops when they come from at least
    two jobs, else the Shopee photo, link photos and web photos."""
    crops = _own_crops(product["id"])
    if len({c.stem.rpartition("_")[0] for c in crops}) >= 2:
        return crops
    d = refs_dir(product["id"])
    return _shopee_photo(product) + sorted(d.glob("link_*.jpg")) + sorted(d.glob("web_*.jpg"))


def save_job_crops(pid: str, job_id: str, crops: list[Image.Image]) -> list[Path]:
    """Store up to 5 crops of a job under the product, replacing the job's earlier crops
    (under any product); keep the 40 newest files."""
    root = catalog.catalog_dir() / "crops"
    for old in root.glob(f"*/{job_id}_*.jpg"):
        old.unlink(missing_ok=True)
    out = []
    for n, img in enumerate(crops[:CROPS_PER_JOB]):
        dest = crops_dir(pid) / f"{job_id}_{n}.jpg"
        _save_jpeg(img, dest, CROP_MAX)
        out.append(dest)
    files = sorted(crops_dir(pid).glob("*.jpg"), key=lambda f: f.stat().st_mtime, reverse=True)
    for stale in files[CROPS_PER_PRODUCT:]:
        stale.unlink(missing_ok=True)
    return out
