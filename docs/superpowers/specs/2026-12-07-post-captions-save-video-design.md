# Post captions and "Save video" on the Upload page

Date: 2026-12-07. Status: draft, waiting for the owner's approval.

## Why

The uploader posts each finished video to TikTok and Shopee by hand. Today they get the video
from the Upload page but write every caption themselves, and on an iPhone the Download button
puts the file in Files, not Photos, so the TikTok/Shopee apps can't pick it up easily.

A friend's tool (shared by the owner as a written guideline) solves both: an AI caption per
platform, made right after the edit, with a template fallback; and a save button that opens
the iPhone share sheet ("Save video" to Photos). The owner wants both copied into our Upload
page. The rest of the friend's Upload design (per-account chips, daily targets, uploader-account
restriction, 20-second polling, simple "uploaded" toggle, Telegram) is **not** wanted for now.

## Goals

1. Every finished video gets a ready-made caption for **TikTok** and **Shopee**, shown on its
   Upload card, copyable with one tap.
2. Captions are honest: product benefits come only from what the talent actually said.
3. Two videos of the same product get different captions.
4. A caption always exists: if the AI fails, a template caption is used.
5. A "Save video" button: on iPhone it saves to Photos through the share sheet; on Android and
   PC it downloads the file as today.
6. Logs that let us learn later which captions were used (and, once sales data exists, which
   sold).

## Non-goals

- Meta (Instagram/Threads/Facebook) captions: the data shape is ready for them and the tab
  shows "Meta · segera", but no Meta captions are made yet. YouTube Shorts: not now.
- Learning from sales, a template bank from captions that sold, switching the AI off: later.
- Daily targets, per-account chips, upload dates, restricting uploaders to accounts,
  Telegram, polling changes.
- Captions on the video page (`/jobs/:id`) or the product pop-up. Upload page only.
- Saving the uploader's hand edits of a caption back to the server (edits are logged, not
  stored as the new caption).

## Anti-goals (a failure even if it works)

- A caption that contains any link, or a TikTok caption that names Shopee (and vice versa).
- A caption that claims something the talent never said (e.g. "tahan 12 jam" when nobody said
  it).
- The uploader opens a fresh video and waits on the AI, or sees no caption at all.
- Two takes of one product with the same caption.
- On iPhone, "Save video" still ends up only in Files.
- The caption step breaks or delays the edit itself (a caption failure must never fail the job).

## Approaches considered

- **A. New engine step `social`, after `cover` (picked by the owner).** Caption made as part
  of the edit with the existing Claude CLI helper, stored as `social.json` in the job work dir,
  re-runnable on its own. Follows the project rule that every step writes JSON and can be
  re-run; captions are ready before the video reaches Upload. Costs about 10-30 s more per edit.
