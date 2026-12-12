"""Frames for the vision arms: 0.5 fps at 640 px wide, saved once as JPEG per take."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from common import STUDY, load_set
from PIL import Image

from autoeditaff.media import iter_frames

OUT = STUDY / "frames"


def one(t: dict) -> int:
    d = OUT / t["id"]
    if d.is_dir() and any(d.iterdir()):
        return len(list(d.iterdir()))
    d.mkdir(parents=True, exist_ok=True)
    n = 0
    for ts, f in iter_frames(Path(t["video"]), 0.5, 640):
        Image.fromarray(f).save(d / f"{int(ts):04d}.jpg", quality=90)
        n += 1
    return n


with ThreadPoolExecutor(4) as ex:
    counts = list(ex.map(one, load_set()["takes"]))
print({"takes": len(counts), "frames": sum(counts), "min": min(counts), "max": max(counts)})
