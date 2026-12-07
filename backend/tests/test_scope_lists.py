"""Lists and counts follow the account scope: jobs, upload list, takes, products, events, files."""
# ruff: noqa: E501, F811

import pytest

from app import accounts, db, events, scope, users
from tests.test_posts import L, login, media  # noqa: F401

pytestmark = pytest.mark.real_auth


def _uid(name):
    return users.find_username(name)["id"]


@pytest.fixture
def world(media, L):
    a1 = accounts.create_account("Akun 1", "akun1")
    a2 = accounts.create_account("Akun 2", "akun2")
    for jid, acc in (("j1", a1["id"]), ("j2", a2["id"]), ("j0", None)):
        db.insert_job(id=jid, video=f"{jid}.mp4", status="done", ready=1.0, thumbnails=["x.jpg"],
                      account_id=acc, product_id=L["P"], product_name="Vest")
    return a1, a2


def _ids(r):
    return sorted(j["id"] for j in r.json())


def test_jobs_list_follows_scope_and_account_param(login, world):
    a1, a2 = world
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    assert _ids(rina.get("/api/jobs")) == ["j1"]
    assert rina.get(f"/api/jobs?account={a2['id']}").json() == []
    assert _ids(owner.get("/api/jobs?account=none")) == ["j0"]
    assert _ids(owner.get("/api/jobs")) == ["j0", "j1", "j2"]
    up = rina.get("/api/upload").json()
    assert [v["id"] for v in up["videos"]] == ["j1"]


def test_member_without_accounts_sees_nothing(login, world):
    rina = login("rina")
    scope.set_accounts(_uid("rina"), [])
    for url in ("/api/jobs", "/api/inputs"):
        r = rina.get(url)
        assert r.status_code == 200 and r.json() == [], url
    r = rina.get("/api/upload")
    assert r.status_code == 200 and r.json()["videos"] == [] and r.json()["accounts"] == []


def test_upload_accounts_only_visible(login, world):
    a1, _ = world
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    assert [a["id"] for a in rina.get("/api/upload").json()["accounts"]] == [a1["id"]]
    assert [a["id"] for a in rina.get("/api/accounts").json()] == [a1["id"]]
    assert len(owner.get("/api/accounts").json()) == 2


def test_inputs_follow_scope(login, world, media):
    a1, a2 = world
    for d in ("akun1", "akun2"):
        (media / "input" / d).mkdir(parents=True, exist_ok=True)
        (media / "input" / d / "t.mp4").write_bytes(b"x")
    (media / "input" / "loose.mp4").write_bytes(b"x")
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    assert [t["name"] for t in rina.get("/api/inputs").json()] == ["akun1/t.mp4"]
    assert len(owner.get("/api/inputs").json()) == 3


def test_inputs_upload_needs_held_account(login, world):
    a1, a2 = world
    users.create_user("tia", "rahasia123", "talent")
    rina, owner = login("tia"), login("akhoz")  # talent: the member role that may upload takes
    scope.set_accounts(_uid("tia"), [a1["id"]])
    f = {"files": ("n.mp4", b"x", "video/mp4")}
    r = rina.post("/api/inputs", files=f, data={"account_id": a2["id"]})
    assert r.status_code == 400 and r.json()["code"] == "account_not_yours"
    r = rina.post("/api/inputs", files=f)
    assert r.status_code == 400 and r.json()["code"] == "pick_account"
    assert owner.post("/api/inputs", files=f).status_code == 200  # the owner needs no account
    assert rina.post("/api/inputs", files=f, data={"account_id": a1["id"]}).status_code == 200


def _report(c, jid, link):
    r = c.put(f"/api/jobs/{jid}/posts/shopee",
              json={"video_url": f"https://shopee.co.id/video/{jid}", "link_ids": [link]})
    assert r.status_code == 200, r.text


def _link(plist, link):
    p = next(x for x in plist if x["links"] and any(lk["id"] == link for lk in x["links"]))
    return next(lk for lk in p["links"] if lk["id"] == link), p


def test_product_counts_follow_scope(login, world, L):
    a1, a2 = world
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    _report(owner, "j1", L["L1"])
    _report(owner, "j2", L["L1"])
    lk, p = _link(rina.get("/api/products").json(), L["L1"])
    assert lk["posts"] == 1 and [a["account_id"] for a in lk["by_account"]] == [a1["id"]]
    assert p["n_done"] == 1
    lk, p = _link(owner.get(f"/api/products?account={a2['id']}").json(), L["L1"])
    assert lk["posts"] == 1 and [a["account_id"] for a in lk["by_account"]] == [a2["id"]]
    assert p["n_done"] == 1
    lk, p = _link(owner.get("/api/products").json(), L["L1"])
    assert lk["posts"] == 2 and p["n_done"] == 3


