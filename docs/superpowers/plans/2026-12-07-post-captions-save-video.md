# Post captions and Save video Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every finished video gets a TikTok and a Shopee caption (Claude, template fallback) shown and copyable on the Upload page, and the Download button becomes "Simpan video" (iPhone share sheet to Photos, plain download elsewhere).

**Architecture:** A new engine step `social` (after `cover`) writes `social.json` in the job work dir from pure modules: `social_rules.py` (guards), `social_template.py` (fallback captions), `social.py` (AI call + orchestration). The backend gets `app/social.py`: a one-at-a-time runner and a one-minute sweep that runs `autoeditaff step social --job <id>` without touching job status, two routes, and the captions in `GET /api/upload`. The web gets a caption panel (cards on phones, an expanding row on desktop) and a rewritten `DownloadButton` with the iOS share flow.

**Tech Stack:** Python 3.12 + uv + ruff + pytest (engine, backend/FastAPI); React 19 + TanStack Query + Tailwind + Vitest (web).

**Spec:** `docs/superpowers/specs/2026-12-07-post-captions-save-video-design.md` (approved, f13bbcb)

## Global Constraints

- CTA, exact text, own line, right before the hashtags: `Cek keranjang kiri bawah ya!`
- Body limits (text before CTA and hashtags): TikTok 150 characters, Shopee 200.
- TikTok hashtags 4-5, lowercase, include `#racuntiktok` or `#tiktokshop`; Shopee 3-5, lowercase, include `#racunshopee`. Never `#fyp`/`#viral` (also `#fypシ`, `#foryou`, `#foryoupage`).
- No links in any caption; a TikTok caption never names Shopee and a Shopee caption never names TikTok.
- Benefits only from the talent's spoken words, loose match (most content words, -nya/-kan/-an ignored), numbers exact.
- The `social` step never fails the job; every run writes `social.json` with the current prompt version.
- No Ollama for captions: Claude fails -> template.
- Sweep: every 60 s, `done` jobs finished in the last 30 days, at least one of tiktok/shopee unreported, `social.json` missing or older prompt version; max 6 per sweep; one run at a time; never while the job is queued/running; reported platforms keep their caption.
- Running `social` from the backend must not change the job row (status, ready, timestamps, progress).
- Logs: `MEDIA_ROOT/logs/social_ai.jsonl` (engine), `MEDIA_ROOT/logs/social_copies.jsonl` (backend).
- iOS share flow only on iPhone/iPad; above 100 MB (GUESS) plain download; Android/PC plain download.
- Every new UI string in both `en` and `id` blocks; 44 px tap targets on phones (`h-11 md:h-10`, as elsewhere).
- Engine code: ruff + type hints, pure functions taking data and returning JSON-serializable dicts. Never read media.
- Git: never stash, reset, restore, or clean; commit only your task's files.

## Review Focus

1. Dashboard opened over plain `http://` on the Wi-Fi (how phones reach it today): `navigator.share` and `navigator.clipboard` don't exist there. Expected: Save falls back to the plain download, Copy falls back to a selected-textarea `execCommand('copy')`. Tests in Task 7 and Task 8.
2. Product not in the catalog (`catalog.find` returns None) or empty spoken text: the step still writes captions (generic template pattern). Tests in Task 2 and Task 4.
3. An old job whose job template has no `social:` section: defaults come from `default.yaml` through `load_template`'s merge. Test in Task 4.
4. A job re-queued for a re-edit while its `social` run is waiting: the runner skips it (the re-edit runs `social` itself). Test in Task 5.
5. The Claude answer has a benefit the talent never said, used by a caption: that platform falls back to template, the other platform keeps its AI caption. Test in Task 3.

---

### Task 1: Caption guards (`social_rules.py`)

**Files:**
- Create: `engine/autoeditaff/social_rules.py`
- Test: `engine/tests/test_social_rules.py`

**Interfaces:**
- Produces:
  - `CTA: str = "Cek keranjang kiri bawah ya!"`, `LIMITS = {"tiktok": 150, "shopee": 200}`, `PLATFORM_TAG = {"tiktok": "#racuntiktok", "shopee": "#racunshopee"}`
  - `has_link(text: str) -> bool`
  - `names_other_platform(text: str, platform: str) -> bool`
  - `strip_ctas(body: str) -> str` — removes sentences/lines that ask to click/check a link/cart/bio/checkout (including any existing "cek keranjang" line)
  - `clean_hashtags(tags: list[str], platform: str, extra: list[str]) -> list[str]` — lowercase, `#` prefix, no spaces, dedupe, banned removed, other platform's name removed, required platform tag present, count clamped (tiktok 4-5, shopee 3-5), topped up from `extra` when short
  - `compose(body: str, hashtags: list[str]) -> str` — `f"{body}\n{CTA}\n{' '.join(hashtags)}"`
  - `check(body: str, hashtags: list[str], platform: str) -> str | None` — None when OK, else a reason: `"link"`, `"other_platform"`, `"too_long"`, `"empty"`
  - `said(phrase: str, spoken: str) -> bool` — loose benefit match

