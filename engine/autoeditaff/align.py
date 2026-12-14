"""Exact word edges: CTC forced alignment of whisper's words to the audio.

Whisper is good at *which* words were said, but its word times drift by up to ~0.3 s
(IMG_6167: "sekali" 104.28-104.64 by whisper, 104.25-104.95 in the audio), and every cut
edge depends on them. A wav2vec2 CTC model (MMS forced aligner, a-z alphabet, fits
Indonesian) finds where each word's letters are in the audio, 20 ms per frame.

Each whisper segment is aligned on its own window, so a word whisper missed or invented
only disturbs its own segment. Words that cannot be aligned (no letters, e.g. "%") keep
whisper's times. Whisper's times stay in the word as `ws` / `we`.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import numpy as np

from . import gpu

MODEL_ID = "MahmoudAshraf/mms-300m-1130-forced-aligner"
SR = 16000
PAD = 0.35  # seconds of audio around a segment
FRAME = 0.02  # s per step: wav2vec2, 320 samples at 16 kHz
NO_FIT = -1e30

_ONES = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan"]


def spell_number(n: int) -> str:
    """Indonesian number words, 0-999999 ("3" -> "tiga", "12" -> "dua belas")."""
    if n == 0:
        return "nol"
    if n < 10:
        return _ONES[n]
    if n == 10:
        return "sepuluh"
    if n == 11:
        return "sebelas"
    if n < 20:
        return _ONES[n - 10] + " belas"
    if n < 100:
        return (_ONES[n // 10] + " puluh " + spell_number(n % 10) if n % 10
                else _ONES[n // 10] + " puluh")
    if n < 1000:
        head = "seratus" if n // 100 == 1 else _ONES[n // 100] + " ratus"
        return head + (" " + spell_number(n % 100) if n % 100 else "")
    if n < 1_000_000:
        head = "seribu" if n // 1000 == 1 else spell_number(n // 1000) + " ribu"
        return head + (" " + spell_number(n % 1000) if n % 1000 else "")
    return str(n)


def letters(word: str, vocab: dict[str, int]) -> str:
    """The word as the aligner's letters: numbers spelled out, other symbols dropped."""
    w = re.sub(r"\d+", lambda m: " " + spell_number(int(m.group())) + " ", word.lower())
    return "".join(ch for ch in w if ch in vocab and ch != "'")


def viterbi(logp: np.ndarray, tokens: list[int], blank: int = 0) -> list[tuple[int, int]]:
    """CTC forced alignment. logp: (T, V) log probs. Returns per token (first, last) frame,
    or [] when the audio is too short for the tokens."""
    t_len, n = logp.shape[0], len(tokens)
    s = 2 * n + 1
    if n == 0 or t_len < n:
        return []
    lab = np.full(s, blank)
    lab[1::2] = tokens
    neg = -1e30
    dp = np.full(s, neg)
    dp[0] = logp[0, blank]
    dp[1] = logp[0, lab[1]]
    back = np.zeros((t_len, s), dtype=np.int8)  # 0 stay, 1 from s-1, 2 from s-2
    skip = np.zeros(s, dtype=bool)
    skip[3::2] = lab[3::2] != lab[1:-2:2]  # a letter may skip the blank unless it repeats
    for t in range(1, t_len):
        stay = dp
        one = np.concatenate(([neg], dp[:-1]))
        two = np.where(skip, np.concatenate(([neg, neg], dp[:-2])), neg)
        best = np.maximum(stay, np.maximum(one, two))
        back[t] = np.where(best == stay, 0, np.where(best == one, 1, 2))
        dp = best + logp[t, lab]
    st = s - 1 if dp[s - 1] >= dp[s - 2] else s - 2
    path = np.empty(t_len, dtype=np.int64)
    for t in range(t_len - 1, -1, -1):
        path[t] = st
        st -= int(back[t, st])
    spans: list[tuple[int, int]] = [(-1, -1)] * n
    for t, st in enumerate(path):
        if st % 2 == 1:
            k = st // 2
            f, _ = spans[k]
            spans[k] = (t if f < 0 else f, t)
    return spans


def ctc_score(logp: np.ndarray, tokens: list[int], blank: int = 0) -> float:
    """Log probability that the audio says exactly `tokens` (CTC, all alignments summed):
    two readings of the same stretch compare by their scores."""
    s = 2 * len(tokens) + 1
    if not len(logp):
        return 0.0 if not tokens else NO_FIT
    lab = np.full(s, blank)
    lab[1::2] = tokens
    dp = np.full(s, NO_FIT)
    dp[0] = logp[0, blank]
    if tokens:
        dp[1] = logp[0, lab[1]]
    skip = np.zeros(s, dtype=bool)
    skip[3::2] = lab[3::2] != lab[1:-2:2]
    for t in range(1, len(logp)):
        one = np.concatenate(([NO_FIT], dp[:-1]))
        two = np.where(skip, np.concatenate(([NO_FIT, NO_FIT], dp[:-2]))[:s], NO_FIT)
        dp = np.logaddexp(np.logaddexp(dp, one), two) + logp[t, lab]
    return float(np.logaddexp(dp[-1], dp[-2]) if tokens else dp[-1])