def test_events_hidden_for_other_accounts(login, world):
    a1, a2 = world
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    events.emit("success", "Edit done", "x", "/jobs/j2", "edit_done", {"label": "x"})
    events.emit("success", "Edit done", "y", "/jobs/j1", "edit_done", {"label": "y"})
    events.emit("info", "Redo", "z", "/jobs/j2?tab=redo", "note_read", {"label": "z", "fixes": 1})
    events.emit("info", "gone", "g", "/jobs/nope", "edit_done", {"label": "g"})
    events.emit("info", "n", "a2", "/", "new_takes", {"account": "Akun 2", "account_id": a2["id"], "n": 1, "names": "a"})
    events.emit("info", "n", "a1", "/", "new_takes", {"account": "Akun 1", "account_id": a1["id"], "n": 1, "names": "a"})
    events.emit("info", "n", "old", "/", "new_takes", {"account": "Akun 2", "n": 1, "names": "old"})
    events.emit("info", "n", "loose", "/", "new_takes", {"account": None, "n": 1, "names": "loose"})
    events.emit("info", "p", "p", None, "product_added", {"name": "p", "incomplete": False})
    mine = [e["body"] for e in rina.get("/api/events/recent").json()]
    assert sorted(mine) == ["a1", "y"]  # no job, no account: owner and admins only
    assert len(owner.get("/api/events/recent").json()) == 9
    last = rina.get("/api/events").json()["last"]
    events.emit("success", "Edit done", "q", "/jobs/j2", "edit_done", {"label": "q"})
    assert rina.get(f"/api/events?after={last}").json()["events"] == []
    assert len(owner.get(f"/api/events?after={last}").json()["events"]) == 1


def test_activity_counts_only_visible(login, world):
    a1, _ = world
    rina = login("rina")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    db.insert_job(id="q1", video="q1.mp4", status="queued", account_id=a1["id"])
    db.insert_job(id="q2", video="q2.mp4", status="queued", account_id=world[1]["id"])
    assert rina.get("/api/activity").json()["queued"] == 1


def test_files_raw_other_account_404(login, world, media):
    a1, a2 = world
    for d in ("akun1", "akun2"):
        (media / "input" / d).mkdir(parents=True, exist_ok=True)
        (media / "input" / d / "x.mp4").write_bytes(b"x")
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    assert rina.get("/api/files/raw?path=input/akun2/x.mp4").status_code == 404
    assert rina.get("/api/files/thumb?path=input/akun2/x.mp4").status_code == 404
    assert rina.get("/api/files/raw?path=input/akun1/x.mp4").status_code == 200
    names = [e["name"] for e in rina.get("/api/files?path=input").json()["entries"]]
    assert names == ["akun1"]
    assert owner.get("/api/files/raw?path=input/akun2/x.mp4").status_code == 200


def test_product_answers_follow_scope(login, world, L):
    a1, _ = world
    users.create_user("ida", "rahasia123", "admin")
    ida, owner = login("ida"), login("akhoz")
    scope.set_accounts(_uid("ida"), [a1["id"]])
    _report(owner, "j1", L["L1"])
    _report(owner, "j2", L["L1"])
    r = ida.patch(f"/api/products/{L['P']}", json={"name": "Vest"})
    assert r.status_code == 200, r.text
    lk = next(x for x in r.json()["links"] if x["id"] == L["L1"])
    assert lk["posts"] == 1 and [a["account_id"] for a in lk["by_account"]] == [a1["id"]]
    r = ida.patch(f"/api/links/{L['L1']}", json={"active": True})
    assert r.status_code == 200 and r.json()["posts"] == 1
    assert owner.patch(f"/api/links/{L['L1']}", json={"active": True}).json()["posts"] == 2


@pytest.mark.parametrize("path", [
    "input/akun1/../akun2/x.mp4", r"input\akun1\..\akun2\x.mp4", "input/./akun2/x.mp4",
    "input/akun2/x.mp4"])
def test_files_path_tricks_404(login, world, media, path):
    a1, _ = world
    for d in ("akun1", "akun2"):
        (media / "input" / d).mkdir(parents=True, exist_ok=True)
        (media / "input" / d / "x.mp4").write_bytes(b"x")
    rina = login("rina")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    assert rina.get("/api/files/raw", params={"path": path}).status_code == 404
    assert rina.get("/api/files/thumb", params={"path": path}).status_code == 404
    assert rina.get("/api/files", params={"path": "input/akun1/../akun2"}).status_code == 404
    assert rina.get("/api/files", params={"path": "input/akun2"}).status_code == 404


def test_files_listing_jobs_only_visible(login, world, media):
    a1, a2 = world
    for d in ("akun1", "akun2"):
        (media / "input" / d).mkdir(parents=True, exist_ok=True)
        (media / "input" / d / "IMG_1.MOV").write_bytes(b"x")
    db.insert_job(id="m1", video=str(media / "input" / "akun1" / "IMG_1.MOV"), status="done", account_id=a1["id"])
    db.insert_job(id="m2", video=str(media / "input" / "akun2" / "IMG_1.MOV"), status="done", account_id=a2["id"])
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    e = rina.get("/api/files", params={"path": "input/akun1"}).json()["entries"]
    assert [j["id"] for j in e[0]["jobs"]] == ["m1"]
    e = owner.get("/api/files", params={"path": "input/akun1"}).json()["entries"]
    assert sorted(j["id"] for j in e[0]["jobs"]) == ["m1", "m2"]