- [ ] **Step 1: Write the failing tests**

```python
from autoeditaff import social_rules as r

def test_links_rejected():
    for t in ["cek https://shope.ee/abc", "www.tokoku.com", "shope.ee/x", "vt.tiktok.com/ZS1",
              "beli di tokoku.co.id ya"]:
        assert r.has_link(t), t
    assert not r.has_link("Parfum 35ml wanginya awet. Mantap!")

def test_other_platform_named():
    assert r.names_other_platform("Racun shopee nih", "tiktok")
    assert r.names_other_platform("viral di TikTok", "shopee")
    assert not r.names_other_platform("Racun shopee nih", "shopee")

def test_ctas_stripped_and_cta_composed():
    body = r.strip_ctas("Wangi awet seharian. Klik produk di video ini! Cek keranjang kuning ya")
    assert "klik" not in body.lower() and "keranjang" not in body.lower()
    text = r.compose("Wangi awet seharian.", ["#parfum", "#racuntiktok"])
    assert text.splitlines()[1] == r.CTA and text.splitlines()[2].startswith("#")

def test_hashtags_cleaned():
    tags = r.clean_hashtags(["#FYP", "#Parfum", "parfum wanita", "#viral", "#racunshopee"],
                            "tiktok", extra=["#parfumlokal", "#rekomendasiparfum", "#wangi"])
    assert "#fyp" not in tags and "#viral" not in tags and "#racunshopee" not in tags
    assert "#parfumwanita" in tags and ("#racuntiktok" in tags or "#tiktokshop" in tags)
    assert 4 <= len(tags) <= 5 and all(t == t.lower() for t in tags)
    s = r.clean_hashtags(["#a", "#b", "#c", "#d", "#e", "#f"], "shopee", extra=[])
    assert len(s) <= 5 and "#racunshopee" in s

def test_check_length_counts_body_only():
    assert r.check("x" * 150, ["#a"], "tiktok") is None
    assert r.check("x" * 151, ["#a"], "tiktok") == "too_long"
    assert r.check("x" * 200, ["#a"], "shopee") is None
    assert r.check("", ["#a"], "shopee") == "empty"

def test_said_is_loose_but_numbers_exact():
    spoken = "jadi wanginya tuh awet banget sampe sore, botolnya 35 ml"
    assert r.said("wangi awet", spoken)
    assert r.said("wanginya awet sampai sore", spoken)  # most content words present
    assert not r.said("tahan 12 jam", spoken)
    assert not r.said("bikin kulit glowing", spoken)
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd engine; uv run pytest tests/test_social_rules.py -q`
Expected: FAIL, `ModuleNotFoundError: autoeditaff.social_rules`

- [ ] **Step 3: Implement `social_rules.py`**

`said`: lowercase, drop punctuation, strip suffixes `nya|kan|lah|kah|an` from words longer than 4 letters (both sides), ignore words shorter than 3 and a small stopword set (`yang, dan, di, ke, ini, itu, buat, sama, jadi, banget, sampai, sampe, tuh, nih`); true when at least 60% (GUESS) of the phrase's content words are in the spoken words AND every token containing a digit is in the spoken tokens. Link regex covers `https?://`, `www.`, `shope.ee`, `vt.tiktok`, `tiktok.com`, `shopee.co.id`, and `word.(com|co.id|id|ee|me|ly|link)` followed by a boundary or `/`.

- [ ] **Step 4: Run to verify they pass**

Run: `cd engine; uv run pytest tests/test_social_rules.py -q; uv run ruff check autoeditaff tests`
Expected: all pass, ruff clean

- [ ] **Step 5: Commit**

```bash
git add engine/autoeditaff/social_rules.py engine/tests/test_social_rules.py
git commit -m "engine: caption guards for post captions"
```

### Task 2: Template captions (`social_template.py`)

**Files:**
- Create: `engine/autoeditaff/social_template.py`
- Test: `engine/tests/test_social_template.py`

**Interfaces:**
- Consumes: Task 1 `clean_hashtags`, `compose`, `check`, `strip_ctas`.
- Produces:
  - `rule_facts(name: str, title: str) -> dict[str, str]` — keys `category`, `size`, `target` (empty string when unknown)
  - `spoken_benefits(spoken: str) -> list[str]` — canonical phrases from a fixed list found in the spoken text, in list order
  - `template_caption(platform: str, product: str, facts: dict[str, str], benefits: list[str], variety: int) -> dict[str, Any]` — `{"body", "hashtags", "text", "source": "template"}`, always passes `social_rules.check`
  - `template_hashtags(platform: str, facts: dict[str, str]) -> list[str]`

- [ ] **Step 1: Write the failing tests**

