"""Arm: pick the product from what the speaker says (LLM over the transcript).

uv run python ../scripts/match_study/transcript_arm.py claude sonnet   (from engine/)
uv run python ../scripts/match_study/transcript_arm.py ollama qwen3.5:9b
"""
import sys
from concurrent.futures import ThreadPoolExecutor

from common import Timer, load_set, save, score, transcript_text

from autoeditaff.llm import chat_json

provider, model = sys.argv[1], sys.argv[2]
workers = int(sys.argv[3]) if len(sys.argv) > 3 else (4 if provider == "claude" else 1)
data = load_set()
P = data["products"]
cfg = ({"provider": "claude-cli", "model": model, "timeout": 300} if provider == "claude"
       else {"provider": "ollama", "model": model, "url": "http://127.0.0.1:11434", "temperature": 0.1})
SCHEMA = {"type": "object", "properties": {
    "product": {"type": "string", "description": "the id (P....) or none"},
    "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
    "evidence": {"type": "string"}}, "required": ["product", "confidence", "evidence"]}
SYSTEM = ("Kamu membaca transkrip video promosi affiliate berbahasa Indonesia. Transkrip dibuat otomatis "
          "(Whisper), jadi nama merek sering salah dengar (mis. 'kaft' = Kahf, 'persaiz' = Precise, "
          "'makeover' = Make Over). Jawab hanya dalam JSON.")


def ask(t: dict) -> dict:
    lines = [f"{pid}: {P[pid]['name']} | {P[pid]['title'][:120]}" for pid in t["candidates"]]
    user = ("Produk mana dari daftar ini yang dipromosikan di video? Pilih tepat satu id, atau 'none' kalau "
            "produknya tidak ada di daftar atau transkrip tidak cukup jelas untuk membedakan. confidence=high "
            "hanya kalau nama/varian produk jelas disebut.\n\nDaftar produk:\n" + "\n".join(lines) +
            f"\n\nTranskrip:\n{transcript_text(t['transcript'])[:5000]}")
    with Timer() as tm:
        try:
            r = chat_json(cfg, SYSTEM, user, SCHEMA)
            err = None
        except Exception as e:  # noqa: BLE001
            r, err = {}, str(e)[:200]
    pick = str(r.get("product") or "").strip()
    pick = pick if pick in t["candidates"] else None
    return {"id": t["id"], "pick": pick, "confident": r.get("confidence") == "high",
            "confidence": r.get("confidence"), "evidence": str(r.get("evidence") or "")[:160],
            "sec": round(tm.s, 2), "error": err}


with Timer() as total, ThreadPoolExecutor(workers) as ex:
    rows = list(ex.map(ask, data["takes"]))
name = f"transcript_{provider}_{model.replace(':', '-')}"
s = score(rows, data["takes"])
meta = {"arm": "transcript", "provider": provider, "model": model, "wall_sec": round(total.s, 1),
        "sec_per_take": round(sum(r["sec"] for r in rows) / len(rows), 2), "errors": sum(bool(r["error"]) for r in rows), **s}
save(name, rows, meta)
print(meta)
