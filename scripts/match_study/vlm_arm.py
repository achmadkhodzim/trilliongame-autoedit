"""Arm: a vision-language model looks at 4 frames (the clearest detections, <=512 px) and picks
from the candidate list. mode=vision: frames only; mode=both: frames + transcript.

uv run python ../scripts/match_study/vlm_arm.py ollama qwen3.5:9b vision
uv run python ../scripts/match_study/vlm_arm.py claude sonnet both
"""
import base64
import json
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

import httpx
from common import RESULTS, STUDY, Timer, load_set, save, score, transcript_text
from PIL import Image

provider, model, mode = sys.argv[1], sys.argv[2], sys.argv[3]
data = load_set()
P, takes = data["products"], data["takes"]
boxes = json.loads((RESULTS / "boxes_gdino-tiny.json").read_text(encoding="utf-8"))["boxes"]
SCHEMA = {"type": "object", "properties": {
    "product": {"type": "string", "description": "the id (P....) or none"},
    "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
    "evidence": {"type": "string"}}, "required": ["product", "confidence", "evidence"]}


def frames(t, n=4):
    fr = [f for f in boxes[t["id"]] if f["boxes"]] or boxes[t["id"]]
    fr = sorted(fr, key=lambda f: -(f["boxes"][0][4] if f["boxes"] else 0))
    pick, used = [], []
    for f in fr:  # clearest first, at least 6 s apart
        s = int(f["f"][:4])
        if all(abs(s - u) >= 6 for u in used):
            pick.append(f["f"])
            used.append(s)
        if len(pick) == n:
            break
    out = []
    for name in sorted(pick):
        im = Image.open(STUDY / "frames" / t["id"] / name).convert("RGB")
        im.thumbnail((512, 512))
        b = BytesIO()
        im.save(b, "JPEG", quality=85)
        out.append(base64.b64encode(b.getvalue()).decode())
    return out


def prompt(t):
    lines = [f"{pid}: {P[pid]['name']}" for pid in t["candidates"]]
    s = ("Ini 4 frame dari video promosi affiliate. Produk mana dari daftar yang dipegang/dipromosikan? "
         "Baca tulisan merek dan varian di kemasan. Pilih tepat satu id, atau 'none' kalau tidak ada di daftar "
         "atau tidak bisa dibedakan. confidence=high hanya kalau merek dan varian terbaca jelas.\n\nDaftar:\n" + "\n".join(lines))
    if mode == "both":
        s += ("\n\nTranskrip ucapan (Whisper, merek bisa salah dengar):\n" + transcript_text(t["transcript"])[:4000])
    return s + '\n\nJawab hanya JSON: {"product": "...", "confidence": "high|medium|low", "evidence": "..."}'


def ask_ollama(t):
    body = {"model": model, "stream": False, "think": False, "format": SCHEMA, "keep_alive": "30m",
            "options": {"temperature": 0.1, "num_ctx": 8192},
            "messages": [{"role": "user", "content": prompt(t), "images": frames(t)}]}
    r = httpx.post("http://127.0.0.1:11434/api/chat", json=body, timeout=600)
    r.raise_for_status()
    return json.loads(r.json()["message"]["content"])


def ask_claude(t):
    content = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b}} for b in frames(t)]
    content.append({"type": "text", "text": prompt(t)})
    msg = json.dumps({"type": "user", "message": {"role": "user", "content": content}})
    from autoeditaff import claude_cli
    cmd = [claude_cli.find_bin({}), "-p", "--model", model, "--input-format", "stream-json", "--output-format", "stream-json",
           "--verbose", "--tools", "", "--strict-mcp-config", "--disable-slash-commands",
           "--no-session-persistence", "--setting-sources", ""]
    p = subprocess.run(cmd, input=msg + "\n", capture_output=True, text=True, encoding="utf-8", timeout=300,
                       env=claude_cli.clean_env())
    res = [json.loads(x) for x in p.stdout.splitlines() if x.startswith("{") and '"type":"result"' in x]
    text = res[-1].get("result", "") if res else p.stderr[-300:]
    m = re.search(r"\{.*\}", text, re.S)
    return json.loads(m.group(0)) if m else {}


def ask(t):
    with Timer() as tm:
        try:
            r, err = (ask_claude if provider == "claude" else ask_ollama)(t), None
        except Exception as e:  # noqa: BLE001
            r, err = {}, str(e)[:200]
    pick = str(r.get("product") or "").strip()
    return {"id": t["id"], "pick": pick if pick in t["candidates"] else None,
            "confident": r.get("confidence") == "high", "confidence": r.get("confidence"),
            "evidence": str(r.get("evidence") or "")[:160], "sec": round(tm.s, 2), "error": err}


only = int(sys.argv[4]) if len(sys.argv) > 4 else len(takes)
t0 = time.perf_counter()
with ThreadPoolExecutor(4 if provider == "claude" else 1) as ex:
    rows = list(ex.map(ask, takes[:only]))
name = f"vlm_{provider}_{model.replace(':', '-')}_{mode}"
s = score(rows, takes)
meta = {"arm": f"vlm-{mode}", "provider": provider, "model": model, "wall_sec": round(time.perf_counter() - t0, 1),
        "sec_per_take": round(sum(r["sec"] for r in rows) / len(rows), 2), "errors": sum(bool(r["error"]) for r in rows), **s}
save(name, rows, meta)
print(meta)
