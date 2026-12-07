"""Indonesian speech to text with word timestamps (faster-whisper)."""

from __future__ import annotations

import wave
from pathlib import Path
from typing import Any

import numpy as np

from . import gpu


def _fmt_srt(t: float) -> str:
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


def to_srt(transcript: dict[str, Any]) -> str:
    lines = []
    for i, seg in enumerate(transcript["segments"], 1):
        lines += [str(i), f"{_fmt_srt(seg['start'])} --> {_fmt_srt(seg['end'])}",
                  seg["text"].strip(), ""]
    return "\n".join(lines)


def _load_wav(path: Path) -> np.ndarray:
    """16 kHz mono PCM16 wav -> float32 array (skips PyAV, whose API drifts)."""
    with wave.open(str(path), "rb") as w:
        if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError("expected 16 kHz mono 16-bit wav")
        data = w.readframes(w.getnframes())
    return np.frombuffer(data, np.int16).astype(np.float32) / 32768.0


def load_model(cfg: dict[str, Any]) -> Any:
    """faster-whisper model with the project settings (HF_HOME comes from config/.env)."""
    gpu.prepare_cuda_dlls()
    from faster_whisper import WhisperModel

    dev = gpu.device()
    return WhisperModel(cfg["model"], device=dev,
                        compute_type=cfg["compute_type"] if dev == "cuda" else "int8")


@gpu.turn()
def transcribe(audio: Path, cfg: dict[str, Any], product: str | None = None,
               model: Any = None) -> dict[str, Any]:
    """model: an already loaded model (load_model) to reuse; it is then not freed here."""
    own = model is None
    if own:
        model = load_model(cfg)
    dev = gpu.device()
    prompt = f"Review produk {product}." if product else None
    segments, info = model.transcribe(
        _load_wav(audio),
        language=cfg["language"],
        beam_size=cfg["beam_size"],
        word_timestamps=True,
        vad_filter=cfg["vad_filter"],
        initial_prompt=prompt,
        condition_on_previous_text=False,
    )
    segs = []
    for s in segments:
        words = [
            {"w": w.word.strip(), "s": round(w.start, 3), "e": round(w.end, 3),
             "p": round(w.probability, 3)}
            for w in (s.words or []) if w.word.strip()
        ]
        segs.append({"start": round(s.start, 3), "end": round(s.end, 3),
                     "text": s.text.strip(), "words": words})
    if own:
        del model
        gpu.free()
    n_words = sum(len(s["words"]) for s in segs)
    return {
        "language": info.language,
        "language_prob": round(info.language_probability, 3),
        "duration": round(info.duration, 3),
        "model": cfg["model"],
        "device": dev,
        "n_segments": len(segs),
        "n_words": n_words,
        "segments": segs,
    }