- B. Backend module with a SQLite captions table and a 60-second worker (the friend's way).
  Edits stay as fast, multi-model storage is easy, but the Claude caller is duplicated or the
  backend imports the engine, a new background loop is added, and captions leave the job work
  dir, which is each video's source of truth.
- C. Make the caption only when the card is opened. Simplest, but the uploader waits
  10-30 s on every new video. Dropped.

Note: the engine already has a step called `captions` (the burned-in `.ass` subtitles). The new
step is named `social` to avoid the clash.

## Design

### 1. The `social` engine step

- Added to `pipeline.STEPS` after `cover`; output `social.json`; runnable alone
  (`autoeditaff step social --job <id>`). The backend worker reads `STEPS` from the engine
  source, so it picks the step up without a backend change.
- **Never fails the job.** Any error ends in template captions (and, if even that can't run,
  a `social.json` with `error` set); the job still finishes `done`.
- Settings live in the template, new `social:` section (edited on the Templates page like
  every other step), my call:
  ```yaml
  social:
    mode: ai            # ai | template
    model: sonnet       # Claude model for captions
    platforms: [tiktok, shopee]   # meta later
  ```
  AI mode calls Claude through `claude_cli.chat_json` directly (our plan, no tools, no MCP,
  clean env). **No Ollama fallback here** (my call: a local 8B model writes worse captions than
  the template); Claude failing means template.
- The owner's "test" button from the friend's design is covered by "Buat ulang" on any card
  (my call, no separate settings button).

### 2. Inputs

- **Product:** from the catalog (`catalog.find(product_id, name)`): name, Shopee title, cover
  title. Our products are mostly perfume and skincare, not fashion, so the friend's fixed
  "jenis/bahan/target" facts become AI-extracted facts: `category` (e.g. parfum, serum),
  `variant`, `size`, `target` (wanita/pria/unisex/anak), plus a short `search_keyword`
  (category + target + main trait, e.g. "parfum wanita tahan lama").
- **What the talent said:** the spoken text of the final cut (`tagline.spoken_text(transcript,
  edl)`). Benefits are taken only from here.
- **Variety key:** the video's position among this product's videos, ordered by video ID
  (V0001…), read from `dashboard.sqlite3` (the engine already opens it for products). Fallback:
  a stable number from the job id. It picks the hook angle (AI) and the pattern (template).
- **Sibling captions:** up to 3 existing captions of other videos of the same product, sent to
  the AI as "don't repeat these" (my call, makes goal 3 hold even when angles repeat).

### 3. AI mode

- System prompt persona: senior TikTok Shop / Shopee Video copywriter for Indonesia, knows
  search and FYP and buyer psychology, writes like a real creator, not over the top, honest to
  the product facts. A caption is **not** a summary of the video; never retell the transcript.
- One call returns JSON: facts, benefits (each with the spoken words it came from), the angle
  used, and one caption per platform (`body` text and `hashtags` list, separately).
- Angle per video, chosen by the variety key, rotating through: buyer's problem, when/where
  it's used, proof/detail, price/value, first impression, comparison.
- **Benefit guard:** a benefit whose source words aren't in the spoken text is dropped; if the
  caption body leans on a dropped benefit, the caption is rejected (same idea as
  `tagline.is_spoken`). The match is **loose** (owner's choice): after lowercasing and
  dropping punctuation, most of the benefit's content words must appear in the spoken text,
  with simple Indonesian suffixes like -nya, -kan, -an ignored, so "wangi awet" matches
  "wanginya awet banget". Owner prefers more AI captions over more template fallbacks and
  accepts an occasional slightly loose claim (the uploader can edit before copying). Numbers,
  durations, and prices must still match exactly ("tahan 12 jam" needs "12" said).
- Log every AI caption (product, facts, benefits, angle, model, captions, prompt version) to
  `MEDIA_ROOT/logs/social_ai.jsonl`.

### 4. Platform rules

| | TikTok | Shopee |
|---|---|---|
| Body length (before CTA and hashtags) | at most 150 characters | at most 200 characters |
| Line 1 | hook + one search keyword | descriptive keyword first (searchable) |
| Line 2 | one reason to buy / when to use it | different content from TikTok |
| CTA (exact, own line, right before hashtags) | `Cek keranjang kiri bawah ya!` | `Cek keranjang kiri bawah ya!` |
| Hashtags | 4-5, lowercase: category + long-tail + style/occasion + `#racuntiktok` or `#tiktokshop` | 3-5, lowercase, incl. `#racunshopee` |

All platforms: no links at all; no `#fyp`/`#viral`; no small shop names. Meta, later: like
TikTok, CTA pointing to the link in bio.

### 5. Guards after the AI answers

1. Reject a caption with a link (regex for `http`, `www.`, `shope.ee`, `shopee.co.id`,
   `vt.tiktok`, `tiktok.com`, bare `something.com/...`) or the other platform's name.
2. Strip any other call to action ("klik produk di video ini", "cek link", …), then put the
   exact CTA on its own line just before the hashtags.
3. Hashtags lowercased, deduplicated, banned ones removed, count clamped.
4. Too long: ask the AI once to shorten it; still too long → template for that platform.
5. AI failed, timed out, or wrong format → template.

Each platform's caption records its own `source` (`ai` or `template`), so one video can have
an AI TikTok caption and a template Shopee caption.

### 6. Template mode

- Four sentence patterns per platform, written in the engine (Indonesian), picked by the
  variety key (different take = different pattern). Example TikTok patterns (owner saw these
  as drafts, wording may be tuned):
  1. "{benefit 1}, {category} yang lagi aku pakai"
  2. "Cari {category} {target} yang {benefit 1}? Ini salah satunya"
  3. "{product}: {benefit 1} dan {benefit 2}"
  4. "{category} {size} yang {benefit 1}, cocok buat dipakai harian"
- Without AI there is no fact extraction, so: category/size from the product name and cover
  title by simple rules; benefits from a fixed list of common Indonesian benefit phrases found
  in the spoken text (awet, tahan lama, wangi, lembut, nggak lengket, ringan, …). Patterns
  that need a missing field are skipped; a final generic pattern needs only the product name.
- Hashtags from category/target + the platform tag. Same guards as section 5.

### 7. `social.json`

```json
{
  "prompt_version": 1,
  "created": "2026-12-07T10:00:00",
  "mode": "ai",
  "model": "sonnet",
  "variety": 3,
  "angle": "situasi pakai",
  "facts": {"category": "parfum", "variant": "...", "size": "35ml", "target": "wanita",
            "search_keyword": "parfum wanita tahan lama"},
  "benefits": [{"text": "wangi awet", "said": "wanginya awet banget"}],
  "platforms": {
    "tiktok": {"body": "...", "hashtags": ["#parfumlokal", "..."], "text": "<body>\nCek keranjang kiri bawah ya!\n<hashtags>", "source": "ai"},
    "shopee": {"body": "...", "hashtags": ["..."], "text": "...", "source": "template"}
  },
  "error": null
}
```

`text` is exactly what "Salin" copies.

### 8. Keeping captions fresh

- The engine has a `SOCIAL_PROMPT_VERSION` constant. The backend reads it the same way it reads
  `STEPS` (from the engine source).
- A backend sweep (every minute, my call) finds `done` videos **finished in the last 30 days**
  that still have at least one platform (of `social.platforms`) without an upload report, whose
  `social.json` is missing or has an older prompt version, and runs the `social` step for them:
  at most 6 per sweep, one at a time, never while that job is running. This also fills in
  captions for videos edited before this feature (my calls: the 30-day window and the rules
  below keep the Claude calls bounded).
- **Per platform:** a platform that already has an upload report keeps its caption; only the
  unreported platforms get new captions. A video reported on every platform is left alone.
- **No endless retries:** every run writes `social.json` with the current prompt version,
  including the template-fallback and `error` cases, so the sweep picks a video once per
  version. `social.json` keeps an `attempts` count; "Buat ulang" is the way to try the AI again.
- Running the step this way must not change the job's status, ready mark, or timestamps.
- **Re-edits:** `run --job <id> --from <step>` forces every later step, so `social` re-runs
  after a re-cut or re-render and the caption follows the new cut (no special handling). The
  first run inside a normal edit delays `done` by the AI call (about 10-30 s); the owner
  accepted that when picking approach A.

### 9. Backend

- `GET /api/upload` includes each video's captions (the `platforms` block, `mode`, `model`,
  and whether a caption run is queued or running), so the Upload page needs no extra request.
- `POST /api/jobs/{jid}/social` — "Buat ulang": queues the `social` step for this video in AI
  mode (even if the template's mode is `template`), returns at once. Owner and uploader.
- `POST /api/jobs/{jid}/social/copied` with `{platform, text}` — appends one line to
  `MEDIA_ROOT/logs/social_copies.jsonl`: time, user, job, video ID, product, platform,
  source (ai/template), model, prompt version, the copied text, and `edited` (copied text
  differs from the stored one). Owner and uploader.
- Role rules in `access.py` follow the Upload page's.

### 10. Upload page

Phones get **cards** (the page is a wide table today, which scrolls sideways on a phone); the
desktop table stays and each row gets a "Lihat caption" button that opens the same caption
section in a row underneath (my call).

Card, closed by default (the owner's choice):

- Thumbnail, title + video ID, product, account, report state chips (as today).
- Buttons: **Simpan video** and **Lihat caption** (chevron down, not a copy icon); under them
  the existing Lapor Shopee / Lapor TikTok buttons.

Card with caption open:

- **Tutup caption** replaces Lihat caption.
- Tabs: TikTok, Shopee, and a disabled "Meta · segera".
- Editable text box with the platform's `text`; a source chip: "AI · sonnet", "Template", or
  "Caption sedang dibuat…" (while queued/running; the box shows the last caption if any);
  a length counter for the body, e.g. "118 / 150".
- **Salin caption TikTok** (names the open tab's platform). After a tap: the button reads
  "Tersalin" for 2 s and a line under it says "Caption TikTok tersalin, tinggal tempel di
  TikTok." Copies what's in the box (edited or not) and logs it.
- **Buat ulang**: starts a new AI caption; the chip shows "Caption sedang dibuat…" until it's
  done (the page already refreshes the Upload list).
- Edits in the box are kept while the card is open, lost on reload (non-goal: saving edits).

English strings in the `en` block, Indonesian in `id`, as every label.

### 11. "Simpan video" (replaces `DownloadButton` everywhere it's used: Upload, `VideoPanel`, `JobDetail`)

Same server call as today first (`POST /api/jobs/{id}/download` prepares the file with the
cover and records the download, returns `{name, url}`), then:

- **iPhone/iPad** (iOS, Safari or the installed PWA) and
  `navigator.canShare({files: [new File([''], 'a.mp4', {type: 'video/mp4'})]})` is true:
  1. Fetch the file, reading the stream to show "Mengunduh 45%".
  2. Make a `File` (the download name, `video/mp4`) and call `navigator.share({files})`.
  3. `NotAllowedError` (iOS dropped the tap because the fetch took long): keep the File
     (a `WeakMap` keyed by the button's video) and show **"Ketuk untuk simpan ke Foto"**; the
     next tap shares the kept File at once.
  4. `AbortError` (user closed the share sheet): keep the File, button reads **"Simpan
     lagi"**.
  5. Done: button reads **"Simpan lagi"**; tapping it shares the kept File again.
  6. File over about 100 MB (GUESS; our edits are 60-90 MB): use the plain download instead.
- **Everything else** (Android, PC, iOS without file sharing): plain download from `url`, which
  must send `Content-Disposition: attachment` and support Range requests (check the current
  `download-file` route; add what's missing). Not the share sheet on Android or Windows, even
  where it exists (the friend's flow; Android saves downloads to the gallery fine).
- The "needs an account" rule and the Upload refresh after a download stay as today.

## Constraints

- Engine: Python 3.12, ruff, type hints, pure functions; every step writes JSON and is
  re-runnable. Tests with `uv run pytest -q`; the Claude call is faked in tests (`run=`
  parameter of `claude_cli.chat_json`).
- Backend: FastAPI `backend/app/main.py`, role rules `backend/app/access.py`.
- Web: React + Vite + TanStack Query + Radix/shadcn + Tailwind; i18n in English and Indonesian;
  44 px tap targets on phones; pure logic in `src/lib/` with Vitest tests.
- Never read media; logs and JSON only.
- Required tests: link rejection; other-platform name rejection; length limit (shorten once,
  then template); exact CTA right before hashtags and other CTAs removed; banned hashtags
  removed; different captions/patterns for different variety keys; template fallback when the
  AI fails or answers badly; unspoken benefit dropped/caption rejected; regeneration when the
  prompt version goes up (and not for posted videos); the step never fails the job; copy log
  line; the save-video flow with a mocked `navigator.share` (success, `NotAllowedError` →
  retry tap, `AbortError` → "Simpan lagi", no share support → plain download).

## Left to the builder

- Prompt wording, the JSON schema details, the exact link regex and benefit phrase list.
- How the backend queues a single `social` run (reuse the worker's step runner or a small
  separate queue), as long as it doesn't change the job's status and runs one at a time.
- Card vs. table component split, and how the desktop row expands.
- iOS detection details.
