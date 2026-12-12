"""Combined pipelines, scored from the single arms' result files (no new model calls)."""
import json

from common import RESULTS, load_set, score

data = load_set()
takes = data["takes"]
R = {p.stem: {r["id"]: r for r in json.loads(p.read_text(encoding="utf-8"))["rows"]} for p in RESULTS.glob("*.json")
     if not p.stem.startswith("boxes_")}


def combo(name, fn):
    rows = [fn(t["id"]) for t in takes]
    s = score(rows, takes)
    ask_user = sum(r.get("ask", False) for r in rows)
    print(f"{name:70s} acc {s['acc']:.3f}  wrong {s['wrong']:3d}  ask-user {ask_user:3d}  conf-wrong {s['confident_wrong']}")
    return s


cl = R["transcript_claude_sonnet"]
q9 = R["transcript_ollama_qwen3.5-9b"]
vis = R["vision_gdino-base_siglip2-so400m_own+shopee"]
cvb = R["vlm_claude_sonnet_both"]


def a(tid):  # Claude transcript; not sure -> Claude frames+transcript
    r = cl[tid]
    return r if r["confidence"] == "high" else {**cvb[tid], "id": tid}


def b(tid):  # Claude transcript; not sure -> local vision
    r = cl[tid]
    return r if r["confidence"] == "high" else {"id": tid, "pick": vis[tid]["pick"], "confident": False}


def c(tid):  # all local: Qwen3.5 9B transcript and vision agree -> take it; else ask the user
    if q9[tid]["pick"] and q9[tid]["pick"] == vis[tid]["pick"]:
        return {"id": tid, "pick": q9[tid]["pick"], "confident": True}
    return {"id": tid, "pick": None, "confident": False, "ask": True}


def d(tid):  # Claude transcript high -> take; else local vision if it agrees with Claude's guess; else ask
    r = cl[tid]
    if r["confidence"] == "high":
        return r
    if r["pick"] and r["pick"] == vis[tid]["pick"]:
        return {"id": tid, "pick": r["pick"], "confident": True}
    return {"id": tid, "pick": r["pick"], "confident": False, "ask": True}


def e(tid):  # local transcript + local vision agree -> take; else Claude transcript
    if q9[tid]["pick"] and q9[tid]["pick"] == vis[tid]["pick"]:
        return {"id": tid, "pick": q9[tid]["pick"], "confident": True}
    return cl[tid]


combo("A: Claude transcript -> unsure: Claude frames+transcript", a)
combo("B: Claude transcript -> unsure: local vision (GDINO-b + so400m)", b)
combo("C: local only: Qwen3.5 9B transcript == local vision, else ask", c)
combo("D: Claude transcript; unsure: agree w/ vision else ask", d)
combo("E: local transcript == local vision, else Claude transcript", e)
