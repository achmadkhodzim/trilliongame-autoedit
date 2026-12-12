"""Reference photos from a web image search (DuckDuckGo via ddgs): up to 8 per product,
saved under study/match/web/<product id>/. Query = the product name."""
import json
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

import httpx
from common import STUDY, load_set
from ddgs import DDGS
from PIL import Image

OUT = STUDY / "web"
P = load_set()["products"]


def one(item):
    pid, p = item
    d = OUT / pid
    if d.is_dir() and len(list(d.glob("*.jpg"))) >= 4:
        return pid, len(list(d.glob("*.jpg")))
    d.mkdir(parents=True, exist_ok=True)
    try:
        hits = DDGS().images(p["name"], region="id-id", safesearch="moderate", max_results=20)
    except Exception as e:  # noqa: BLE001
        return pid, f"search failed: {e}"[:80]
    n = 0
    for h in hits:
        if n >= 8:
            break
        for url in (h.get("image"), h.get("thumbnail")):
            if not url or not url.startswith("https://"):
                continue
            try:
                r = httpx.get(url, timeout=10, follow_redirects=True, headers={"User-Agent": "Mozilla/5.0"})
                im = Image.open(BytesIO(r.content)).convert("RGB")
                if min(im.size) < 200:
                    continue
                im.thumbnail((768, 768))
                im.save(d / f"{n}.jpg", quality=90)
                n += 1
                break
            except Exception:  # noqa: BLE001
                continue
    return pid, n


with ThreadPoolExecutor(4) as ex:
    res = dict(ex.map(one, P.items()))
print(json.dumps({"products": len(res), "with_4plus": sum(isinstance(v, int) and v >= 4 for v in res.values()),
                  "short": {k: v for k, v in res.items() if not (isinstance(v, int) and v >= 4)}}, ensure_ascii=False))
