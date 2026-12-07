import os
import threading
import time

import pytest
from fastapi.testclient import TestClient

from app import db, main, worker


@pytest.fixture
def env(tmp_path, monkeypatch):
    root = tmp_path.resolve()
    monkeypatch.setenv("MEDIA_ROOT", str(root))
    db.init()  # downloads are recorded
    (root / "work" / "j1").mkdir(parents=True)
    out = root / "output"
    out.mkdir()
    (out / "j1.mp4").write_text("render", encoding="utf-8")
    for k in (1, 2):
        (out / f"j1_thumb{k}.jpg").write_text(f"cover{k}", encoding="utf-8")
    st = {"job": {"id": "j1", "status": "done", "video": "take.mp4",
                  "output": str(out / "j1.mp4"), "chosen_thumb": None,
                  "thumbnails": [str(out / "j1_thumb1.jpg"), str(out / "j1_thumb2.jpg")],
                  "file_name": "ridervestsingletpria_3", "video_id": "V0007",
                  "product_id": None, "product_name": "Rider Vest", "account_id": "A0001"},
          "calls": [], "delay": 0.0}
    monkeypatch.setattr(db, "get_job", lambda jid: dict(st["job"]) if jid == "j1" else None)

    def run(args, timeout=0):
        st["calls"].append(args)
        time.sleep(st["delay"])
        dest = args[args.index("--out") + 1]
        with open(dest, "w", encoding="utf-8") as f:
            f.write("download")
        return {"path": dest, "duration": 1.1, "cover_frames": 3}

    monkeypatch.setattr(worker, "run_engine_sync", run)
    st["out"] = out
    st["client"] = TestClient(main.app)
    return st


def _post(env):
    return env["client"].post("/api/jobs/j1/download")


def test_first_download_builds_then_reuses(env):
    r1 = _post(env)
    r2 = _post(env)
    assert r1.status_code == 200 and r2.status_code == 200
    assert r1.json() == {"name": "ridervest_V0007.mp4",
                         "url": "/api/jobs/j1/download-file"}
    assert len(env["calls"]) == 1
    assert env["calls"][0][:3] == ["download", "--job", "j1"]


def test_new_cover_rebuilds(env):
    _post(env)
    env["job"]["chosen_thumb"] = 1
    _post(env)
    assert len(env["calls"]) == 2
    cover = env["calls"][1][env["calls"][1].index("--cover") + 1]
    assert cover.endswith("j1_thumb2.jpg")


def test_rerender_rebuilds(env):
    _post(env)
    later = time.time() + 60
    os.utime(env["out"] / "j1.mp4", (later, later))
    _post(env)
    assert len(env["calls"]) == 2


def test_parallel_clicks_build_once(env):
    env["delay"] = 0.3
    rs = []
    ts = [threading.Thread(target=lambda: rs.append(_post(env))) for _ in range(2)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert [r.status_code for r in rs] == [200, 200]
    assert len(env["calls"]) == 1


def test_file_is_served_with_the_name(env):
    _post(env)
    r = env["client"].get("/api/jobs/j1/download-file")
    assert r.status_code == 200 and r.text == "download"
    assert "ridervest_V0007.mp4" in r.headers["content-disposition"]
    assert r.headers["content-disposition"].startswith("attachment")


def test_refused_without_video_or_cover(env):
    env["job"]["output"] = None
    assert _post(env).status_code == 409
    env["job"]["output"] = str(env["out"] / "j1.mp4")
    env["job"]["thumbnails"] = []
    assert _post(env).status_code == 409
    assert env["calls"] == []


def test_a_new_edit_downloads_as_product_and_video_id(env):
    env["job"]["file_name"] = None
    assert _post(env).json()["name"] == "ridervest_V0007.mp4"


def test_refused_while_the_edit_is_rerunning(env):
    for st in ("queued", "running"):
        env["job"]["status"] = st
        r = _post(env)
        assert r.status_code == 409 and "finish" in r.json()["detail"]
    assert env["calls"] == []


def test_download_file_supports_range_and_attachment(env):
    _post(env)
    r = env["client"].get("/api/jobs/j1/download-file", headers={"Range": "bytes=0-3"})
    assert r.status_code == 206 and r.content == b"down"
    assert r.headers["content-disposition"].startswith("attachment")