```python
from autoeditaff import social_rules as r, social_template as st

def test_rule_facts():
    f = st.rule_facts("HEURA Eau de Parfum Wanita 35ml", "")
    assert f == {"category": "parfum", "size": "35ml", "target": "wanita"}
    assert st.rule_facts("Wardah Lightening Serum 20 ml", "")["category"] == "serum"
    assert st.rule_facts("Botol Ajaib", "") == {"category": "", "size": "", "target": ""}

def test_spoken_benefits():
    b = st.spoken_benefits("wanginya awet banget, terus nggak lengket di kulit")
    assert "awet" in b and "nggak lengket" in b

def test_variety_changes_pattern():
    facts = {"category": "parfum", "size": "35ml", "target": "wanita"}
    bodies = {st.template_caption("tiktok", "HEURA EDP", facts, ["awet", "lembut"], v)["body"]
              for v in range(4)}
    assert len(bodies) == 4

def test_always_valid_even_with_nothing_known():
    for p in ("tiktok", "shopee"):
        c = st.template_caption(p, "Botol Ajaib", {"category": "", "size": "", "target": ""}, [], 7)
        assert c["source"] == "template" and r.check(c["body"], c["hashtags"], p) is None
        assert c["text"] == r.compose(c["body"], c["hashtags"])
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd engine; uv run pytest tests/test_social_template.py -q`
Expected: FAIL, module missing

- [ ] **Step 3: Implement `social_template.py`**

Patterns (exact starting copy; `{benefit1}`/`{benefit2}` are the first two benefits; a pattern needing a missing field is skipped and the next one tried, wrapping; the generic pattern is the last resort). Pattern index = `variety % 4`.

TikTok:
1. `"{benefit1}, {category} yang lagi aku pakai"`
2. `"Cari {category} {target} yang {benefit1}? Ini salah satunya"`
3. `"{product}: {benefit1} dan {benefit2}"`
4. `"{category} {size} yang {benefit1}, cocok buat dipakai harian"`
- generic: `"Lagi coba {product}, ini kesan pertamaku"`

Shopee:
1. `"{category} {target} {size} yang {benefit1}. {benefit2} juga"`
2. `"{product}, {category} yang {benefit1} dan {benefit2}"`
3. `"{category} {size} buat kamu yang cari {benefit1}"`
4. `"{category} {target} dengan {benefit1}, enak dipakai harian"`
- generic: `"{product}, dicoba langsung buat dipakai harian"`

First letter capitalized; double spaces collapsed. Category keywords (GUESS, extend freely): parfum (parfum, perfume, edp, edt, eau de), serum, toner, sunscreen (sunscreen, sunblock, spf), pelembab (moisturizer, pelembab), lipstik (lipstick, lip cream, lip tint), cushion, bedak, sabun muka (facial wash, cleanser, sabun muka), body lotion, sampo (shampoo, sampo), masker. Target: wanita (wanita, women, cewek), pria (pria, men, cowok), unisex. Size: `\d+\s?(ml|gr|g|gram)` normalized without space. Benefit list (canonical phrase, matched loosely via `social_rules.said`): awet, tahan lama, wangi, lembut, segar, nggak lengket, ringan, cepat meresap, nggak nyengat, adem, lembap, halus, glowing. Hashtags: TikTok `#{category}`, `#{category}{target}`, `#rekomendasi{category}`, `#racuntiktok`; Shopee `#{category}`, `#rekomendasi{category}`, `#racunshopee`; no category -> `#rekomendasiproduk`, `#reviewjujur`, `#racuntiktok`, `#tiktokshop` / `#rekomendasiproduk`, `#reviewjujur`, `#racunshopee`; all through `clean_hashtags`. If a body is over the limit, drop `{benefit2}` patterns, then use the generic.

- [ ] **Step 4: Run to verify they pass**

Run: `cd engine; uv run pytest tests/test_social_template.py tests/test_social_rules.py -q; uv run ruff check autoeditaff tests`
Expected: pass, ruff clean

- [ ] **Step 5: Commit**

```bash
git add engine/autoeditaff/social_template.py engine/tests/test_social_template.py
git commit -m "engine: template captions as the caption fallback"
```

### Task 3: AI captions and orchestration (`social.py`)

**Files:**
- Create: `engine/autoeditaff/social.py`
- Test: `engine/tests/test_social.py`

**Interfaces:**
- Consumes: Task 1, Task 2; `claude_cli.chat_json(cfg, system, user, schema)`; `llm.LLMError`.
- Produces:
  - `SOCIAL_PROMPT_VERSION = 1` (module-level int literal; the backend reads it with `ast`)
  - `ANGLES = ["masalah pembeli", "situasi pakai", "bukti dan detail", "harga dan nilai", "kesan pertama", "perbandingan"]`
  - `make_social(product: dict[str, str], spoken: str, variety: int, siblings: list[str], cfg: dict[str, Any], platforms: list[str], mode: str, chat: Callable[..., Any] | None = None, log_path: Path | None = None) -> dict[str, Any]` — returns the `social.json` body (spec section 7) without `created`/`attempts`; `product` keys `name`, `title`, `cover_title`; `cfg` is the template's `social:` section plus `timeout`; `mode` is `"ai"` or `"template"`; `chat` defaults to `claude_cli.chat_json`

