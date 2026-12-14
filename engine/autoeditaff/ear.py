"""Second ear: MMS-1b with its Indonesian adapter (CTC, letters only), asked only about the
few words Whisper may have made up. A CTC model writes letters where it hears them and
nothing over silence or noise, so "no letter at all" is the one answer we trust; its own
spelling is rough and never goes into a transcript.

Licence: facebook/mms-1b-all is CC-BY-NC 4.0 (the owner chose it, 2026-12-15). Not on disk
(HF_HOME) means no second ear: the level rule alone decides, as before."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

import numpy as np

from . import gpu

MODEL = "facebook/mms-1b-all"
LANG = "ind"
FRAME = 0.02  # s per output step: wav2vec2, 320 samples at 16 kHz
CONTEXT = 1.0  # s of audio on each side of the asked stretch


def letter_times(ids: Sequence[int], blank: int, skip: set[int], start: float,
                 frame: float = FRAME) -> list[float]:
    """Times at which a new letter starts in greedy CTC output (`skip`: word gaps)."""
    out, prev = [], None
    for k, i in enumerate(ids):
        if i != blank and i not in skip and i != prev:
            out.append(round(start + k * frame, 3))
        prev = i
    return out


def available() -> bool:
    try:
        from huggingface_hub import try_to_load_from_cache

        return all(isinstance(try_to_load_from_cache(MODEL, f), str)
                   for f in ("model.safetensors", f"adapter.{LANG}.safetensors"))
    except Exception:
        return False


class Ear:
    """MMS on short stretches of one file, loaded on the first question. Answers how many
    letters it hears in a-b s, or None when it cannot hear (model missing or failing)."""

    def __init__(self, wav: Path | str, cfg: dict[str, Any] | None = None) -> None:
        self.wav = wav
        self.model: Any = None
        self.audio: np.ndarray | None = None
        self.broken = False

    def _load(self) -> None:
        import torch
        from transformers import AutoProcessor, Wav2Vec2ForCTC

        from .transcribe import _load_wav

        self.proc = AutoProcessor.from_pretrained(MODEL, target_lang=LANG, local_files_only=True)
        model = Wav2Vec2ForCTC.from_pretrained(MODEL, target_lang=LANG, local_files_only=True,
                                               ignore_mismatched_sizes=True)
        model.load_adapter(LANG)
        cuda = torch.cuda.is_available()
        self.device = "cuda" if cuda else "cpu"
        self.model = (model.to("cuda").half() if cuda else model).eval()
        self.audio = _load_wav(Path(self.wav))
        tok = self.proc.tokenizer
        self.blank = tok.pad_token_id
        self.skip = {i for t, i in tok.get_vocab().items() if t in ("|", " ")}

    def __call__(self, a: float, b: float) -> int | None:
        if self.broken:
            return None
        if self.model is None and not available():
            self.broken = True  # not downloaded: no second opinion, the level rule decides
            return None
        try:
            if self.model is None:
                self._load()
            import torch

            assert self.audio is not None
            lo = max(0.0, a - CONTEXT)
            hi = min(len(self.audio) / 16000, b + CONTEXT)
            x = self.proc(self.audio[int(lo * 16000):int(hi * 16000)], sampling_rate=16000,
                          return_tensors="pt").input_values.to(self.device)
            if self.device == "cuda":
                x = x.half()
            with torch.no_grad():
                ids = self.model(x).logits[0].argmax(-1).cpu().tolist()
        except Exception as e:  # never stop a transcript over the second opinion
            print(f"[transcribe] second ear off: {type(e).__name__}: {e}"[:200])
            self.broken = True
            return None
        return sum(a <= t < b for t in letter_times(ids, self.blank, self.skip, lo))

    def close(self) -> None:
        if self.model is not None:
            self.model = None
            gpu.free()
