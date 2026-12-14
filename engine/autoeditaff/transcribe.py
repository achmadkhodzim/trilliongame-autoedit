"""Indonesian speech to text with word timestamps (faster-whisper)."""

from __future__ import annotations

import wave
from pathlib import Path
from typing import Any

import numpy as np

from . import gpu
from .ear import Ear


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
        return [{"w": w.word.strip(), "s": round(float(a + w.start), 3),
                 "e": round(float(a + w.end), 3), "p": round(float(w.probability), 3)}
                for s in segments for w in (s.words or []) if w.word.strip()]

    def close(self) -> None:
        if self.model is not None:
            self.model = None
            gpu.free()


def hear(wav: Path, cfg: dict[str, Any], product: str | None = None,
         silence_db: float | None = None) -> dict[str, Any]:
    """Transcribe, align the words and set right what Whisper gets wrong in a take (cfg
    `relisten`; the transcript says what was changed): speech hidden in a stretched word
    (`relistened`), with `silence_db` also words stretched over a pause (`refit`), speech
    without any word (`filled`) and words made up over silence (`ghosts`), and words written
    twice but said once or a drawn-out word cut in two (`echoes`)."""
    from . import align, media, relisten

    t = transcribe(wav, cfg, product)
    if not cfg.get("align", True):
        return t
    sound = align.listen(wav)
    t = sound.align(t)
    rc = cfg.get("relisten")
    if not rc:
        return t
    levels = media.audio_levels(wav) if silence_db is not None else None
    db = silence_db or 0.0
    moved: list[dict[str, Any]] = []
    filled: list[dict[str, Any]] = []
    ghosts: list[dict[str, Any]] = []

    def placed(t: dict[str, Any], again: bool) -> dict[str, Any]:
        """Words at their exact times; aligned `again` only after words came or went."""
        nonlocal moved
        if again:
            t = sound.align(t)
        if levels is not None:
            t, moved = relisten.fit_to_sound(t, levels, 0.05, db, rc["min_word"])
        return t

    lis = Listener(wav, cfg)
    ear = Ear(wav, cfg) if rc.get("ear", True) else None
    try:
        with gpu.turn():
            t, heard = relisten.relisten(t, lis, rc, levels, 0.05, db, sound.fit)
            t = placed(t, bool(heard))
            t, echoes = relisten.drop_echoes(
                t, sound, lis, said_twice=[(r["s"], r["e"]) for r in heard if r.get("both")])
            if echoes:
                t = placed(t, True)
            # words made up over silence or noise ("Hai", a closing "Terima kasih.") go; over
            # noise the second ear (MMS) must hear no letter in them
            if levels is not None:
                t, ghosts = relisten.drop_ghosts(t, levels, 0.05, db, ear=ear)
            # last: a word dropped above that was said after all comes back here
            if levels is not None:
                t, filled = relisten.fill_holes(t, lis, levels, 0.05, db)
            if filled or ghosts:
                t = placed(t, True)
            # a word found in a hole can double its neighbour once placed ("adalah itu" in a
            # hole, then "itu | Itu adalah", IMG_6527): the same check, on those words only
            if filled:
                t, again = relisten.drop_echoes(
                    t, sound, lis, said_twice=[(r["s"], r["e"]) for r in heard if r.get("both")],
                    only=[(r["s"], r["e"]) for r in filled])
                if again:
                    t = placed(t, True)
                    echoes = echoes + again
    finally:
        lis.close()
        if ear is not None:
            ear.close()
    for what, found in (("heard again", [r["heard"] for r in heard + filled]),
                        ("said once", [r["text"] for r in echoes]),
                        ("never said", [r["text"] for r in ghosts])):
        if found:
            print(f"[transcribe] {what}: {'; '.join(found)}"[:300])
    t = {**t, "relistened": heard, "echoes": echoes}
    return {**t, "refit": moved, "filled": filled, "ghosts": ghosts} if levels is not None else t