- [ ] **Step 1: Write the failing tests** (fake `chat` returns canned dicts; assert on the returned dict)

```python
def test_ai_caption_passes_guards(): ...
    # canned answer with a good tiktok + shopee caption -> both source "ai", text has CTA line
    # before hashtags, model == cfg["model"], prompt_version == SOCIAL_PROMPT_VERSION

def test_ai_failure_falls_back_to_template():
    # chat raises LLMError -> both platforms source "template", error is None, mode "ai"

def test_bad_answer_falls_back_per_platform():
    # tiktok body contains "https://shope.ee/x", shopee fine -> tiktok "template", shopee "ai"

def test_too_long_shortened_once_then_template():
    # first answer tiktok body 180 chars; second (shorten) call returns 120 chars -> "ai", 2 calls
    # same but shorten call returns 170 chars -> "template", exactly 2 calls

def test_unspoken_benefit_drops_caption():
    # benefits [{"text":"tahan 12 jam","said":"tahan 12 jam"}], spoken lacks "12";
    # tiktok uses_benefits [0] -> tiktok "template"; shopee uses_benefits [] -> stays "ai";
    # result["benefits"] has no "tahan 12 jam"

def test_template_mode_makes_no_call():
    # mode "template", chat that raises if called -> both "template"

def test_variety_picks_angle_and_siblings_are_sent():
    # capture the user prompt: contains ANGLES[variety % 6] and each sibling caption text

def test_ai_log_line_written(tmp_path):
    # log_path=tmp_path/"social_ai.jsonl" -> one JSON line with product, facts, benefits,
    # angle, model, prompt_version, captions
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd engine; uv run pytest tests/test_social.py -q`
Expected: FAIL, module missing

- [ ] **Step 3: Implement `make_social`**

One Claude call with schema `{facts: {category, variant, size, target, search_keyword}, benefits: [{text, said}], angle, captions: {<platform>: {body, hashtags: [str], uses_benefits: [int]}}}` (only the requested platforms). System prompt: the persona from spec section 3 (Indonesian), the platform rules table, "caption bukan ringkasan video", "keunggulan hanya dari ucapan talent", JSON only. User prompt: product name/title/cover title, the spoken text (first 4000 chars), the angle `ANGLES[variety % len(ANGLES)]`, the sibling captions as "jangan mirip ini". After the answer: drop benefits where `social_rules.said(b["said"], spoken)` is false; per platform run `strip_ctas`, `clean_hashtags(..., extra=template_hashtags(platform, facts))`, `check`; a platform that uses a dropped benefit, names a link/other platform, or is empty goes to `template_caption`; `too_long` platforms go into ONE shorten call (schema `{captions: {<platform>: {body}}}`), re-checked, still bad -> template. Facts for template fallbacks: the AI facts when present, else `rule_facts`. Benefits for template fallbacks: kept AI benefit texts, else `spoken_benefits(spoken)`. `error` is None unless even the template raised. Append the AI log line only when the AI answered.

- [ ] **Step 4: Run to verify they pass**

Run: `cd engine; uv run pytest tests/test_social*.py -q; uv run ruff check autoeditaff tests`
Expected: pass, ruff clean

- [ ] **Step 5: Commit**

```bash
git add engine/autoeditaff/social.py engine/tests/test_social.py
git commit -m "engine: AI post captions with guards and template fallback"
```

### Task 4: The `social` pipeline step

**Files:**
- Modify: `engine/autoeditaff/pipeline.py` (STEPS, RUNNERS, OUTPUTS, new `step_social`)
- Modify: `engine/autoeditaff/templates/default.yaml` (new `social:` section after `cover:`/`ai:`)
- Modify: `engine/autoeditaff/social.py` (add `variety_key`, `sibling_captions`)
- Modify: `CLAUDE.md` (Commands: `uv run autoeditaff step social --job <id>   # post captions -> social.json`)
- Test: `engine/tests/test_social_step.py`

**Interfaces:**
- Consumes: Task 3 `make_social`, `SOCIAL_PROMPT_VERSION`; `catalog.find`, `catalog.db()`; `tagline_mod.spoken_text(transcript, edl)`; `get_settings().media_root`.
- Produces:
  - `STEPS` ends with `"cover", "social"`; `OUTPUTS["social"] = "social.json"`
  - `social.variety_key(c: sqlite3.Connection | None, job_id: str, product_id: str | None) -> int` — index of the job among `SELECT id FROM jobs WHERE product_id=? AND video_id IS NOT NULL ORDER BY video_id`; job absent / no table / no connection -> `zlib.crc32(job_id.encode()) % 997`
  - `social.sibling_captions(work_root: Path, job_ids: list[str], platform: str = "tiktok", limit: int = 3) -> list[str]`
  - Request marker `social_request.json` in the job dir: `{"mode": "ai" | null, "platforms": ["tiktok", ...] | null}`; consumed (deleted) by the step. `mode` null = template's `social.mode`; `platforms` null = template's `social.platforms`.
  - `default.yaml`:
    ```yaml
    social:                     # post captions for TikTok/Shopee (Upload page)
      mode: ai                  # ai (Claude, template if it fails) | template
      model: sonnet
      platforms: [tiktok, shopee]
    ```

