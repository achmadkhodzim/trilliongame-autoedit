---
name: transcribe-id
description: Transcribe Indonesian (Bahasa Indonesia) speech from a video or audio file with local faster-whisper, producing word-level timestamps as transcript.json in the job work dir. Use when a job needs a transcript, word timings, filler/silence detection input, or caption text. Never read the media itself; run the script and read the JSON summary.
---

# transcribe-id

Run from `engine/`:

```powershell
# as part of a new job (stops after transcribing)
uv run autoeditaff run <video> --product "<name>" --steps probe,transcribe
# re-run on an existing job
uv run autoeditaff step transcribe --job <job_id>
```

- Model and settings come from the template `transcribe:` block (`large-v3`, `language: id`, `float16`, `beam_size: 5`, VAD on). The product name goes in as `initial_prompt` so brand spelling sticks.
- Audio is first extracted to `audio16k.wav` (16 kHz mono) in the work dir; the wav is loaded with numpy, not PyAV.
- Model files live in `HF_HOME` (`C:\AIModels\hf`). `config.py` reads `HF_HOME` from the user registry if the shell predates `setx`, so nothing downloads into the profile or repo.
- ~20 s for a 75 s take on the RTX 5080.

Outputs in `$MEDIA_ROOT/work/<job_id>/`:
- `transcript.json`: `{language, duration, n_words, segments:[{start,end,text,words:[{w,s,e,p}]}]}`
- `transcript.srt`

Reading rules: the CLI prints a summary (`words`, `segments`, 160-char `preview`). For more, slice with Python (for example, the words between two timestamps); never print the whole transcript.
