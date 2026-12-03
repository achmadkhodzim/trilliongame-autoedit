# engine

Phase 1: Python CLI that edits an Indonesian one-take affiliate video into a 9:16 short with
captions, an optional hook, punch-in zooms, a CTA end card, optional ducked BGM, and 3
product thumbnails. Scenes are never reordered.

## Setup

```powershell
cd engine
uv sync                 # torch cu128 (RTX 50 / Blackwell), faster-whisper, transformers
ollama pull qwen3:8b    # hook scoring, product labels, name cleanup
```

First run downloads (into `HF_HOME`, i.e. `C:\AIModels\hf`): faster-whisper large-v3 (~3 GB),
Grounding DINO tiny (~0.7 GB), SigLIP 2 base (~1.5 GB).

## Use

```powershell
uv run autoeditaff product "<shopee link>"                      # add to catalog (name + photo)
uv run autoeditaff run ..\media\input\take.mov --product "<link or name>" [--ref photo.jpg] [--bgm music.mp3]
uv run autoeditaff batch ..\media\input --products <link1> <link2>  # sort takes by product, edit all
uv run autoeditaff run --job <job_id> --from edl                  # re-run after template changes
uv run autoeditaff show <job_id>
uv run pytest -q
```

Outputs: `$MEDIA_ROOT/output/<job_id>.mp4`, `<job_id>_thumb{1,2,3}.jpg`. Per-step JSON in
`$MEDIA_ROOT/work/<job_id>/`.

## Templates

`autoeditaff/templates/default.yaml` holds every setting. Pass `--template my.yaml` (YAML or
JSON) with only the keys you want to change. Values marked GUESS are first guesses.

## Modules

| module | does |
|---|---|
| `media.py` | ffprobe, audio extract, silencedetect, frame pipe, HDR tonemap |
| `transcribe.py` | faster-whisper large-v3, word timestamps, .srt |
| `trim.py` | silence + filler cuts -> ordered keep ranges |
| `vision.py` | Grounding DINO + SigLIP 2 product visibility per frame |
| `hook.py` | 2-4 s hook candidates, qwen3 scoring + visibility |
| `edl.py` | EDL: segments, crops, zooms, CTA; words on output timeline |
| `captions.py` | .ass word-highlight captions + CTA text |
| `render.py` | FFmpeg NVENC render, thumbnails |
| `shopee.py`, `catalog.py` | Shopee links -> product catalog; match takes to products |
| `pipeline.py`, `cli.py` | step runner and CLI |
