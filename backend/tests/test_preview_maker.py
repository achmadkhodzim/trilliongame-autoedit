import json
import os
import time

from app import preview_maker


def _job(tmp_path, monkeypatch, jid="j1", source=True):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    d = tmp_path / "work" / jid
    d.mkdir(parents=True)
    src = tmp_path / "input" / "take.mp4"
    src.parent.mkdir()
    if source:
        src.write_bytes(b"x" * 10)
    (d / "probe.json").write_text(json.dumps({"path": str(src)}), encoding="utf-8")
    return d, src


def _wait(jid):
    for _ in range(200):
        if preview_maker.status(jid)["state"] != "making":
            return
        time.sleep(0.01)


def test_status_no_source(tmp_path, monkeypatch):
    _job(tmp_path, monkeypatch, "ns", source=False)
    assert preview_maker.status("ns") == {"state": "no_source", "error": None}
    assert preview_maker.start("ns", run=lambda *a, **k: None) is False


def test_status_ready_only_for_current_source(tmp_path, monkeypatch):
    d, src = _job(tmp_path, monkeypatch, "rd")
    (d / "preview.mp4").write_bytes(b"p")
    meta = {"source": str(src), "mtime": src.stat().st_mtime, "size": 10}
    (d / "preview.json").write_text(json.dumps(meta), encoding="utf-8")
    assert preview_maker.status("rd")["state"] == "ready"
    os.utime(src, (1_000_000, 1_000_000))
    assert preview_maker.status("rd")["state"] == "none"


def test_failed_run_is_reported(tmp_path, monkeypatch):
    _job(tmp_path, monkeypatch, "fl")

    def boom(*a, **k):
        raise RuntimeError("boom")

    assert preview_maker.start("fl", run=boom) is True
    _wait("fl")
    st = preview_maker.status("fl")
    assert st["state"] == "failed" and "boom" in st["error"]
