"""AI post captions (TikTok / Shopee) with guards and a template fallback.

One Claude call writes facts, benefits and a caption per platform; every caption then goes
through the social_rules guards. Anything that fails a guard, or any AI failure, ends in the
template caption, so a caption always exists and nothing here raises.
"""

from __future__ import annotations

import json
import sqlite3
import zlib
from collections.abc import Callable
from pathlib import Path
from typing import Any

from . import claude_cli
from . import social_rules as rules
from .social_template import rule_facts, spoken_benefits, template_caption, template_hashtags

SOCIAL_PROMPT_VERSION = 2  # 2: Shopee 150 incl. CTA + hashtags, no "racun" tags
ANGLES = ["masalah pembeli", "situasi pakai", "bukti dan detail", "harga dan nilai",
          "kesan pertama", "perbandingan"]

_SPOKEN_MAX = 4000
_FACT_KEYS = ("category", "variant", "size", "target", "search_keyword")

_SYSTEM = f"""Kamu copywriter senior TikTok Shop dan Shopee Video untuk Indonesia. Kamu paham \
pencarian, FYP, dan psikologi pembeli. Kamu menulis seperti kreator sungguhan: santai, tidak \
berlebihan, jujur sesuai fakta produk.

Aturan:
- Caption BUKAN ringkasan video. Jangan menceritakan ulang isi ucapan.
- Keunggulan produk hanya boleh dari ucapan talent. Setiap keunggulan wajib menyertakan \
kata-kata talent yang jadi sumbernya (field "said"). Jangan mengarang angka, durasi, atau harga.
- Tulis dalam bahasa Indonesia. Tanpa link apa pun. Jangan menyebut platform lain \
(caption TikTok tidak menyebut Shopee, dan sebaliknya). Jangan menyebut nama toko kecil.
- Jangan menulis ajakan beli atau "cek link/keranjang": itu ditambahkan otomatis.
- Jangan pakai #fyp, #viral, atau hashtag sejenis. Hashtag huruf kecil.
- Jangan pakai hashtag "racun" apa pun (#racuntiktok, #racunshopee, dan sejenisnya).

Aturan per platform:
- tiktok: "body" (sebelum ajakan dan hashtag) paling banyak {rules.LIMITS["tiktok"]} karakter. \
Baris 1: hook + satu kata kunci pencarian. Baris 2: satu alasan beli atau kapan dipakai. \
Hashtag 4-5: kategori, long-tail, gaya/acara, dan {rules.PLATFORM_TAG["tiktok"]}.
- shopee: SELURUH caption (body + ajakan "{rules.CTA}" + hashtag) paling banyak \
{rules.LIMITS["shopee"]} karakter, jadi body cukup satu kalimat pendek, sekitar 70 karakter. \
Awali dengan kata kunci deskriptif (mudah dicari), isinya berbeda dari TikTok. Hashtag 2-3.

Jawab HANYA dengan JSON sesuai skema, tanpa teks lain."""

_SHORTEN_SYSTEM = ("Kamu copywriter Indonesia. Persingkat caption yang diberikan sampai muat "
                   "batas panjangnya. Pertahankan gaya dan isinya, jangan tambah link atau "
                   "ajakan beli. Jawab HANYA dengan JSON sesuai skema.")


def _schema(platforms: list[str]) -> dict[str, Any]:
    strs = {"type": "string"}
    caption = {"type": "object", "required": ["body", "hashtags", "uses_benefits"],
               "properties": {"body": strs, "hashtags": {"type": "array", "items": strs},
                              "uses_benefits": {"type": "array", "items": {"type": "integer"}}}}
    return {"type": "object", "required": ["facts", "benefits", "angle", "captions"],
            "properties": {
                "facts": {"type": "object", "required": list(_FACT_KEYS),
                          "properties": {k: strs for k in _FACT_KEYS}},
                "benefits": {"type": "array", "items": {
                    "type": "object", "required": ["text", "said"],
                    "properties": {"text": strs, "said": strs}}},
                "angle": strs,
                "captions": {"type": "object", "required": platforms,
                             "properties": {p: caption for p in platforms}}}}


def _shorten_schema(platforms: list[str]) -> dict[str, Any]:
    body = {"type": "object", "required": ["body"], "properties": {"body": {"type": "string"}}}
    return {"type": "object", "required": ["captions"], "properties": {
        "captions": {"type": "object", "required": platforms,
                     "properties": {p: body for p in platforms}}}}


