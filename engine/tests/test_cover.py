import json

from autoeditaff import catalog


def _setup(tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    f = catalog.catalog_dir() / "41632673240.json"
    f.write_text(json.dumps({"id": "41632673240", "name": "HEURA Way Back Home"}),
                 encoding="utf-8")
    return f


def test_find_by_id_then_name(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    assert catalog.find("41632673240", "x")["id"] == "41632673240"
    assert catalog.find(None, "HEURA Way Back Home")["id"] == "41632673240"
    assert catalog.find(None, "nope") is None


def test_cover_title_initialised_and_kept(tmp_path, monkeypatch):
    f = _setup(tmp_path, monkeypatch)
    assert catalog.cover_title(catalog.find("41632673240", "x"), "x") == "HEURA Way Back Home"
    data = json.loads(f.read_text(encoding="utf-8"))
    assert data["cover_title"] == "HEURA Way Back Home"
    data["cover_title"] = "HEURA HER"
    f.write_text(json.dumps(data), encoding="utf-8")
    assert catalog.cover_title(catalog.find("41632673240", "x"), "x") == "HEURA HER"


def test_cover_title_no_catalog_entry():
    assert catalog.cover_title(None, "Parfum Lokal") == "Parfum Lokal"
