# Product matching study (2026-12-13)

Which way of telling which catalog product a take shows is the most accurate, fastest and cheapest.
Scripts: `scripts/match_study/`. Data and per-take answers: `MEDIA_ROOT/study/match/` (not in git).

## Test set

169 batch takes (several candidate products each) whose product the owner kept or set by hand:
57 products, candidate lists of 6 to 49. In 7 takes the right product was not on the batch's list;
there "none" counts as right. Ground truth = the product on the job now, so a wrong product the
owner never noticed would count against every method alike.

Frames: 0.5 fps, 640 px wide (8,825 frames). Timings on the RTX 5080, one take at a time unless noted.

## Results

"Sure but wrong" = the method said it was sure (high confidence / clear margin) and was wrong:
the mistakes nobody would catch.

### Single methods

| Method | Right | Sure but wrong | Time per take |
|---|---|---|---|
| **Matcher as it ran in the app** (GDINO tiny + SigLIP2 base, Shopee photo, 0.58 cut-off) | 53% | 40 | ~5 s |
| Same models, always take the best (no cut-off) | 75% | 16 | 4.9 s |
| … with web image-search photos instead | 57% | 18 | 4.9 s |
| … with crops from the other confirmed takes | 68% | 3 | 4.9 s |
| GDINO tiny + **SigLIP2 so400m-512**, Shopee photo | 87% | 11 | 5.8 s |
| **GDINO base** + SigLIP2 base, own crops | 83% | 5 | 5.8 s |
| GDINO base + SigLIP2 so400m, own crops + Shopee photo | **88%** | 7 | 6.4 s |
| **Claude (sonnet), transcript only** | **95%** | **0** | 4.5 s (no GPU; 1.1 s with 4 at once) |
| Qwen3.5 9B (local), transcript only | 91% | 14 | 1.2 s |
| Qwen3.5 35B (local, MoE), transcript only | 91% | 10 | 1.6 s |
| qwen3:8b (local, current fallback), transcript only | 87% | 19 | 2.7 s |
| Claude, 4 frames only | 89% | 2 | 5.2 s |
| Claude, 4 frames + transcript | 96% | 3 | 5.0 s |
| Qwen3-VL 8B, frames + transcript | 89% | 12 | 5.7 s |
| Qwen3.5 35B, frames + transcript | 85% | 16 | 2.3 s |
| Qwen3.5 9B, frames + transcript | 74% | 12 | 1.2 s |
| Qwen3.5 9B, frames only | 56% | 26 | 1.0 s |

### Combined pipelines

| Pipeline | Right | Wrong | Asks the owner | Claude calls |
|---|---|---|---|---|
| A: Claude transcript; not sure → Claude frames + transcript | 97.0% | 5 | 0 | 169 + 33 |
| **E: Qwen3.5 9B transcript and local vision agree → take it; else Claude transcript** | **96.4%** | 3 | 0 | **30 (18%)** |
| D: Claude transcript; not sure → take it only if local vision agrees, else ask | 95.3% | 5 | 13 | 169 |
| B: Claude transcript; not sure → local vision | 94.7% | 9 | 0 | 169 |
| C: local only: Qwen3.5 9B transcript and local vision agree, else ask | 85.8% (1 wrong) | 1 | 30 | 0 |

Local vision in the pipelines = GDINO base + SigLIP2 so400m, own crops + Shopee photo.

What E still misses: 4 "HEURA Bundling 3 Parfum" takes (the speaker names three perfumes, so no
single perfume fits; a prompt rule "several products named and a bundle on the list → the bundle"
covers them) and 2 takes between two L'Oréal listings that are the same product.

## Findings

1. **The transcript is the strongest signal.** Speakers name the product ("pensil alis dari omg yang
   persaiz matic", "kaft antiperspiran"); an LLM reads through Whisper's misspellings. Claude was
   never wrong when it said it was sure.
2. **The app's matcher was broken mostly by its 0.58 cut-off and its reference photo**, not by the
   detector: the same models without the cut-off get 75%, and a stronger image model (SigLIP2
   so400m-512, reads packaging text better) gets 87%.
3. **Web image-search photos make it worse** (banners, other variants, old packaging).
4. **Crops from the owner's own confirmed takes are the most trustworthy reference** (fewest sure
   mistakes), but only exist for products that already have a confirmed take.
5. **Bigger local VLMs did not help.** Qwen3.5 9B invents packaging text ("MAKE OVER clearly visible"
   on a Wardah compact); 35B is better at transcripts than at frames. Local VLMs were all overconfident
   (they call nearly every answer "high").
6. **Detector size matters less than the image model and references.** GDINO base vs tiny: +1 s per take,
   better with own crops.

Not tested: SAM 3 and DINOv3 (gated licence, skipped by the owner), YOLOE (its text encoder is a
further 600 MB download, and the ultralytics package swaps in a CPU-only PyTorch), OWLv2.

## Recommendation

Pipeline E with the bundle rule, matching after the transcript instead of before it:

1. Transcribe first (the edit needs it anyway), then match.
2. Qwen3.5 9B picks from the batch's list using the transcript (1.2 s, local).
3. Local vision picks too: GDINO base + SigLIP2 so400m-512 against own confirmed crops + the Shopee photo (6.4 s).
4. Both agree → that product (1 wrong in 139 such takes in this study).
5. They disagree → Claude reads the transcript (~1 in 5 takes); Claude not sure → the job is flagged
   "check the product" instead of guessing.
6. When the owner keeps or sets a product, the take's clearest crops are saved as that product's
   references, so vision gets better with use.

Cheaper alternative if Claude's plan quota is not a concern: Claude transcript for every take (95%,
never sure-but-wrong, no GPU), local vision only to break ties.

Also: changing a job's product must redo the product detection (`detect`) and the covers, or the
covers keep looking for the old product (why the Kahf covers show faces).
