"""Reference photos from every link of a product (each link's own main photo, Shopee CDN),
saved under study/match/links/<product id>/. Run from backend/ with PYTHONPATH=.:../scripts/match_study"""
import re
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

import httpx
from app import products as prod
from common import STUDY, load_set
from PIL import Image

OUT = STUDY / "links"
ids = set(load_set()["products"])
jobs = []
for p in prod.list_products():
    if p["id"] in ids:
        for lk in p.get("links") or []:
            url = lk.get("image") or ""
            if re.fullmatch(r"https://[a-z0-9.-]+\.susercontent\.com/file/[A-Za-z0-9_-]+", url):
                jobs.append((p["id"], lk.get("item_id") or url[-12:], url))


def one(j):
    pid, iid, url = j
    f = OUT / pid / f"{iid}.jpg"
    if f.exists():
        return True
    f.parent.mkdir(parents=True, exist_ok=True)
    try:
        r = httpx.get(url, timeout=15)
        im = Image.open(BytesIO(r.content)).convert("RGB")
        im.thumbnail((768, 768))
        im.save(f, quality=90)
        return True
    except Exception:  # noqa: BLE001
        return False


with ThreadPoolExecutor(6) as ex:
    ok = list(ex.map(one, jobs))
print({"links": len(jobs), "saved": sum(ok)})
