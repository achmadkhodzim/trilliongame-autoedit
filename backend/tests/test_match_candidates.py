import io

import pytest

from app import db, worker


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path.resolve()


def test_match_leaves_out_a_product_deleted_after_the_batch(media, monkeypatch):
    """A product removed while its batch waits must not fail every job of the batch."""
    video = media / "IMG_1.MOV"
    db.insert_job(id="j1", video=str(video), candidates=["P0050", "P0052"], status="queued",
                  template="default", created=1)
    monkeypatch.setattr(worker.prod, "get",
                        lambda pid: {"id": pid, "name": "Parfum"} if pid == "P0052" else None)
    seen = []

    class Proc:
        stderr = io.StringIO("")
        returncode = 0

        def wait(self):
            return 0

    def popen(args, out):
        jdir = media / "work" / "j1"
        jdir.mkdir(parents=True, exist_ok=True)
        (jdir / "transcript.json").write_text("{}", encoding="utf-8")
        return Proc()

    def sync(args, timeout=180):
        seen.append(args)
        return {"product": "P0052", "decided_by": "agree"}

    monkeypatch.setattr(worker, "_popen", popen)
    monkeypatch.setattr(worker, "run_engine_sync", sync)
    worker.run_match([db.get_job("j1")])
    assert seen[0] == ["match", "--job", "j1", "--products", "P0052"]
    j = db.get_job("j1")
    assert j["status"] == "queued" and j["product_id"] == "P0052"
