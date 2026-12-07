import json
import sqlite3
import zlib
from types import SimpleNamespace

import pytest

from autoeditaff import pipeline, social
from autoeditaff.config import load_template
from autoeditaff.job import Job


def _make_job(tmp_path, **meta):
    d = tmp_path / "work" / "j1"
    d.mkdir(parents=True)
    job = Job("j1", d)
    job.write("job.json", {"product": "Parfum Heura", "product_id": None, "template": None,
                           **meta})
    job.write("transcript.json", {"segments": []})
    job.write("edl.json", {"segments": []})
    return job


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(pipeline, "get_settings", lambda: SimpleNamespace(media_root=tmp_path))
    monkeypatch.setattr(pipeline.catalog, "find", lambda pid, name: None)

    def no_db():
        raise sqlite3.OperationalError("no database")

    monkeypatch.setattr(pipeline.catalog, "db", no_db)
    monkeypatch.setattr(pipeline.tagline_mod, "spoken_text", lambda t, e: "wanginya awet")
    calls = []

    def fake(product, spoken, variety, siblings, cfg, platforms, mode, chat=None, log_path=None):
        calls.append({"product": product, "platforms": platforms, "mode": mode, "cfg": cfg})
        return {"prompt_version": social.SOCIAL_PROMPT_VERSION, "mode": mode, "error": None,
                "platforms": {p: {"body": "b", "text": f"{p} new", "source": "ai"}
                              for p in platforms}}

    monkeypatch.setattr(pipeline.social, "make_social", fake)
    return calls


def test_step_writes_social_json_with_version_and_attempts(tmp_path, env):
    job = _make_job(tmp_path)
    pipeline.step_social(job)
    data = job.read("social.json")
    assert data["prompt_version"] == social.SOCIAL_PROMPT_VERSION
    assert data["created"] and data["attempts"] == 1
    assert set(data["platforms"]) == {"tiktok", "shopee"}
    pipeline.step_social(job)
    assert job.read("social.json")["attempts"] == 2


def test_step_never_raises(tmp_path, env, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("claude down")

    monkeypatch.setattr(pipeline.social, "make_social", boom)
    job = _make_job(tmp_path)
    pipeline.step_social(job)
    data = job.read("social.json")
    assert "claude down" in data["error"]
    assert data["prompt_version"] == social.SOCIAL_PROMPT_VERSION
    assert data["platforms"] == {}


def test_request_marker_platforms_keep_reported_ones(tmp_path, env):
    job = _make_job(tmp_path)
    job.write("social.json", {"attempts": 1, "platforms": {
        "shopee": {"body": "X", "text": "X", "source": "template"}}})
    marker = job.path("social_request.json")
    marker.write_text(json.dumps({"mode": "ai", "platforms": ["tiktok"]}), encoding="utf-8")
    pipeline.step_social(job)
    assert env[0]["platforms"] == ["tiktok"] and env[0]["mode"] == "ai"
    data = job.read("social.json")
    assert data["platforms"]["shopee"]["text"] == "X"
    assert data["platforms"]["tiktok"]["text"] == "tiktok new"
    assert not marker.exists()


def test_marker_deleted_when_the_run_fails(tmp_path, env, monkeypatch):
    monkeypatch.setattr(pipeline.social, "make_social",
                        lambda *a, **k: (_ for _ in ()).throw(ValueError("x")))
    job = _make_job(tmp_path)
    job.path("social_request.json").write_text("{}", encoding="utf-8")
    pipeline.step_social(job)
    assert not job.has("social_request.json")


def test_marker_null_mode_uses_template_mode(tmp_path, env):
    job = _make_job(tmp_path)
    job.path("social_request.json").write_text('{"mode": null, "platforms": null}',
                                               encoding="utf-8")
    pipeline.step_social(job)
    assert env[0]["mode"] == "ai" and env[0]["platforms"] == ["tiktok", "shopee"]


def test_product_missing_from_catalog_uses_job_product_name(tmp_path, env):
    job = _make_job(tmp_path)
    pipeline.step_social(job)
    assert env[0]["product"]["name"] == "Parfum Heura"


def test_social_is_the_last_step():
    assert pipeline.STEPS[-2:] == ["cover", "social"]
    assert pipeline.OUTPUTS["social"] == "social.json"


def test_default_template_has_social_section(tmp_path):
    assert load_template(None)["social"] == {
        "mode": "ai", "model": "sonnet", "timeout": 120, "platforms": ["tiktok", "shopee"]}
    y = tmp_path / "t.yaml"
    y.write_text("cover:\n  enabled: false\n", encoding="utf-8")
    assert load_template(y)["social"]["mode"] == "ai"


def _jobs_db():
    c = sqlite3.connect(":memory:")
    c.execute("CREATE TABLE jobs (id TEXT, product_id TEXT, video_id TEXT)")
    c.executemany("INSERT INTO jobs VALUES (?,?,?)",
                  [("j1", "p", "V0003"), ("j2", "p", "V0001"), ("j3", "p", "V0002")])
    return c


def test_variety_key_orders_by_video_id():
    c = _jobs_db()
    assert social.variety_key(c, "j1", "p") == 2
    assert social.variety_key(c, "j2", "p") == 0
    fallback = zlib.crc32(b"nope") % 997
    assert social.variety_key(c, "nope", "p") == fallback
    assert social.variety_key(None, "j1", "p") == zlib.crc32(b"j1") % 997
    assert social.variety_key(sqlite3.connect(":memory:"), "j1", "p") == zlib.crc32(b"j1") % 997


def test_sibling_captions_skip_missing_and_broken(tmp_path):
    for jid, content in [("a", {"platforms": {"tiktok": {"text": "cap a"}}}),
                         ("c", {"platforms": {"tiktok": {"text": "cap c"}}})]:
        (tmp_path / jid).mkdir()
        (tmp_path / jid / "social.json").write_text(json.dumps(content), encoding="utf-8")
    (tmp_path / "b").mkdir()
    (tmp_path / "b" / "social.json").write_text("{broken", encoding="utf-8")
    assert social.sibling_captions(tmp_path, ["a", "b", "zz", "c"]) == ["cap a", "cap c"]
    assert social.sibling_captions(tmp_path, ["a", "c"], limit=1) == ["cap a"]


def test_context_failures_still_give_captions(tmp_path, env, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("catalog locked")

    monkeypatch.setattr(pipeline.catalog, "find", boom)
    monkeypatch.setattr(pipeline.tagline_mod, "spoken_text", boom)
    job = _make_job(tmp_path)
    pipeline.step_social(job)
    assert env[0]["product"]["name"] == "Parfum Heura"
    data = job.read("social.json")
    assert data["error"] is None and set(data["platforms"]) == {"tiktok", "shopee"}


def test_failure_message_goes_to_stderr(tmp_path, env, monkeypatch, capsys):
    monkeypatch.setattr(pipeline.social, "make_social",
                        lambda *a, **k: (_ for _ in ()).throw(ValueError("x")))
    pipeline.step_social(_make_job(tmp_path))
    out = capsys.readouterr()
    assert out.out == "" and "[social] failed" in out.err


def test_caption_calls_use_the_social_timeout(tmp_path, env):
    pipeline.step_social(_make_job(tmp_path))
    assert env[0]["cfg"]["timeout"] == 120
