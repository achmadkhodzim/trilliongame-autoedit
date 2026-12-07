"""GPU helpers. Import torch first so CTranslate2 finds torch's CUDA 12 DLLs on Windows.

`turn()`: several edits may run at once (dashboard setting), but only one at a time loads
its own AI models (Whisper, the aligner, Grounding DINO + SigLIP) onto the GPU, so two
edits never run it out of memory. The local LLM is shared through Ollama, which queues."""

from __future__ import annotations

import gc
import os
import sys
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import IO, Any


def prepare_cuda_dlls() -> None:
    try:
        import torch
    except ImportError:
        return
    lib = Path(torch.__file__).parent / "lib"
    if sys.platform == "win32" and lib.is_dir():
        os.add_dll_directory(str(lib))
        os.environ["PATH"] = str(lib) + os.pathsep + os.environ.get("PATH", "")


def device() -> str:
    import torch

    return "cuda" if torch.cuda.is_available() else "cpu"


def free() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except ImportError:
        pass


_held = threading.local()


def lock_path() -> Path:
    from .config import get_settings

    return get_settings().work_root / ".gpu.lock"


def _try_lock(fh: IO[bytes]) -> bool:
    try:
        if sys.platform == "win32":
            import msvcrt

            fh.seek(0)
            msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except OSError:
        return False


def _unlock(fh: IO[bytes]) -> None:
    if sys.platform == "win32":
        import msvcrt

        fh.seek(0)
        msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
    else:
        import fcntl

        fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


@contextmanager
def turn(path: Path | None = None, poll: float = 0.5) -> Iterator[None]:
    """Hold the GPU turn shared by all edits on this PC (a lock file in the work dir).
    Nested turns in one process don't wait on themselves. Leaving the outermost one frees
    the VRAM first; a killed edit's turn is released by the OS with its process."""
    depth: int = getattr(_held, "depth", 0)
    if depth == 0:
        p = path or lock_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        fh: Any = p.open("a+b")
        told = False
        while not _try_lock(fh):
            if not told:
                print("[gpu] waiting: another edit is using the GPU", file=sys.stderr,
                      flush=True)
                told = True
            time.sleep(poll)
        _held.fh = fh
    _held.depth = depth + 1
    try:
        yield
    finally:
        _held.depth -= 1
        if _held.depth == 0:
            fh = _held.fh
            _held.fh = None
            try:
                free()
            finally:
                _unlock(fh)
                fh.close()
