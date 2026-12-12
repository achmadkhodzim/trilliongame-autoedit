import io
import json

import pytest

from app import db, worker


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path.resolve()))
    db.init()
    return tmp_path.resolve()


class Proc:
    stderr = io.StringIO("")
    returncode = 0

    def wait(self):
        return 0


def setup_flow(media, monkeypatch, match_result, product=None):
    """Fake the transcribe subprocess and the sync engine calls; record every argv."""
    video = media / "IMG_1.MOV"
    db.insert_job(id="j1", video=str(video), candidates=["P0052"], status="queued",
                  template="default", created=1)
    monkeypatch.setattr(worker.prod, "get", lambda pid: product or {
        "id": pid, "name": "Parfum", "ref_photo": "refs/P0052.jpg"})
    calls: list[list[str]] = []

    def popen(args, out):
        calls.append(args)
        jdir = media / "work" / "j1"
        jdir.mkdir(parents=True, exist_ok=True)
        (jdir / "job.json").write_text(json.dumps({"product": "produk"}), encoding="utf-8")
        (jdir / "transcript.json").write_text("{}", encoding="utf-8")
        return Proc()

    def sync(args, timeout=180):
        calls.append(args)
        return match_result if args[0] == "match" else {"name": "Guess"}

    monkeypatch.setattr(worker, "_popen", popen)
    monkeypatch.setattr(worker, "run_engine_sync", sync)
    monkeypatch.setattr(worker.notify, "job_finished", lambda j: None)
    return calls


def test_match_transcribes_then_matches(media, monkeypatch):
    calls = setup_flow(media, monkeypatch, {"product": "P0052", "decided_by": "agree"})
    worker.run_match([db.get_job("j1")])
    assert calls[0][0] == "run" and calls[0][calls[0].index("--steps") + 1] == "probe,transcribe"
    assert calls[1] == ["match", "--job", "j1", "--products", "P0052"]


def test_match_found_queues_with_product(media, monkeypatch):
    setup_flow(media, monkeypatch, {"product": "P0052", "decided_by": "agree"})
    worker.run_match([db.get_job("j1")])
    j = db.get_job("j1")
    assert j["status"] == "queued" and j["product_id"] == "P0052"
    assert j["match_info"]["decided_by"] == "agree"
    meta = json.loads((media / "work" / "j1" / "job.json").read_text(encoding="utf-8"))
    assert meta["product_id"] == "P0052" and meta["ref_photo"] == "refs/P0052.jpg"


def test_match_not_sure_needs_product(media, monkeypatch):
    calls = setup_flow(media, monkeypatch,
                       {"product": None, "decided_by": "ask", "guesses": ["P1", "P2"]})
    worker.run_match([db.get_job("j1")])
    j = db.get_job("j1")
    assert j["status"] == "needs_product"
    assert j["match_info"]["guesses"] == ["P1", "P2"]
    assert j["match_info"]["guess"] == {"name": "Guess"}
    assert sum(1 for c in calls if c[0] == "run") == 1


def test_match_canceled_during_match_step(media, monkeypatch):
    setup_flow(media, monkeypatch, None)

    def sync(args, timeout=180):
        worker._cancel.add("j1")
        return {"product": "P0052", "decided_by": "agree"}

    monkeypatch.setattr(worker, "run_engine_sync", sync)
    worker.run_match([db.get_job("j1")])
    j = db.get_job("j1")
    assert j["status"] == "canceled" and not j["product_id"]
    assert "j1" not in worker._cancel


def test_match_non_dict_result_fails(media, monkeypatch):
    setup_flow(media, monkeypatch, None)
    worker.run_match([db.get_job("j1")])
    j = db.get_job("j1")
    assert j["status"] == "failed" and j["error"].startswith("match:")


def test_match_engine_error_fails(media, monkeypatch):
    setup_flow(media, monkeypatch, None)

    def sync(args, timeout=180):
        raise RuntimeError("boom")

    monkeypatch.setattr(worker, "run_engine_sync", sync)
    worker.run_match([db.get_job("j1")])
    j = db.get_job("j1")
    assert j["status"] == "failed" and j["error"].startswith("match:")


def test_match_cancel_then_error_is_canceled(media, monkeypatch):
    setup_flow(media, monkeypatch, None)

    def sync(args, timeout=180):
        worker._cancel.add("j1")
        raise RuntimeError("killed")

    monkeypatch.setattr(worker, "run_engine_sync", sync)
    worker.run_match([db.get_job("j1")])
    assert db.get_job("j1")["status"] == "canceled"
    assert "j1" not in worker._cancel


def test_match_transcribe_setup_error_fails_not_running(media, monkeypatch):
    setup_flow(media, monkeypatch, {"product": "P0052", "decided_by": "agree"})

    def boom(jdir, name):
        raise OSError("template write failed")

    monkeypatch.setattr(worker.tpl, "write_job_template", boom)
    worker.run_match([db.get_job("j1")])
    j = db.get_job("j1")
    assert j["status"] == "failed" and j["error"].startswith("match: ")


def test_needs_product_message_when_ai_guesses_offered(media, monkeypatch):
    setup_flow(media, monkeypatch,
               {"product": None, "decided_by": "ask", "guesses": ["P1", "P2"]})
    worker.run_match([db.get_job("j1")])
    assert db.get_job("j1")["error"] == (
        "Not sure which product this is. Pick one of the AI guesses or paste its Shopee link.")


def test_needs_product_message_when_not_in_library(media, monkeypatch):
    setup_flow(media, monkeypatch, {"product": None, "decided_by": "none"})
    worker.run_match([db.get_job("j1")])
    assert db.get_job("j1")["error"] == (
        "Product not found in your library. Paste its Shopee link.")
