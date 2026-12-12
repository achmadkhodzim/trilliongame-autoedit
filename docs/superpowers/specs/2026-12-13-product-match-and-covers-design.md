# Product matching (local first, Claude when unsure) and covers that show the product

Evidence: `docs/match-study-2026-12-13.md` (169 confirmed takes).

## Why

The batch matcher picks the wrong product or none for about half the takes (53% right), so the
owner fixes products by hand. Covers then show faces: changing a product does not redo the
product search in the frames, so covers are picked for the old product (4 of 5 Kahf takes were
first matched as MUZY cookie jars).

## Goals

- Pick the right product from the batch's list for nearly every take, mostly with local models.
- Never guess silently: when the methods disagree and Claude is not sure, the job stops at
  "check the product" with the best guesses offered.
- Covers show the job's current product.

Non-goals: new UI pages; changing how batches are created; YOLOE / SAM 3 / DINOv3.

## Approaches considered

- A. Claude on every take (transcript, then frames when unsure): 97%, Claude on every take.
- **E (picked by the owner): local transcript + local vision; Claude only when they disagree or a
  local step fails.** 96.4% in the study, Claude on about 1 take in 5.
- C. Local only, ask the owner on disagreement: 86% automatic, 18% asked.

## Matching (E)

Order per take without a product: probe + transcribe (already the edit's first steps), then:

1. **Local transcript pick**: Qwen3.5 9B (Ollama, `think: false`) gets the candidate list (id,
   name, Shopee title) and the transcript, answers an id or "none" with high/medium/low.
   Prompt rules: Whisper mishears brand names; several products named and a bundle on the
   list → the bundle.
2. **Local vision pick**: Grounding DINO base (prompt = the candidates' detect prompts) on frames
   at 0.5 fps, best box per frame, SigLIP 2 so400m-512 embeddings, score per candidate = 75th
   percentile of each crop's best similarity to its references. References = the product's own
   confirmed crops (below) + its Shopee photo.
3. Both name the same product → that product.
4. Otherwise, or if a local step errors (Ollama down, model missing, no frames) → **Claude**
   (`ai:` config, sonnet) reads the transcript with the same prompt. High → that product.
5. Claude not high, or unavailable → status `needs_product` with the three guesses (local text,
   vision, Claude) shown as quick picks; nothing is guessed.

`match_info` records each method's pick, confidence, vision scores and which rule decided.
The old cut-off (`match_min`) path goes. Models stay unloaded between batches (VRAM is shared
with Whisper and the edits).

**Own references**: when the owner confirms a take's product (sets or changes it, marks the
edit ready, downloads or posts it), up to 5 of that take's clearest product crops (≤ 384 px JPEG)
are saved under `MEDIA_ROOT/products/crops/<product id>/`. A changed product moves them.
At most 40 per product (oldest dropped).

## Covers

1. **Changing a job's product redoes the product search in the frames** (`detect`), then
   captions, render, thumbnails and cover as today. The cut, hook and redo-note fixes are kept.
2. **Product search in the frames uses SigLIP 2 so400m-512 with richer references** (study
   follow-up, cover AUC 0.885 -> 0.924 -> 0.974):
   - the product has own confirmed crops (at least 2 takes) -> those crops;
   - otherwise -> its Shopee photo + the main photo of every one of its links + up to 8 web
     image-search photos (DuckDuckGo, query = product name).
   Link and web photos are fetched once per product (and when a link is added), ≤ 768 px JPEG,
   under `MEDIA_ROOT/products/refs/<product id>/`; nothing else from the product pages is saved.
   Matching keeps own crops + Shopee photo only: web photos made matching worse (80.5% vs 87.6%).
3. **A cover whose frame does not clearly show the product is marked for review** (the existing
   `needs_review` flag on cover.json) instead of quietly using a face frame.
4. **Existing jobs**: the jobs whose product was changed after their product search are listed;
   their product search and covers are redone only when the owner says so (they are real jobs).

## Constraints

- Web photos: `ddgs` package (new dependency); a failed search just leaves the product without them.
- Models already downloaded: `qwen3.5:9b` (Ollama), `IDEA-Research/grounding-dino-base`,
  `google/siglip2-so400m-patch16-512` under `C:\AIModels`. Offline after that.
- Template keys (default.yaml) for the models, so they can be swapped.
- Every step writes JSON in the job dir and can be re-run on its own.

## Left to the builder

- Exact template key names, crop file naming, the quick-pick UI wording on the needs-product card.
- Whether matching keeps the batch grouping (one model load for many takes) — preferred for speed.
