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


class Listener:
    """Whisper on short stretches of one file (relisten), loaded on the first stretch."""

    def __init__(self, wav: Path, cfg: dict[str, Any]) -> None:
        self.wav, self.cfg = wav, cfg
        self.model: Any = None
        self.audio: np.ndarray | None = None

    def __call__(self, a: float, b: float) -> list[dict[str, Any]]:
        if self.model is None:
            self.model = load_model(self.cfg)
            self.audio = _load_wav(self.wav)
        assert self.audio is not None
        segments, _ = self.model.transcribe(
            self.audio[int(a * 16000):int(b * 16000)],
            language=self.cfg["language"],
            beam_size=self.cfg["beam_size"],
            word_timestamps=True,
            vad_filter=self.cfg.get("relisten", {}).get("vad", True),
            condition_on_previous_text=False,
        )
        return [{"w": w.word.strip(), "s": round(a + w.start, 3), "e": round(a + w.end, 3),
                 "p": round(w.probability, 3)}
                for s in segments for w in (s.words or []) if w.word.strip()]

    def close(self) -> None:
        if self.model is not None:
            self.model = None
            gpu.free()


def hear(wav: Path, cfg: dict[str, Any], product: str | None = None,
         silence_db: float | None = None) -> dict[str, Any]:
    """Transcribe, align the words, and hear stretched words again (cfg `relisten`): what
    turned up there goes into the transcript (`relistened` says what) and it is aligned
    again. With `silence_db`, words still stretched move to their longest sound (`refit`)."""
    from . import align, media, relisten

    t = transcribe(wav, cfg, product)
    if not cfg.get("align", True):
        return t
    t = align.align_transcript(t, wav)
    rc = cfg.get("relisten")
    if not rc:
        return t
    lis = Listener(wav, cfg)
    try:
        with gpu.turn():
            t, report = relisten.relisten(t, lis, rc)
    finally:
        lis.close()
    if report:
        print(f"[transcribe] heard again: {'; '.join(r['heard'] for r in report)}"[:300])
        t = align.align_transcript(t, wav)
    t = {**t, "relistened": report}
    if silence_db is not None:
        t, moved = relisten.fit_to_sound(t, media.audio_levels(wav), 0.05, silence_db,
                                         rc["min_word"])
        t = {**t, "refit": moved}
    return t