- [ ] **Step 1: Write the failing tests** (monkeypatch `pipeline.catalog.find`, `pipeline.social.make_social` where noted; build a Job in `tmp_path` with `job.json`, `transcript.json`, `edl.json`)

```python
def test_step_writes_social_json_with_version_and_attempts(): ...
    # fake make_social -> step writes social.json with prompt_version, created, attempts == 1;
    # running again -> attempts == 2

def test_step_never_raises():
    # make_social raises RuntimeError -> social.json has error set, prompt_version current,
    # step returns normally

def test_request_marker_platforms_keep_reported_ones():
    # old social.json has shopee caption X; marker {"mode": "ai", "platforms": ["tiktok"]}
    # -> make_social called with platforms ["tiktok"] and mode "ai"; shopee caption X kept;
    # marker file deleted

def test_product_missing_from_catalog_uses_job_product_name():
    # catalog.find -> None; make_social receives product name from job.json "product"

def test_default_template_has_social_section():
    # load_template(None)["social"] == {"mode": "ai", "model": "sonnet", "platforms": ["tiktok", "shopee"]}
    # load_template(<yaml without social>)["social"]["mode"] == "ai"

def test_variety_key_orders_by_video_id():
    # in-memory sqlite with jobs(id, product_id, video_id): j1 V0003, j2 V0001, j3 V0002 (same
    # product) -> variety_key(c, "j1", p) == 2; unknown job -> crc32 fallback; None conn -> fallback
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd engine; uv run pytest tests/test_social_step.py -q`
Expected: FAIL (`step_social` missing)

- [ ] **Step 3: Implement `step_social(job: Job) -> dict[str, Any]`**

Wrap everything in `try/except Exception` -> write `{prompt_version, created, attempts, error: repr(exc)[:300], platforms: <old platforms or {}>}`. The Claude cfg is `{**tpl["social"], "timeout": tpl.get("ai", {}).get("timeout", 300)}`; `bin` from `tpl["ai"]` if set. Spoken text from `transcript.json` + `edl.json` (empty string when missing). Siblings: other job ids of the same product from the same query as `variety_key`. Log path `get_settings().media_root / "logs" / "social_ai.jsonl"` (mkdir parents). Return a small summary `{"mode", "sources": {platform: source}}`. Check `pipeline.run`'s "exists, skipped" rule: `social` is skipped when `social.json` exists unless forced, like other steps (the backend always runs it with `step`, which forces).

- [ ] **Step 4: Run all engine tests**

Run: `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests`
Expected: all pass, ruff clean

- [ ] **Step 5: Commit**

```bash
git add engine/autoeditaff/pipeline.py engine/autoeditaff/social.py engine/autoeditaff/templates/default.yaml engine/tests/test_social_step.py CLAUDE.md
git commit -m "engine: social step writes post captions after the cover"
```

### Task 5: Backend caption runner, sweep, routes

**Files:**
- Create: `backend/app/social.py`
- Modify: `backend/app/main.py` (lifespan `social.start()`; `upload_list` adds `v["social"]`; two routes)
- Modify: `backend/app/access.py` (both routes in the uploader group next to `/api/upload`)
- Test: `backend/tests/test_social.py`, plus one test in `backend/tests/test_downloads.py`