def test_activity_notes_only_visible(login, world, monkeypatch):
    a1, _ = world
    from app import note_reader
    monkeypatch.setattr(note_reader, "reading", lambda: ["j1", "j2", "gone"])
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    assert [n["id"] for n in rina.get("/api/activity").json()["notes"]] == ["j1"]
    assert [n["id"] for n in owner.get("/api/activity").json()["notes"]] == ["j1", "j2", "gone"]


def test_take_routes_refuse_other_account(login, world, media):
    a1, _ = world
    for d in ("akun1", "akun2"):
        (media / "input" / d).mkdir(parents=True, exist_ok=True)
        (media / "input" / d / "x.mp4").write_bytes(b"x")
    rina = login("rina")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    r = rina.post("/api/jobs", json={"videos": ["akun2/x.mp4"], "product": "Vest"})
    assert r.status_code == 400 and r.json()["code"] == "video_not_found"
    assert rina.post("/api/inputs/skip", json={"names": ["akun2/x.mp4"]}).status_code == 404
    assert (media / "input" / "akun2" / "x.mp4").exists()
    assert rina.post("/api/inputs/skip", json={"names": ["akun1/x.mp4"]}).status_code == 200


def test_inputs_account_param(login, world, media):
    a1, a2 = world
    for d in ("akun1", "akun2"):
        (media / "input" / d).mkdir(parents=True, exist_ok=True)
        (media / "input" / d / "t.mp4").write_bytes(b"x")
    (media / "input" / "loose.mp4").write_bytes(b"x")
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])

    def names(c, q):
        return sorted(t["name"] for t in c.get("/api/inputs" + q).json())

    assert names(owner, "?account=all") == ["akun1/t.mp4", "akun2/t.mp4", "loose.mp4"]
    assert names(owner, "?account=none") == ["loose.mp4"]
    assert names(owner, f"?account={a2['id']}") == ["akun2/t.mp4"]
    assert names(rina, "?account=all") == ["akun1/t.mp4"]
    assert names(rina, "?account=none") == []  # she holds an account: no loose takes
    assert names(rina, f"?account={a2['id']}") == []  # not hers
    assert names(rina, f"?account={a1['id']}") == ["akun1/t.mp4"]


def test_jobs_scope_applies_before_the_limit(login, media, L):
    a1 = accounts.create_account("Akun 1", "akun1")
    a2 = accounts.create_account("Akun 2", "akun2")
    for i in range(3):
        db.insert_job(id=f"old{i}", video=f"o{i}.mp4", status="done", account_id=a1["id"],
                      product_id=L["P"], created=1000.0 + i)
    for i in range(210):
        db.insert_job(id=f"new{i}", video=f"n{i}.mp4", status="done", account_id=a2["id"],
                      product_id=L["P"], created=5000.0 + i)
    rina, owner = login("rina"), login("akhoz")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    assert _ids(rina.get("/api/jobs")) == ["old0", "old1", "old2"]
    assert len(owner.get("/api/jobs").json()) == 200
    assert _ids(owner.get(f"/api/jobs?account={a1['id']}")) == ["old0", "old1", "old2"]
    assert _ids(rina.get(f"/api/jobs?product={L['P']}")) == ["old0", "old1", "old2"]
    lk, p = _link(rina.get("/api/products").json(), L["L1"])
    assert p["n_done"] == 3


def test_recent_products_only_from_visible_jobs(login, world, L):
    a1, _ = world
    db.insert_job(id="jq", video="q.mp4", status="done", account_id=world[1]["id"],
                  product_id=_other_pid(L), created=9999999999.0)
    rina = login("rina")
    scope.set_accounts(_uid("rina"), [a1["id"]])
    names = [h["name"] for h in rina.get("/api/products/recent").json()]
    assert names == ["Vest"]


def _other_pid(L):
    from app import products as prod
    return next(p["id"] for p in prod.list_products() if p["name"] == "Other")


def test_rerender_covers_only_visible_jobs(login, world, L, monkeypatch):
    from app import main
    a1, _ = world
    queued = []
    monkeypatch.setattr(main, "_queue_cover", queued.append)
    monkeypatch.setattr(main.worker, "wake", lambda: None)
    for jid in ("j0", "j1", "j2"):
        wd = main.work_dir() / jid
        wd.mkdir(parents=True, exist_ok=True)
        (wd / "cover.json").write_text("{}")
    users.create_user("ida", "rahasia123", "admin")
    ida = login("ida")
    scope.set_accounts(_uid("ida"), [a1["id"]])
    r = ida.post(f"/api/products/{L['P']}/rerender-covers")
    assert r.status_code == 200 and sorted(queued) == ["j0", "j1"], (r.text, queued)  # j2 is another account's