def _user_prompt(product: dict[str, str], spoken: str, angle: str,
                 siblings: list[str]) -> str:
    parts = [f"Nama produk: {product.get('name', '')}",
             f"Judul Shopee: {product.get('title', '')}",
             f"Judul cover: {product.get('cover_title', '')}",
             f"Ucapan talent di video:\n{spoken[:_SPOKEN_MAX]}",
             f"Sudut caption untuk video ini: {angle}"]
    if siblings:
        parts.append("Caption video lain dari produk yang sama, jangan mirip ini:\n"
                     + "\n---\n".join(siblings))
    return "\n\n".join(parts)


def _fact_dict(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        return {}
    return {k: str(raw.get(k) or "").strip() for k in _FACT_KEYS}


def _ai_answer(chat: Callable[..., Any], cfg: dict[str, Any], system: str, user: str,
               schema: dict[str, Any]) -> dict[str, Any] | None:
    try:
        answer = chat(cfg, system, user, schema)
    except Exception:  # noqa: BLE001 - any AI failure means template, never an error
        return None
    return answer if isinstance(answer, dict) else None


def _shorten(chat: Callable[..., Any], cfg: dict[str, Any],
             long: dict[str, tuple[str, int]]) -> dict[str, str]:
    """One call for every too-long platform (body, body limit); returns the new bodies."""
    platforms = list(long)
    lines = [f"- {p} (paling banyak {limit} karakter): {body}"
             for p, (body, limit) in long.items()]
    answer = _ai_answer(chat, cfg, _SHORTEN_SYSTEM,
                        "Persingkat caption ini:\n" + "\n".join(lines), _shorten_schema(platforms))
    out: dict[str, str] = {}
    try:
        for p in platforms:
            out[p] = str(answer["captions"][p]["body"])  # type: ignore[index]
    except (KeyError, TypeError):
        return {}
    return out


def _kept_benefits(raw: Any, spoken: str, product: str) -> tuple[list[dict[str, str]], set[int]]:
    """Benefits whose source words were really said, plus the indexes of the dropped ones."""
    kept: list[dict[str, str]] = []
    dropped: set[int] = set()
    items = raw if isinstance(raw, list) else []
    for i, b in enumerate(items):
        try:
            text, src = str(b["text"]).strip(), str(b["said"]).strip()
        except (KeyError, TypeError):
            dropped.add(i)
            continue
        if text and rules.said(src, spoken) and not rules.unsaid_numbers(text, spoken, product):
            kept.append({"text": text, "said": src})
        else:
            dropped.add(i)
    return kept, dropped


def _clean_ai_caption(platform: str, cap: Any, facts: dict[str, str],
                      dropped: set[int], spoken: str,
                      product: str) -> tuple[str, list[str], str | None]:
    """(body, hashtags, problem) for one AI caption; problem None means it passes."""
    try:
        body = rules.strip_ctas(str(cap["body"])).strip()
        tags = [str(t) for t in cap["hashtags"]]
        used = {int(i) for i in cap.get("uses_benefits", [])}
    except (KeyError, TypeError, ValueError, AttributeError):
        return "", [], "empty"
    hashtags = rules.clean_hashtags(tags, platform, template_hashtags(platform, facts))
    if used & dropped:
        return body, hashtags, "unspoken"
    if rules.unsaid_numbers(body, spoken, product):
        return body, hashtags, "unspoken_number"
    return body, hashtags, rules.check(body, hashtags, platform)


def _write_log(log_path: Path, entry: dict[str, Any]) -> None:
    try:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        with log_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError:
        pass  # a log failure must never cost the caption


def make_social(product: dict[str, str], spoken: str, variety: int, siblings: list[str],
                cfg: dict[str, Any], platforms: list[str], mode: str,
                chat: Callable[..., Any] | None = None,
                log_path: Path | None = None) -> dict[str, Any]:
    """The social.json body (without created / attempts)."""
    chat = chat or claude_cli.chat_json
    name = product.get("name") or product.get("cover_title") or product.get("title") or ""
    product_text = " ".join(product.get(k, "") for k in ("name", "title", "cover_title"))
    angle = ANGLES[variety % len(ANGLES)]
    facts = {**dict.fromkeys(_FACT_KEYS, ""), **rule_facts(name, product.get("title", ""))}
    benefits: list[dict[str, str]] = []
    result: dict[str, Any] = {
        "prompt_version": SOCIAL_PROMPT_VERSION, "mode": mode,
        "model": cfg.get("model") if mode == "ai" else None,
        "variety": variety, "angle": angle, "facts": facts, "benefits": benefits,
        "platforms": {}, "error": None}

    answer = None
    if mode == "ai":
        answer = _ai_answer(chat, cfg, _SYSTEM, _user_prompt(product, spoken, angle, siblings),
                            _schema(platforms))
    ai_caps: dict[str, Any] = {}
    dropped: set[int] = set()
    if answer is not None:
        ai_facts = _fact_dict(answer.get("facts"))
        facts.update({k: v for k, v in ai_facts.items() if v})
        kept, dropped = _kept_benefits(answer.get("benefits"), spoken, product_text)
        benefits.extend(kept)
        if isinstance(answer.get("angle"), str) and answer["angle"].strip():
            result["angle"] = answer["angle"].strip()
        caps = answer.get("captions")
        ai_caps = caps if isinstance(caps, dict) else {}

    good: dict[str, tuple[str, list[str]]] = {}
    long: dict[str, tuple[str, list[str]]] = {}
    for p in platforms:
        if p not in ai_caps:
            continue
        body, hashtags, problem = _clean_ai_caption(p, ai_caps[p], facts, dropped,
                                                     spoken, product_text)
        if problem is None:
            good[p] = (body, hashtags)
        elif problem == "too_long":
            long[p] = (body, hashtags)

    if long:
        shorter = _shorten(chat, cfg, {p: (b, rules.body_limit(p, tags))
                                        for p, (b, tags) in long.items()})
        for p, (_, hashtags) in long.items():
            if p in shorter:
                body = rules.strip_ctas(shorter[p]).strip()
                if (rules.check(body, hashtags, p) is None
                        and not rules.unsaid_numbers(body, spoken, product_text)):
                    good[p] = (body, hashtags)

    template_benefits = [b["text"] for b in benefits] or spoken_benefits(spoken)
    out: dict[str, Any] = {}
    for p in platforms:
        if p in good:
            body, hashtags = good[p]
            out[p] = {"body": body, "hashtags": hashtags,
                      "text": rules.compose(body, hashtags), "source": "ai"}
            continue
        try:
            out[p] = template_caption(p, name, facts, template_benefits, variety)
        except Exception as e:  # noqa: BLE001 - the step must never raise
            result["error"] = f"{type(e).__name__}: {e}"
    result["platforms"] = out

    if answer is not None and log_path is not None:
        _write_log(log_path, {
            "product": {k: product.get(k, "") for k in ("name", "title", "cover_title")},
            "facts": facts, "benefits": benefits, "angle": result["angle"],
            "model": cfg.get("model"), "prompt_version": SOCIAL_PROMPT_VERSION,
            "captions": out})
    return result


def _fallback_key(job_id: str) -> int:
    return zlib.crc32(job_id.encode()) % 997


def product_job_ids(c: sqlite3.Connection, product_id: str) -> list[str]:
    """Job ids of a product's videos, ordered by video id."""
    rows = c.execute("SELECT id FROM jobs WHERE product_id=? AND video_id IS NOT NULL "
                     "ORDER BY video_id", (product_id,)).fetchall()
    return [r[0] for r in rows]


def variety_key(c: sqlite3.Connection | None, job_id: str, product_id: str | None) -> int:
    """The job's position among its product's videos (by video id); a stable number from the
    job id when the dashboard database cannot say."""
    if c is not None and product_id:
        try:
            ids = product_job_ids(c, product_id)
            if job_id in ids:
                return ids.index(job_id)
        except sqlite3.Error:
            pass
    return _fallback_key(job_id)


def sibling_captions(work_root: Path, job_ids: list[str], platform: str = "tiktok",
                     limit: int = 3) -> list[str]:
    """Captions already made for other videos of the same product (missing files skipped)."""
    out: list[str] = []
    for jid in job_ids:
        try:
            data = json.loads((work_root / jid / "social.json").read_text(encoding="utf-8"))
            text = data["platforms"][platform]["text"]
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if isinstance(text, str) and text.strip():
            out.append(text)
        if len(out) >= limit:
            break
    return out