class Aligner:
    def __init__(self, device: str | None = None) -> None:
        import torch
        from transformers import AutoModelForCTC, AutoTokenizer

        self.torch = torch
        self.dev = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.tok = AutoTokenizer.from_pretrained(MODEL_ID)
        dtype = torch.float16 if self.dev == "cuda" else torch.float32
        self.model = AutoModelForCTC.from_pretrained(MODEL_ID, dtype=dtype).to(self.dev)
        self.model.eval()
        self.dtype = dtype
        self.vocab = self.tok.get_vocab()
        self.blank = self.vocab.get("<blank>", 0)
        self.frame = FRAME

    def log_probs(self, audio: np.ndarray) -> np.ndarray:
        torch = self.torch
        x = torch.from_numpy(audio.astype(np.float32))
        x = (x - x.mean()) / (x.std() + 1e-7)
        with torch.inference_mode():
            out = self.model(x[None].to(self.dev, self.dtype)).logits[0]
            return torch.log_softmax(out.float(), dim=-1).cpu().numpy()

    def align_words(self, audio: np.ndarray, t0: float,
                    words: list[dict[str, Any]]) -> list[tuple[float, float] | None]:
        """(start, end) in file time per word, None when the word has no letters."""
        tokens: list[int] = []
        owner: list[int] = []
        for k, w in enumerate(words):
            for ch in letters(w["w"], self.vocab):
                tokens.append(self.vocab[ch])
                owner.append(k)
        logp = self.log_probs(audio)
        spans = viterbi(logp, tokens, self.blank)
        out: list[tuple[float, float] | None] = [None] * len(words)
        if not spans:
            return out
        for (f, last), k in zip(spans, owner, strict=True):
            s, e = t0 + f * self.frame, t0 + (last + 1) * self.frame
            cur = out[k]
            out[k] = (s, e) if cur is None else (min(cur[0], s), max(cur[1], e))
        return out

    def close(self) -> None:
        del self.model
        if self.dev == "cuda":
            self.torch.cuda.empty_cache()


class Sound:
    """What the aligner hears in one file, computed once: aligning a transcript and asking
    how well words fit a stretch then need no model."""

    def __init__(self, logp: np.ndarray, vocab: dict[str, int], blank: int = 0) -> None:
        self.logp, self.vocab, self.blank = logp, vocab, blank

    def _tokens(self, words: list[dict[str, Any]]) -> tuple[list[int], list[int]]:
        tokens, owner = [], []
        for k, w in enumerate(words):
            for ch in letters(w["w"], self.vocab):
                tokens.append(self.vocab[ch])
                owner.append(k)
        return tokens, owner

    def fit(self, words: list[dict[str, Any]], a: float, b: float) -> float:
        """How well a-b s fits being exactly these words (log, higher is better)."""
        part = self.logp[max(0, round(a / FRAME)):max(0, round(b / FRAME))]
        return ctc_score(part, self._tokens(words)[0], self.blank)

    def align(self, transcript: dict[str, Any]) -> dict[str, Any]:
        """The transcript with aligned word times (whisper's kept as ws/we), `aligned: True`.
        One monotonic alignment over the whole file: words keep their order and can never
        share audio (whisper's duplicated "lain lain" squeezes into its real place).
        Re-aligning starts from whisper's times again."""
        flat = [(si, wi, w) for si, seg in enumerate(transcript["segments"])
                for wi, w in enumerate(seg.get("words", []))]
        tokens, owner = self._tokens([w for _, _, w in flat])
        spans = viterbi(self.logp, tokens, self.blank)
        got: list[tuple[float, float] | None] = [None] * len(flat)
        for (f, last), k in zip(spans, owner, strict=False):
            s, e = f * FRAME, (last + 1) * FRAME
            cur = got[k]
            got[k] = (s, e) if cur is None else (min(cur[0], s), max(cur[1], e))
        segs = [{**seg, "words": list(seg.get("words", []))} for seg in transcript["segments"]]
        n_ok = 0
        for (si, wi, w), g in zip(flat, got, strict=True):
            ws, we = w.get("ws", w["s"]), w.get("we", w["e"])
            if g is None:
                segs[si]["words"][wi] = {**w, "s": ws, "e": we, "ws": ws, "we": we}
                continue
            n_ok += 1
            segs[si]["words"][wi] = {**w, "s": round(g[0], 3), "e": round(g[1], 3),
                                     "ws": ws, "we": we}
        return {**transcript, "segments": segs, "aligned": True,
                "align": {"model": MODEL_ID, "words": len(flat), "aligned_words": n_ok}}


@gpu.turn()
def listen(wav: Path, aligner: Aligner | None = None, chunk: float = 30.0) -> Sound:
    """The aligner's view of the whole file, in chunks with 1 s of context on each side."""
    from .transcribe import _load_wav

    audio = _load_wav(wav)
    own = aligner is None
    al = aligner or Aligner()
    try:
        ctx = 1.0
        parts = []
        t = 0.0
        dur = len(audio) / SR
        while t < dur:
            a, b = max(0.0, t - ctx), min(dur, t + chunk + ctx)
            lp = al.log_probs(audio[int(a * SR):int(b * SR)])
            f0 = round((t - a) / al.frame)
            f1 = f0 + round((min(dur, t + chunk) - t) / al.frame)
            parts.append(lp[f0:f1])
            t += chunk
        return Sound(np.concatenate(parts), al.vocab, al.blank)
    finally:
        if own:
            al.close()


def align_transcript(transcript: dict[str, Any], wav: Path,
                     aligner: Aligner | None = None, chunk: float = 30.0) -> dict[str, Any]:
    """The transcript with aligned word times (Sound.align) for a file not listened to yet."""
    return listen(wav, aligner, chunk).align(transcript)
