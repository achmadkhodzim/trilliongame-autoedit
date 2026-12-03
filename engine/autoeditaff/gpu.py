"""GPU helpers. Import torch first so CTranslate2 finds torch's CUDA 12 DLLs on Windows."""

from __future__ import annotations

import gc
import os
import sys
from pathlib import Path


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
