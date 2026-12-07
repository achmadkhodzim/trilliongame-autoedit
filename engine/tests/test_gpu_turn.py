import subprocess
import sys
import textwrap
import time
from pathlib import Path

from autoeditaff import gpu

HOLD = textwrap.dedent("""
    import sys, time
    from pathlib import Path
    from autoeditaff import gpu
    with gpu.turn(Path(sys.argv[1])):
        print("holding", flush=True)
        time.sleep(float(sys.argv[2]))
""")


def _holder(lock: Path, sec: float) -> subprocess.Popen[str]:
    p = subprocess.Popen([sys.executable, "-c", HOLD, str(lock), str(sec)],
                         stdout=subprocess.PIPE, text=True)
    assert p.stdout and p.stdout.readline().strip() == "holding"
    return p


def test_a_second_edit_waits_for_the_gpu_turn(tmp_path: Path):
    lock = tmp_path / ".gpu.lock"
    p = _holder(lock, 1.5)
    t0 = time.monotonic()
    with gpu.turn(lock, poll=0.05):
        waited = time.monotonic() - t0
    p.wait()
    assert waited > 0.8


def test_the_turn_is_free_when_the_holder_is_killed(tmp_path: Path):
    lock = tmp_path / ".gpu.lock"
    p = _holder(lock, 60)
    p.kill()  # a canceled edit (taskkill) must not leave the GPU locked
    p.wait()
    t0 = time.monotonic()
    with gpu.turn(lock, poll=0.05):
        pass
    assert time.monotonic() - t0 < 2


def test_nested_turns_in_one_edit_do_not_wait_on_themselves(tmp_path: Path):
    lock = tmp_path / ".gpu.lock"
    t0 = time.monotonic()
    with gpu.turn(lock, poll=0.05), gpu.turn(lock, poll=0.05):
        pass
    assert time.monotonic() - t0 < 1
    # and it is released afterwards: another process gets it at once
    p = _holder(lock, 0)
    p.wait()
    assert p.returncode == 0