**Interfaces:**
- Consumes: `worker.run_engine_sync(args, timeout)`, `config.work_dir()`, `db.list_jobs`, `db.get_job`, `posts.get_posts`, MEDIA_ROOT from `config`.
- Produces:
  - `PLATFORMS = ("tiktok", "shopee")`, `SWEEP_SEC = 60`, `SWEEP_MAX = 6`, `WINDOW_DAYS = 30`
  - `prompt_version() -> int` — `SOCIAL_PROMPT_VERSION` read with `ast` from `engine/autoeditaff/social.py` (same way `worker._engine_steps` reads `STEPS`)
  - `view(jid: str) -> dict[str, Any]` — `{"platforms": {...}, "model": str | None, "mode": str | None, "pending": bool}` (platforms `{}` when no file)
  - `request(jid: str, mode: str | None, platforms: list[str] | None) -> None` — writes `social_request.json`, enqueues, wakes the runner
  - `due(jobs: list[dict], posts_of: Callable[[str], dict], version_of: Callable[[str], int | None], current: int, now: float) -> list[tuple[str, list[str]]]` — pure: the sweep's picks (job id, unreported platforms), at most `SWEEP_MAX`; `version_of` gives the `prompt_version` in a job's `social.json` (None when missing); jobs already pending are filtered by the caller
  - `run_one(jid: str, run: Callable[[list[str]], Any] = ...) -> None` — skips jobs whose status is `queued`/`running`; calls `["step", "social", "--job", jid]`; swallows errors
  - `log_copy(job: dict, user: dict, platform: str, text: str) -> dict[str, Any]` — appends to `MEDIA_ROOT/logs/social_copies.jsonl`, returns the line
  - `start() -> None`
  - Routes: `POST /api/jobs/{jid}/social` -> `{"pending": true}` (409 when the job isn't `done`); `POST /api/jobs/{jid}/social/copied` body `{"platform": "tiktok" | "shopee", "text": str}` (max 5000 chars) -> the log line's `edited`

- [ ] **Step 1: Write the failing tests**

```python
def test_prompt_version_read_from_engine(): assert social.prompt_version() >= 1

def test_due_picks_unreported_recent_stale():
    # jobs: a done 1 day ago no social.json -> picked with ["tiktok","shopee"];
    # b done, shopee reported, social.json old version -> picked with ["tiktok"];
    # c done 40 days ago -> not picked; d running -> not picked; e both reported -> not picked;
    # f social.json current version -> not picked; 10 eligible -> only 6

def test_run_one_skips_busy_job_and_never_touches_the_row():
    # job status queued -> run not called; job done -> run called with
    # ["step","social","--job",jid] and db row (status, ready, updated, progress) unchanged;
    # run raising RuntimeError -> no exception

def test_regenerate_route_queues_ai_for_all_platforms(client):
    # POST /api/jobs/<done job>/social -> 200 {"pending": true}, social_request.json has
    # {"mode": "ai", "platforms": ["tiktok","shopee"]}; not-done job -> 409; talent -> 403

def test_copied_route_logs_edited_flag(client):
    # social.json tiktok text "A"; POST copied {"platform":"tiktok","text":"A"} -> edited false;
    # text "A!" -> edited true; the jsonl has user, job, video_id, platform, source, model,
    # prompt_version, text

def test_upload_list_carries_social(client):
    # GET /api/upload row has social.platforms.tiktok.text and social.pending False

# test_downloads.py
def test_download_file_supports_range_and_attachment(client):
    # after POST download, GET download-file with Range: bytes=0-9 -> 206, 10 bytes,
    # Content-Disposition starts with "attachment"
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd backend; uv run pytest tests/test_social.py tests/test_downloads.py -q`
Expected: FAIL (module missing; the Range test may already pass on Starlette 1.10, keep it as a guard)

- [ ] **Step 3: Implement `app/social.py`, routes, access, lifespan hook**

One daemon thread: loop `wait(SWEEP_SEC or wake)`, on each tick add `due(...)` picks via `request(jid, None, platforms)`, then drain the queue one job at a time with `run_one`. Pending state is an in-memory dict `jid -> "queued" | "running"`. `run_engine_sync` timeout 600 s. `edited` = copied text differs from the stored `text` for that platform (stripped).

- [ ] **Step 4: Run all backend tests**

Run: `cd backend; uv run pytest -q`
Expected: all pass (the pre-existing starlette warning is fine)

- [ ] **Step 5: Commit**

```bash
git add backend/app/social.py backend/app/main.py backend/app/access.py backend/tests/test_social.py backend/tests/test_downloads.py
git commit -m "backend: caption runner, one-minute sweep, regenerate and copy-log routes"
```

### Task 6: Web caption logic and API types

**Files:**
- Modify: `web/src/lib/api.ts` (types)
- Create: `web/src/lib/caption.ts`
- Test: `web/src/lib/caption.test.ts`

**Interfaces:**
- Produces:
  - `type SocialPlatform = 'tiktok' | 'shopee'`
  - `interface SocialCaption { body: string; hashtags: string[]; text: string; source: 'ai' | 'template' }`
  - `interface SocialInfo { platforms: Partial<Record<SocialPlatform, SocialCaption>>; model: string | null; mode: string | null; pending: boolean }`
  - `UploadVideo.social: SocialInfo`
  - `CAPTION_PLATFORMS: SocialPlatform[] = ['tiktok', 'shopee']`, `CAPTION_LIMITS = { tiktok: 150, shopee: 200 }`, `CTA = 'Cek keranjang kiri bawah ya!'`, `PLATFORM_NAME = { tiktok: 'TikTok', shopee: 'Shopee' }`
  - `bodyOf(text: string): string` — the lines before the CTA line, or before the first line starting with `#` when there's no CTA
  - `bodyLength(text: string): number` — `[...bodyOf(text)].length` (code points)
  - `copyText(text: string, deps?: { clipboard?: Pick<Clipboard, 'writeText'>; doc?: Document }): Promise<boolean>` — clipboard API when present, else a temporary readonly textarea, `setSelectionRange(0, len)`, `document.execCommand('copy')`

- [ ] **Step 1: Write the failing tests**

```ts
test('bodyOf stops at the CTA', () => {
  expect(bodyOf('Wangi awet\nDipakai pagi\nCek keranjang kiri bawah ya!\n#parfum')).toBe('Wangi awet\nDipakai pagi')
  expect(bodyOf('Halo\n#a #b')).toBe('Halo')
})
test('bodyLength counts emoji as one', () => expect(bodyLength('ab😀\n' + CTA)).toBe(3))
test('copyText uses the clipboard when there is one', async () => { /* writeText spy called, resolves true */ })
test('copyText falls back without a clipboard (plain http)', async () => { /* execCommand spy called with "copy", textarea removed after */ })
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd web; npx vitest run src/lib/caption.test.ts`
Expected: FAIL, module missing

- [ ] **Step 3: Implement types and `caption.ts`**

- [ ] **Step 4: Run tests and types**

Run: `cd web; npx vitest run src/lib/caption.test.ts; npx tsc -b`
Expected: pass; tsc may report places that build `UploadVideo` objects (test fixtures): give them `social: { platforms: {}, model: null, mode: null, pending: false }`

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/api.ts web/src/lib/caption.ts web/src/lib/caption.test.ts
git commit -m "web: caption types and helpers"
```

### Task 7: "Simpan video" (`DownloadButton` rewrite)

**Files:**
- Create: `web/src/lib/saveVideo.ts`
- Test: `web/src/lib/saveVideo.test.ts`
- Modify: `web/src/components/DownloadButton.tsx` (same export name and props, so `Upload.tsx`, `VideoPanel.tsx`, `JobDetail.tsx` need no call-site change)
- Modify: `web/src/i18n/jobDetail.ts` (both blocks)

**Interfaces:**
- Produces:
  - `SHARE_MAX_BYTES = 100 * 1024 * 1024`
  - `isIOS(nav: { userAgent: string; platform?: string; maxTouchPoints?: number }): boolean` — iPhone/iPad/iPod in the UA, or `platform === 'MacIntel' && maxTouchPoints > 1`
  - `canShareVideo(nav: Navigator): boolean` — `isIOS(nav) && typeof nav.canShare === 'function' && nav.canShare({ files: [new File([''], 'a.mp4', { type: 'video/mp4' })] })`
  - `fetchVideoFile(url: string, name: string, onProgress: (pct: number) => void, fetchFn?: typeof fetch): Promise<File | 'too_big'>` — reads the body stream, reports whole percents from `Content-Length`; returns `'too_big'` (and cancels the reader) when `Content-Length` > `SHARE_MAX_BYTES`
  - `shareFile(nav: Navigator, file: File): Promise<'shared' | 'blocked' | 'closed'>` — `NotAllowedError` -> `'blocked'`, `AbortError` -> `'closed'`, other errors rethrown
  - i18n `jobDetail.download`: `save: 'Save video' / 'Simpan video'`, `fetching: (pct: number) => \`Downloading ${pct}%\` / \`Mengunduh ${pct}%\``, `tapToSave: 'Tap to save to Photos' / 'Ketuk untuk simpan ke Foto'`, `saveAgain: 'Save again' / 'Simpan lagi'`

- [ ] **Step 1: Write the failing tests**

```ts
test('isIOS', () => {
  expect(isIOS({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })).toBe(true)
  expect(isIOS({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true)
  expect(isIOS({ userAgent: 'Mozilla/5.0 (Linux; Android 14)' })).toBe(false)
  expect(isIOS({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })).toBe(false)
})
test('canShareVideo is false without navigator.share (plain http)', () => { /* iPhone UA, no canShare */ })
test('fetchVideoFile reports progress and returns a named mp4 File', async () => { /* fake fetch with a 2-chunk stream, Content-Length 10 -> progress [50, 100], file.name, file.type */ })
test('fetchVideoFile refuses files over 100 MB', async () => { /* Content-Length 104857601 -> 'too_big' */ })
test('shareFile maps errors', async () => { /* share rejects DOMException NotAllowedError -> 'blocked'; AbortError -> 'closed'; resolves -> 'shared' */ })
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd web; npx vitest run src/lib/saveVideo.test.ts`
Expected: FAIL, module missing

- [ ] **Step 3: Implement `saveVideo.ts` and the button**

Button flow: tap -> if a File is kept for this button (`WeakMap<HTMLButtonElement, File>`, module-level) share it at once. Otherwise `POST /api/jobs/{id}/download` as today (`onDone` after it), then: `canShareVideo(navigator)` false -> anchor download as today; true -> `fetchVideoFile` with the label `fetching(pct)`; `'too_big'` -> anchor download; File -> keep it, `shareFile`: `'shared'`/`'closed'` -> label `saveAgain`; `'blocked'` -> label `tapToSave`. Idle label `save`. Disabled rules, help text, compact mode and `NeedsAccount` unchanged.

- [ ] **Step 4: Run tests and types**

Run: `cd web; npm test; npx tsc -b`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/saveVideo.ts web/src/lib/saveVideo.test.ts web/src/components/DownloadButton.tsx web/src/i18n/jobDetail.ts
git commit -m "web: Save video opens the iPhone share sheet, plain download elsewhere"
```

### Task 8: Caption panel on the Upload page

**Files:**
- Create: `web/src/components/upload/CaptionPanel.tsx`
- Create: `web/src/components/upload/UploadCard.tsx`
- Modify: `web/src/pages/Upload.tsx` (cards below `md`, table from `md`; caption toggle + expanding row; polling while pending; move `StateBadge`/`ReportChips` to `components/upload/` if the card needs them)
- Modify: `web/src/i18n/upload.ts` (both blocks)
- Test: `web/src/components/upload/CaptionPanel.test.tsx`

**Interfaces:**
- Consumes: Task 6 (`SocialInfo`, `CAPTION_PLATFORMS`, `CAPTION_LIMITS`, `PLATFORM_NAME`, `bodyLength`, `copyText`); Task 5 routes; existing `ReportButtons`, `DownloadButton`, `NeedsAccount`.
- Produces:
  - `CaptionPanel({ v }: { v: UploadVideo })`
  - `UploadCard({ v, lit, onDone, onReport }: { v: UploadVideo; lit: Platform | null; onDone: () => void; onReport: (p: Platform) => void })`
  - i18n `upload.caption`: `show: 'Show caption' / 'Lihat caption'`, `hide: 'Hide caption' / 'Tutup caption'`, `metaSoon: 'Meta · soon' / 'Meta · segera'`, `making: 'Writing caption…' / 'Caption sedang dibuat…'`, `template: 'Template' / 'Template'`, `ai: (m: string) => \`AI · ${m}\`` (same both), `copy: (p: string) => \`Copy ${p} caption\` / \`Salin caption ${p}\``, `copied: 'Copied' / 'Tersalin'`, `copiedLine: (p: string) => \`${p} caption copied, paste it in ${p}.\` / \`Caption ${p} tersalin, tinggal tempel di ${p}.\``, `regenerate: 'Rewrite' / 'Buat ulang'`, `none: 'No caption yet' / 'Belum ada caption'`, `copyFailed: "Couldn't copy. Select the text and copy it." / 'Gagal menyalin. Pilih teksnya lalu salin.'`

- [ ] **Step 1: Write the failing tests** (render with the app's test providers; mock `api.post`)

```tsx
test('tabs switch platform and Meta is not selectable', ...)          // Shopee tab shows shopee text; Meta has aria-disabled
test('source chip shows AI model, Template, or writing', ...)          // 'AI · sonnet' / 'Template' / 'Caption sedang dibuat…' when pending
test('counter shows body length over the limit', ...)                 // '118 / 150' for a 118-char body on TikTok
test('copy names the platform, says Tersalin, logs the copy', ...)     // button text 'Salin caption TikTok'; after click 'Tersalin' and the copiedLine; api.post('/api/jobs/j1/social/copied', {platform:'tiktok', text}) called
test('edited text is what gets copied', ...)                           // type in the box, copy -> posted text is the edited one
test('Buat ulang posts and the chip turns to writing', ...)            // api.post('/api/jobs/j1/social') called
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd web; npx vitest run src/components/upload/CaptionPanel.test.tsx`
Expected: FAIL, module missing

- [ ] **Step 3: Implement**

`CaptionPanel`: tab state (default `tiktok`); textarea text per platform, reset when the server's `text` for that platform changes; counter `${bodyLength}/${limit}`; Copy -> `copyText`; success -> label `copied` for 2 s plus `copiedLine(PLATFORM_NAME[p])` and fire-and-forget `POST copied`; failure -> `toast.error(copyFailed)`. Rewrite -> `POST /api/jobs/{id}/social`, then invalidate `['upload']`. No caption for a tab and not pending -> show `none` with the Rewrite button. `UploadCard` per the spec section 10 card (closed by default; Simpan video + Lihat caption, then the report buttons; caption opens below inside the card). Upload page: `md:hidden` card list and `hidden md:block` table; the table's actions cell gets a caption toggle (chevron, `aria-expanded`) that renders a following `<tr>` with one `colSpan` cell holding `CaptionPanel`. `useQuery` gets `refetchInterval: (q) => (q.state.data?.videos.some((v) => v.social?.pending) ? 5000 : false)`. All tap targets `h-11 md:h-10`.

- [ ] **Step 4: Run all web tests and types**

Run: `cd web; npm test; npx tsc -b`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add web/src/components/upload/CaptionPanel.tsx web/src/components/upload/CaptionPanel.test.tsx web/src/components/upload/UploadCard.tsx web/src/pages/Upload.tsx web/src/i18n/upload.ts
git commit -m "web: post captions on the Upload page, cards on phones"
```
