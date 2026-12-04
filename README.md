# autoeditaff

Local auto-editor for Indonesian one-take affiliate videos. Takes a single raw take and produces a ready-to-post 9:16 video plus thumbnails, with all heavy work (transcription, LLM, vision, encoding) running on the local machine.

No scene reordering: the take stays in order. The editor only trims, adds an optional hook, and decorates.

## Pipeline

1. **Transcribe** with faster-whisper (Indonesian, word timestamps).
2. **Trim silences** and dead air.
3. **Hook (optional)**: copy a 2 to 4 second segment to the start. Chosen by a combined score of transcript strength (local LLM via Ollama) and product visibility (YOLO-World / Grounding DINO + SigLIP match against the product name or a reference photo).
4. **Zoom punch-ins** on emphasis.
5. **Styled captions** (.ass).
6. **BGM** with ducking under speech.
7. **CTA end card**.
8. **Export** 9:16 with NVENC.
9. **Thumbnails**: 3 candidates, each must show the product.

## Layout

```
engine/    Python package + CLI (phase 1): the editing pipeline
backend/   FastAPI + SQLite + Huey worker (phase 2), Telegram bot (phase 3)
web/       React (Vite) PWA dashboard (phase 4)
scripts/   Helper scripts (setup, model checks, smoke tests)
media/     Default MEDIA_ROOT (gitignored contents)
.claude/   Claude Code settings and skills
```

## Roadmap

| Phase | Scope |
|---|---|
| 1 | Engine CLI |
| 2 | Backend API + job queue |
| 3 | Telegram bot input (local Bot API server later) |
| 4 | PWA dashboard: templates, caption style/position, thumbnail, brand/CTA, audio, export, settings |
| 5 | More caption and edit styles |

## Requirements (Windows, native)

Git, Node LTS, Python 3.12, uv, FFmpeg built with NVENC, Ollama, an NVIDIA GPU.

Models live outside the repo: `OLLAMA_MODELS=C:\AIModels\ollama`, `HF_HOME=C:\AIModels\hf`. Cover rendering uses Playwright Chromium from `PLAYWRIGHT_BROWSERS_PATH` (default `C:\AIModels\playwright`; install with `uv run playwright install chromium`).

## Setup

```powershell
Copy-Item .env.example .env
# edit MEDIA_ROOT etc.
```

Per-package setup instructions will be added as each phase lands.

