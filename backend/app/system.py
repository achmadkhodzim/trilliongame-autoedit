"""Live machine stats for the dashboard resource monitor (CPU, RAM, GPU, disk)."""

from __future__ import annotations

import shutil
import subprocess
from typing import Any

import psutil

from .config import media_root

GPU_FIELDS = ("name", "utilization.gpu", "utilization.encoder", "utilization.decoder",
              "memory.used", "memory.total", "temperature.gpu", "power.draw")


def _num(v: str) -> float | None:
    try:
        return float(v)
    except ValueError:  # "[N/A]"
        return None


def gpu_stats() -> list[dict[str, Any]]:
    try:
        r = subprocess.run(["nvidia-smi", f"--query-gpu={','.join(GPU_FIELDS)}",
                            "--format=csv,noheader,nounits"],
                           capture_output=True, text=True, timeout=3,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired):
        return []
    out = []
    for line in r.stdout.strip().splitlines():
        v = [x.strip() for x in line.split(",")]
        if len(v) != len(GPU_FIELDS):
            continue
        out.append({"name": v[0], "util": _num(v[1]), "encoder": _num(v[2]),
                    "decoder": _num(v[3]), "mem_used_mb": _num(v[4]),
                    "mem_total_mb": _num(v[5]), "temp_c": _num(v[6]), "power_w": _num(v[7])})
    return out


def snapshot() -> dict[str, Any]:
    vm = psutil.virtual_memory()
    du = shutil.disk_usage(media_root())
    return {
        "cpu": psutil.cpu_percent(interval=None),
        "cpu_count": psutil.cpu_count(),
        "ram_used_gb": round((vm.total - vm.available) / 1e9, 1),
        "ram_total_gb": round(vm.total / 1e9, 1),
        "disk_free_gb": round(du.free / 1e9, 1),
        "disk_total_gb": round(du.total / 1e9, 1),
        "gpus": gpu_stats(),
    }
