# autoeditaff

Local auto-editor for Indonesian ONE-TAKE affiliate videos. Never reorder scenes. Heavy work runs locally (faster-whisper, Ollama, YOLO-World/Grounding DINO, SigLIP, FFmpeg NVENC) so Claude spends tokens on decisions, not on media.

## Golden rule: never read raw media

- Never open, cat, or Read video, audio, or image files, and never dump ffprobe/ffmpeg logs in full.
- Run a script that writes a compact JSON summary, then read the JSON (or a slice of it with `jq`/Python).
- Keep tool output small: use `-v error`, `-hide_banner`, `| Select-Object -Last 20`.
- To check a frame visually, export ONE downscaled JPEG (<=512px) and only when truly needed.

## Stack

- Platform: Windows 11, native (PowerShell). NVIDIA GPU.
- engine/: Python 3.12, uv, faster-whisper, Ollama HTTP API, ultralytics YOLO-World / Grounding DINO, SigLIP (transformers), FFmpeg (h264_nvenc), .ass captions.
- backend/: FastAPI, SQLite, Huey worker; Telegram bot (phase 3).
- web/: React + Vite PWA (phase 4).
- Models: OLLAMA_MODELS=C:\AIModels\ollama, HF_HOME=C:\AIModels\hf. Never download models into the repo.
- Media: everything under `MEDIA_ROOT` from `.env` (default `./media`; will move to a second SSD). Always resolve paths via MEDIA_ROOT, never hardcode.

## Layout

```
engine/autoeditaff/   pipeline package (CLI entry point)
backend/app/          FastAPI app, queue tasks, telegram
web/                  PWA dashboard
scripts/              helper scripts
media/                default MEDIA_ROOT (gitignored)
.claude/skills/       task skills (transcribe-id, auto-caption, analyze-video, ffmpeg-edit, affiliate-edit)
```

## Per-job work dir

`$MEDIA_ROOT/work/<job_id>/` holds `transcript.json`, `silences.json`, `hook.json`, `products.json`, `edl.json`, `captions.ass`, `cover.json`, `summary.json`. The EDL is the single source of truth for the render.

## Commands (fill in as phases land)

```powershell
# engine (phase 1 done). AI questions go to Claude on your plan (template `ai:`, log in once with `claude`); Ollama qwen3.5:9b is the fallback and reads transcripts for batch product matching (`ollama pull qwen3.5:9b`)
cd engine; uv sync; uv run autoeditaff --help
uv run autoeditaff batch ..\media\input --products <shopee link> <shopee link>
uv run autoeditaff run <video> --product "<shopee link or name>"; uv run autoeditaff run --job <id> --from edl
$env:PLAYWRIGHT_BROWSERS_PATH="C:\AIModels\playwright"; uv run playwright install chromium   # once, cover step renders HTML via Chromium
# voice clean-up (template "voice", render step): DeepFilterNet CLI at C:\AIModels\deepfilternet\deep-filter.exe (v0.5.6 GitHub release; $env:DEEP_FILTER overrides). Missing = original sound kept
# second ear (transcribe step): MMS-1b + Indonesian adapter (facebook/mms-1b-all, 3.7 GB in HF_HOME, CC-BY-NC 4.0) is asked only about suspect words; missing = level rule only; template relisten.ear: false turns it off
uv run pytest -q; uv run ruff check autoeditaff tests
uv run autoeditaff cut-check [--save-baseline]   # replay cut rules vs your hand fixes -> MEDIA_ROOT/cut_check.json
uv run autoeditaff step social --job <id>   # post captions -> social.json
# dashboard (API + PWA: http :8000 for this PC and the LAN, https :8443 for phones once mkcert is set up)
powershell -ExecutionPolicy Bypass -File scripts\dashboard.ps1 [-Rebuild] [-HttpsPort 0 = http only]
# phone https, why: iPhone browsers (Safari, Chrome, Orion and the installed PWA all run WebKit) only offer
#   Save to Photos, the Clipboard API and a real PWA on https. One-time setup:
#   PC, once:    winget install FiloSottile.mkcert   (no `mkcert -install` needed: the PC itself uses http://localhost)
#                dashboard.ps1 then issues a cert from the local CA (%LOCALAPPDATA%\mkcert) for every LAN IP and
#                <pc>.local into %LOCALAPPDATA%\autoeditaff\tls, and reissues it when the Wi-Fi IP changes.
#                Give the PC a fixed IP (router DHCP reservation) so the phones' address never changes.
#   each iPhone: open http://<pc-ip>:8000/ca.cer in SAFARI (only Safari installs profiles) -> Allow;
#                Settings > Profile Downloaded > Install; Settings > General > About > Certificate Trust
#                Settings > turn on "mkcert ..."; then delete the old home-screen app and add it again
#                from https://<pc-ip>:8443 (Chrome/Orion/PWA trust it from then on). Separate login per port.
#   Android:     download the same /ca.cer, Settings > Security > Encryption & credentials > Install a certificate > CA.
#   Never share %LOCALAPPDATA%\mkcert\rootCA-key.pem: anyone with it can impersonate any site to those phones.
# backend (http only; dashboard.ps1 runs `python -m app.serve` for http + https)
cd backend; uv sync; uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
cd backend; uv run python -m app.users create-owner <username>   # once: first owner login (password typed twice)
cd backend; uv run python -m app.stale_covers [--redo <job id> ...]   # jobs whose covers were picked for their old product
# web
cd web; npm install; npm run dev; npm test   # :5173, proxies /api to :8000; npm run build for dist
# Chrome helper for product name/photo, plus Shopee research numbers on search pages and saving chosen items to Products: chrome://extensions > Developer mode > Load unpacked > extension/ (see extension/README.md)
cd extension; node --test tests/   # helper tests (plain Node, no install)
```

The Chrome helper needs an extension key: owner/admin create it on the dashboard's "Your account" page and paste it into the helper's settings.

## Conventions

- Phases: 1 engine CLI, 2 backend+queue, 3 telegram, 4 PWA, 5 more styles. Don't build ahead of the current phase.
- Python: ruff + type hints; pure functions that take paths and return dataclasses / JSON-serializable dicts.
- Every pipeline step writes JSON to the job work dir and is re-runnable on its own.
- Takes live in `MEDIA_ROOT/input/<account folder>/`; each account has its own folder, created on the dashboard's Accounts page. The CLI `batch ..\media\input` reads only files straight in `input/`, not account folders (pass `..\media\input\<folder>` instead).
- Transcripts and captions are Indonesian; code and docs are English.
- Accounts per member: the owner ticks which accounts each member holds on the Members page, and members see only those accounts' videos, takes, counts and notifications. The sidebar account picker (top of the page on phones) is the active account that Jobs, Upload, Dashboard and Products follow.
