"""autoeditaff dashboard API + static PWA.

  cd backend; uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import json
import math
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import time
import unicodedata
from contextlib import asynccontextmanager
from datetime import date, timedelta
from pathlib import Path
from typing import Annotated, Any, Literal

import httpx
from afstore import products as afstore
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, PositiveInt
from starlette.concurrency import run_in_threadpool
from starlette.routing import Match

from . import (
    access,
    accounts,
    auth,
    commission,
    cover_more,
    daybook,
    db,
    downloads,
    errors,
    events,
    filenames,
    files,
    imports,
    jobsearch,
    notify,
    offers,
    posts,
    preview_maker,
    research,
    research_links,
    scope,
    sellers,
    shopee_ext,
    social,
    takes,
    tasks,
    title_queue,
    users,
    worker,
)
from . import products as prod
from . import templates as tpl
from .config import (
    AUDIO_EXT,
    ENGINE_DIR,
    FONT_EXT,
    REPO_ROOT,
    VIDEO_EXT,
    WEB_DIST,
    bgm_dir,
    fonts_dir,
    input_dir,
    media_root,
    output_dir,
    products_dir,
    work_dir,
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init()
    worker.remap_job_files()
    db.assign_missing_video_ids()
    db.forget_old_file_names()
    worker.import_existing()
    worker.start()
    social.start()
    takes.start_watch()
    if not users.has_active_owner():
        print("No owner yet: run `cd backend; uv run python -m app.users create-owner <username>`",
              flush=True)
    yield


app = FastAPI(title="autoeditaff", lifespan=lifespan)


@app.exception_handler(errors.CodedHTTPException)
async def coded_error(_: Request, exc: errors.CodedHTTPException) -> JSONResponse:
    """`detail` as usual, plus the `code` the dashboard words in each person's language."""
    return JSONResponse(errors.body(str(exc.detail), exc.code, exc.params),
                        status_code=exc.status_code, headers=exc.headers)


def _route_template(scope: dict[str, Any]) -> str | None:
    """The registered path template (e.g. /api/jobs/{jid}) of the first route that fully matches."""
    for route in app.routes:
        match, _ = route.matches(scope)
        if match == Match.FULL:
            return getattr(route, "path", None)
    return None


@app.middleware("http")
async def require_login(request: Request, call_next):
    path = request.url.path
    if (path.startswith("/api/") and request.method != "OPTIONS"
            and (request.method, path) not in auth.PUBLIC):
        user = await run_in_threadpool(auth.identify, request)
        if not user:
            return JSONResponse(errors.body("Log in first", "login_first"), status_code=401)
        request.state.user = user
        template = _route_template(request.scope)
        if template is not None and not access.allowed(request.method, template, user["role"]):
            return JSONResponse(errors.body("Your role can't do this", "role_forbidden"),
                                status_code=403)
        request.state.scope = scope.scope_of(user)
        if template is not None and "{jid}" in template:  # /api/jobs/<jid>/...
            job = await run_in_threadpool(db.get_job, path.split("/")[3])
            if job and not scope.sees_job(request.state.scope, job):
                return JSONResponse(errors.body("job not found", "job_not_found"),
                                    status_code=404)
    response = await call_next(request)
    token = getattr(request.state, "renew_cookie", None)
    if token:  # the server slid the session: keep the browser cookie as long-lived
        auth.set_cookie(response, request, token)
    return response


class LoginIn(BaseModel):
    username: str
    password: str


@app.post("/api/login")
def login(body: LoginIn, request: Request, response: Response) -> dict[str, Any]:
    if not auth.limiter.try_acquire(body.username):
        raise errors.http(429, "Too many tries. Wait a minute and try again.", "too_many_tries")
    user = users.authenticate(body.username, body.password)
    if not user:
        raise errors.http(401, "Wrong username or password", "wrong_login")
    auth.limiter.cleared(body.username)
    auth.set_cookie(response, request, users.new_session(user["id"]))
    return _me(user)  # the same shape as GET /api/me: the web seeds its ['me'] cache with it


@app.post("/api/logout")
def logout(request: Request, response: Response) -> dict[str, bool]:
    token, _ = auth.session_token(request)
    if token:
        users.end_session(token)
    auth.clear_cookie(response, request)
    return {"ok": True}


@app.get("/api/me")
def me(request: Request) -> dict[str, Any]:
    return _me(request.state.user)


def _me(user: dict[str, Any]) -> dict[str, Any]:
    s = scope.scope_of(user)
    held = [a for a in accounts.list_accounts() if s.all or a["id"] in s.accounts]
    return {"language": None, **user, "has_api_key": users.has_api_key(user["id"]),
            "accounts": [{"id": a["id"], "name": a["name"], "folder": a["folder"],
                          "active": a["active"]} for a in held],
            "active_account": scope.active_account(user), "sees_no_account": s.no_account}


class ActiveAccountIn(BaseModel):
    account_id: str | None = None


@app.put("/api/me/active-account")
def set_my_active_account(body: ActiveAccountIn, request: Request) -> dict[str, Any]:
    user = request.state.user
    try:
        scope.set_active(user, body.account_id)
    except ValueError as e:
        raise errors.http(400, e) from e
    return _me(user)


class LanguageIn(BaseModel):
    language: str


@app.put("/api/me/language")
def set_my_language(body: LanguageIn, request: Request) -> dict[str, Any]:
    try:
        user = users.set_language(request.state.user["id"], body.language)
    except ValueError as e:
        raise errors.http(400, e) from e
    return _me(user)  # the same shape as GET /api/me: the web seeds its ['me'] cache with it


@app.post("/api/me/api-key")
def make_api_key(request: Request) -> dict[str, str]:
    return {"key": users.new_api_key(request.state.user["id"])}


@app.delete("/api/me/api-key")
def drop_api_key(request: Request) -> dict[str, bool]:
    users.revoke_api_key(request.state.user["id"])
    return {"ok": True}


class MemberIn(BaseModel):
    username: str
    password: str
    role: str
    display_name: str | None = None


class MemberPatch(BaseModel):
    display_name: str | None = None
    role: str | None = None
    active: bool | None = None
    password: str | None = None
    account_ids: list[str] | None = None


@app.get("/api/users")
def members() -> list[dict[str, Any]]:
    return [{**u, "account_ids": scope.accounts_of(u["id"])} for u in users.list_users()]


@app.post("/api/users")
def add_member(body: MemberIn) -> dict[str, Any]:
    try:
        return users.create_user(body.username, body.password, body.role, body.display_name)
    except ValueError as e:
        raise errors.http(400, e) from e


@app.patch("/api/users/{uid}")
def change_member(uid: str, body: MemberPatch) -> dict[str, Any]:
    if users.get_user(uid) is None:
        raise errors.http(404, "Unknown member", "unknown_member")
    changes = {k: getattr(body, k) for k in body.model_fields_set}
    if any(changes.get(k, "x") is None for k in ("active", "role", "password", "account_ids")):
        raise errors.http(400, "Active, role and password cannot be empty", "member_fields_empty")
    account_ids = changes.pop("account_ids", None)
    try:
        if account_ids is not None:
            scope.set_accounts(uid, account_ids)
        user = users.update_user(uid, **changes)
    except ValueError as e:
        raise errors.http(400, e) from e
    return {**user, "account_ids": scope.accounts_of(uid)}


# ---------- helpers ----------

def _slug(text: str) -> str:
    return (re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower())[:40] or "job"


def _new_job_id(video: Path) -> str:
    base = f"{time.strftime('%Y%m%d-%H%M%S')}-{_slug(video.stem)}"
    jid, n = base, 1
    while db.get_job(jid) or (work_dir() / jid).exists():
        n += 1
        jid = f"{base}-{n}"
    return jid


def _safe_name(name: str) -> str:
    stem, ext = Path(Path(name).name).stem, Path(name).suffix.lower()
    return f"{re.sub(r'[^A-Za-z0-9 ._()-]+', '_', stem).strip() or 'file'}{ext}"


def _unique(d: Path, name: str) -> Path:
    p = d / name
    n = 1
    while p.exists():
        n += 1
        p = d / f"{Path(name).stem}-{n}{Path(name).suffix}"
    return p


def _save_upload(f: UploadFile, d: Path, exts: set[str]) -> Path:
    name = _safe_name(f.filename or "upload")
    if Path(name).suffix.lower() not in exts:
        raise errors.http(400, f"{name}: unsupported file type", "unsupported_file", name=name)
    p = _unique(d, name)
    with p.open("wb") as out:
        shutil.copyfileobj(f.file, out, length=4 * 1024 * 1024)
    return p


def _is_link(s: str) -> bool:
    return bool(re.match(r"^https?://", s.strip())) or "shopee" in s.lower()


def _job_or_404(jid: str) -> dict[str, Any]:
    j = db.get_job(jid)
    if not j:
        raise errors.http(404, "job not found", "job_not_found")
    return j


def _in_media(p: str | Path) -> Path:
    path = Path(p).resolve()
    if not path.is_relative_to(media_root()) or not path.exists():
        raise HTTPException(404, "file not found")
    return path


def _job_public(j: dict[str, Any], account_names: dict[str, str] | None = None,
                upload_states: dict[str, str] | None = None) -> dict[str, Any]:
    """`account_names` / `upload_states` are precomputed by list routes (one query for all)."""
    out = dict(j)
    out["video_name"] = Path(j["video"]).name
    if account_names is not None:
        out["account_name"] = account_names.get(j.get("account_id") or "")
    else:
        acc = accounts.get_account(j.get("account_id"))
        out["account_name"] = acc["name"] if acc else None
    out["upload_state"] = (upload_states[j["id"]] if upload_states is not None
                           else posts.upload_state(j["id"]))
    out["has_output"] = bool(j.get("output") and Path(j["output"]).exists())
    out["has_video"] = Path(j["video"]).exists()  # the take; a redo needs it again
    out["n_thumbs"] = len(j.get("thumbnails") or [])
    out["product_seen"] = (work_dir() / j["id"] / "product_seen.jpg").exists()
    return out


# ---------- jobs ----------

class JobCreate(BaseModel):
    videos: list[str]                 # file names in MEDIA_ROOT/input
    product: str | None = None        # catalog id, Shopee link, or free-text name
    products: list[str] | None = None # several catalog ids/links -> auto-match per video
    template: str = "default"


class JobRerun(BaseModel):
    from_step: str | None = "edl"
    template: str | None = None


class CaptionEdit(BaseModel):
    s: float
    e: float
    text: str


class TimelineSave(BaseModel):
    keep: list[list[float]]  # checked by _kept_ranges (a 422 body cannot hold NaN/inf)
    hook_off: bool = False
    captions: list[CaptionEdit] = []  # checked by _caption_edits


def _kept_ranges(keep: list[list[float]]) -> list[list[float]]:
    """[start, end] pairs of finite seconds with start < end, else 422."""
    for r in keep:
        if len(r) != 2 or not all(math.isfinite(x) for x in r) or not r[0] < r[1]:
            raise HTTPException(422, "each kept range must be [start, end] with start < end")
    return keep


def _caption_edits(caps: list[CaptionEdit]) -> list[dict[str, Any]]:
    """Caption edits on one word each: finite times, 1-40 characters of text, else 422."""
    out = []
    for c in caps:
        text = " ".join(c.text.split())
        if not (math.isfinite(c.s) and math.isfinite(c.e)) or not 1 <= len(text) <= 40:
            raise HTTPException(422, "each caption edit needs a word's times and 1-40 characters")
        out.append({"s": c.s, "e": c.e, "text": text})
    return out


class ReadyBody(BaseModel):
    ready: bool


class JobProduct(BaseModel):
    product: str                      # Shopee link or catalog id


class JobPatch(BaseModel):
    chosen_thumb: int | None = None


class CoverEdit(BaseModel):
    tagline: str | None = None
    reset: bool = False


NO_NAME = ("This link has no product name or photo (Shopee only shows them when logged in). "
           "Add them on the Products page, or leave the product empty in New edit: the edit "
           "then asks for the link and fills in name and photo from the video.")


def _has_photo(p: dict[str, Any]) -> bool:
    return bool(p.get("ref_photo") and Path(p["ref_photo"]).exists())


def _resolve_product(s: str, fill_name: str | None = None,
                     fill_photo: Path | None = None) -> tuple[str | None, str]:
    """(catalog id, name) for a catalog id or Shopee link; (None, text) for a plain name.
    A product whose link carries no name/photo (affiliate short links) gets `fill_name` /
    `fill_photo` (what the job heard and saw) when given."""
    s = s.strip()
    p = prod.get(s)
    if not p and _is_link(s):
        try:
            p = worker.run_engine_sync(["product", s])
        except Exception as e:  # noqa: BLE001
            msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
            msg = re.sub(r"^\w+(Error|Exception): ", "", msg)
            raise errors.http(400, f"could not read product link: {msg}", "link_read_failed",
                              error=msg) from e
        p = prod.get(p["id"]) or p
    if not p:
        return None, s  # plain product name
    changed = False
    if not p.get("name") and fill_name and fill_name.strip():
        p["name"] = fill_name.strip()
        changed = True
    if not _has_photo(p) and fill_photo and fill_photo.exists():
        dest = products_dir() / f"ref_{p['id']}_{int(time.time())}.jpg"
        shutil.copyfile(fill_photo, dest)
        p["ref_photo"] = str(dest)
        changed = True
    if changed:
        p["incomplete"] = not p.get("name") or not _has_photo(p)
        if not p["incomplete"]:
            p["note"] = None
        prod.save(p)
    if not p.get("name"):
        raise errors.http(400, NO_NAME, "link_no_name")
    return p["id"], p["name"]


_stats_cache: dict[str, tuple[float, dict[str, Any] | None]] = {}


def _job_stats(jid: str) -> dict[str, Any] | None:
    """Small per-job numbers for the list view, read from the step JSON files.

    Step files rather than summary.json: a partial re-run marks earlier steps as
    "skipped" in the summary but their files keep the numbers. Cached by mtime.
    """
    d = work_dir() / jid
    names = ("silences", "render", "hook", "edl", "review", "summary")
    paths = {n: d / f"{n}.json" for n in names}
    try:
        key = sum(p.stat().st_mtime for p in paths.values() if p.exists())
    except OSError:
        return None
    if not key:
        return None
    hit = _stats_cache.get(jid)
    if hit and hit[0] == key:
        return hit[1]

    def read(n: str) -> dict[str, Any]:
        try:
            v = json.loads(paths[n].read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
        return v if isinstance(v, dict) else {}

    trim, render, hook, review = read("silences"), read("render"), read("hook"), read("review")
    edl_sum = (read("summary").get("steps") or {}).get("edl") or {}
    zooms = edl_sum.get("zoomed")
    if zooms is None:
        segs = read("edl").get("segments") or []
        zooms = sum(1 for g in segs if isinstance(g, dict) and (g.get("zoom") or 1) > 1)
    out = {
        "duration_in": trim.get("duration_in"),
        "duration_out": render.get("duration"),
        "removed": trim.get("removed"),
        "size_mb": render.get("size_mb"),
        "hook": bool(hook.get("chosen")),
        "zooms": zooms,
        "review_fixes": review.get("n_applied"),
    }
    _stats_cache[jid] = (key, out)
    return out


@app.get("/api/jobs")
def list_jobs(request: Request, product: str | None = None, since: float | None = None,
              until: float | None = None, q: str | None = None,
              account: str | None = None) -> list[dict[str, Any]]:
    """The newest 200 edits, or every edit of one product (?product=<id>). With ?since=
    and ?until= (unix seconds) and/or ?q= (words), every matching edit, uncapped."""
    own = _own_takes(request)
    out = []
    s = request.state.scope
    w = scope.where(s, account)
    names = {a["id"]: a["name"] for a in accounts.list_accounts()}
    if since is not None or until is not None or (q or "").strip():
        covers = {p["id"]: p.get("cover_title") or "" for p in prod.list_products()}
        found = jobsearch.filter_jobs(db.list_jobs(100000, product, w), since, until, q, names,
                                      covers)
    else:
        found = db.list_jobs(5000, product, w) if product else db.list_jobs(200, None, w)
    rows = [j for j in found if scope.matches(s, j, account)
            and (own is None or takes.rel(j["video"]) in own)]
    states = posts.upload_states([j["id"] for j in rows])
    for j in rows:
        p = _job_public(j, names, states)
        p["stats"] = _job_stats(j["id"])
        out.append(p)
    return out


@app.get("/api/daybook")
def get_daybook(request: Request, account: str | None = None,
                frm: float = Query(alias="from"), to: float = Query()) -> dict[str, Any]:
    """The dashboard day view: stages now and at `to`, totals, 14 days, per product."""
    if not (math.isfinite(frm) and math.isfinite(to)) or to <= frm or to - frm > 93 * 86400:
        raise errors.http(400, "Pick a range of up to 93 days.", "bad_range")
    return daybook.daybook(frm, to, request.state.scope, account, _own_takes(request))


UploadState = Literal["ready", "shopee", "tiktok", "both"]


@app.get("/api/upload")
def upload_list(request: Request, account: str | None = None,
                state: UploadState | None = None) -> dict[str, Any]:
    """Every ready or reported video, newest first, for the Upload page; each row also
    carries the cover text and the list view's numbers (length, size)."""
    s = request.state.scope
    videos = posts.upload_videos([j for j in db.list_jobs(100000) if scope.matches(s, j, account)],
                                 None, state)
    for v in videos:
        v["stats"] = _job_stats(v["id"])
        cov = _read_cover(v["id"])
        v["cover"] = {"title": cov.get("title"), "tagline": cov.get("tagline")} if cov else None
        v["social"] = social.view(v["id"])
    return {"limits": posts.limits(), "videos": videos,
            "accounts": [a for a in accounts.list_accounts() if scope.sees_account(s, a["id"])]}


@app.post("/api/jobs")
def create_jobs(body: JobCreate, request: Request) -> list[dict[str, Any]]:
    if not body.videos:
        raise errors.http(400, "pick at least one video", "pick_video")
    try:
        tpl.get_overlay(body.template)
    except (KeyError, ValueError) as e:
        raise errors.http(400, f"unknown template {body.template}", "unknown_template",
                          name=body.template) from e
    vids = []
    for v in body.videos:
        try:
            p = takes.resolve(v).resolve()
        except ValueError as e:
            raise errors.http(400, f"video not found in input: {v}", "video_not_found",
                              name=v) from e
        if not p.exists() or not files.visible_path(request.state.scope, p):
            raise errors.http(400, f"video not found in input: {v}", "video_not_found", name=v)
        vids.append(p)
    vids.sort(key=lambda p: p.name.lower())  # queue in shooting order (IMG_6264 before 6265)
    cands =[x for x in (body.products or []) if x.strip()]
    if body.product and body.product.strip():
        cands = [body.product]
    created = []
    if not cands:  # auto-detect: match against the whole library, ask for a link if absent
        lib = [p["id"] for p in prod.list_products()
               if p.get("ref_photo") and Path(p["ref_photo"]).exists()]
        for v in vids:
            created.append(db.insert_job(id=_new_job_id(v), video=str(v), candidates=lib,
                                         template=body.template, status="queued",
                                         account_id=accounts.account_for_path(v)))
        worker.wake()
        return [_job_public(j) for j in created]
    resolved = [_resolve_product(c) for c in cands]
    if len(resolved) == 1 or len(vids) == 0:
        pid, name = resolved[0]
        for v in vids:
            created.append(db.insert_job(id=_new_job_id(v), video=str(v), product_id=pid,
                                         product_name=name, template=body.template,
                                         status="queued",
                                         account_id=accounts.account_for_path(v)))
    else:
        ids = [pid for pid, _ in resolved]
        if None in ids:
            raise errors.http(400, "auto-match needs library products (with photos)",
                              "automatch_needs_photos")
        for v in vids:
            created.append(db.insert_job(id=_new_job_id(v), video=str(v), candidates=ids,
                                         template=body.template, status="queued",
                                         account_id=accounts.account_for_path(v)))
    worker.wake()
    return [_job_public(j) for j in created]


class AccountIn(BaseModel):
    name: str
    folder: str
    studio: str = ""
    shopee_username: str = ""
    tiktok_username: str = ""


class AccountPatch(BaseModel):
    name: str | None = None
    studio: str | None = None
    shopee_username: str | None = None
    tiktok_username: str | None = None
    active: bool | None = None


class JobAccount(BaseModel):
    account_id: str | None = None


@app.get("/api/accounts")
def accounts_list(request: Request) -> list[dict[str, Any]]:
    s = request.state.scope
    return [a for a in accounts.list_accounts() if scope.sees_account(s, a["id"])]


@app.post("/api/accounts")
def accounts_add(body: AccountIn) -> dict[str, Any]:
    try:
        return accounts.create_account(body.name, body.folder, body.studio,
                                       body.shopee_username, body.tiktok_username)
    except ValueError as e:
        raise errors.http(400, e) from e


@app.patch("/api/accounts/{aid}")
def accounts_edit(aid: str, body: AccountPatch) -> dict[str, Any]:
    try:
        return accounts.update_account(aid, **body.model_dump(exclude_unset=True))
    except KeyError as e:
        raise errors.http(404, "account not found", "account_not_found") from e
    except ValueError as e:
        raise errors.http(400, e) from e


@app.put("/api/jobs/{jid}/account")
def job_set_account(jid: str, body: JobAccount, request: Request) -> dict[str, Any]:
    _job_or_404(jid)
    _no_posts(jid)
    s = request.state.scope
    if body.account_id is None and not s.all:
        raise errors.http(400, "That account is not yours", "account_not_yours")
    if body.account_id is not None and accounts.get_account(body.account_id) is None:
        raise errors.http(400, "unknown account", "account_not_found")
    if body.account_id is not None and not s.all and body.account_id not in s.accounts:
        raise errors.http(400, "That account is not yours", "account_not_yours")
    db.update_job(jid, account_id=body.account_id)
    return _job_public(_job_or_404(jid))


@app.get("/api/jobs/{jid}")
def job_detail(jid: str) -> dict[str, Any]:
    j = _job_public(_job_or_404(jid))
    j["download_name"] = filenames.download_name(j)
    d = work_dir() / jid
    s = d / "summary.json"
    if s.exists():
        summ = json.loads(s.read_text(encoding="utf-8"))
        st = summ.get("steps", {})
        j["details"] = {
            "probe": st.get("probe"), "trim": st.get("trim"), "hook": st.get("hook"),
            "edl": st.get("edl"), "render": st.get("render"),
            "transcript": (st.get("transcribe") or {}).get("preview"),
        }
    cov = _read_cover(jid)
    j["cover"] = ({k: cov.get(k) for k in ("title", "tagline", "source", "needs_review", "edited")}
                  if cov else None)
    j["review"] = _read_review(jid)
    return j


def _read_review(jid: str) -> dict[str, Any] | None:
    """Compact cut-review summary from review.json (what was removed/adjusted and why)."""
    p = work_dir() / jid / "review.json"
    if not p.exists():
        return None
    try:
        r = json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
    if not isinstance(r, dict):
        return None
    out = {k: r.get(k) for k in ("status", "note", "removed_sec", "added_sec", "kept_before",
                                 "kept_after")}
    out["applied"] = [{k: a.get(k) for k in ("kind", "action", "text", "reason", "sec")}
                      for a in (r.get("applied") or [])][:20]
    out["unfixed"] = [{"kind": e.get("kind"), "text": e.get("word"), "reason": e.get("fix")}
                      for e in (r.get("edges") or [])
                      if not e.get("applied") and not e.get("removed")][:20]
    out["rejected"] = [{"kind": x.get("kind"), "text": x.get("text"),
                        "reason": x.get("rejected")} for x in (r.get("rejected") or [])
                       if x.get("rejected") != "already removed"][:20]
    return out


def _read_cover(jid: str) -> dict[str, Any] | None:
    p = work_dir() / jid / "cover.json"
    if not p.exists():
        return None
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
    return d if isinstance(d, dict) else None


def _queue_job(jid: str, from_step: str | None, template: str | None = None,
               skip_review: bool = False) -> None:
    worker.queue_job(jid, from_step, template, skip_review)


def _queue_cover(jid: str) -> None:
    _queue_job(jid, "cover")


@app.put("/api/jobs/{jid}/cover")
def edit_cover(jid: str, body: CoverEdit) -> dict[str, Any]:
    j = _job_or_404(jid)
    if j["status"] in ("running", "queued"):
        raise errors.http(409, "job is running or queued", "job_busy")
    cov = _read_cover(jid)
    if cov is None:
        raise errors.http(404, "no cover yet", "no_cover")
    if body.reset:
        cov["edited"] = False
    else:
        tag = (body.tagline or "").strip()
        if not tag:
            raise errors.http(400, "tagline is empty", "tagline_empty")
        cov.update(tagline=tag, edited=True, needs_review=False)
    path = work_dir() / jid / "cover.json"
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(cov, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)
    _queue_cover(jid)
    worker.wake()
    return _job_public(db.get_job(jid))  # type: ignore[arg-type]


@app.patch("/api/jobs/{jid}")
def patch_job(jid: str, body: JobPatch) -> dict[str, Any]:
    _job_or_404(jid)
    db.update_job(jid, chosen_thumb=body.chosen_thumb)
    return _job_public(db.get_job(jid))  # type: ignore[arg-type]


@app.post("/api/jobs/{jid}/rerun")
def rerun_job(jid: str, body: JobRerun) -> dict[str, Any]:
    j = _job_or_404(jid)
    if j["status"] == "running":
        raise errors.http(409, "job is running", "job_running")
    if body.from_step and body.from_step not in worker.STEPS:
        raise HTTPException(400, "unknown step")
    _queue_job(jid, body.from_step, body.template)
    worker.wake()
    return _job_public(db.get_job(jid))  # type: ignore[arg-type]


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def _write_json(path: Path, data: Any) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


@app.delete("/api/jobs/{jid}/fixes/{fid}")
def remove_fix(jid: str, fid: str) -> dict[str, Any]:
    """Take one fix out of the edit and re-run it from the cut."""
    j = _job_or_404(jid)
    if j["status"] == "running":
        raise errors.http(409, "job is running", "job_running")
    path = work_dir() / jid / "fixes.json"
    cur = _read_json(path) or {"notes": [], "items": []}
    items = [i for i in cur.get("items", []) if i["id"] != fid]
    if len(items) == len(cur.get("items", [])):
        raise errors.http(404, "fix not found", "fix_not_found")
    removed = next(i for i in cur.get("items", []) if i["id"] == fid)
    cur["items"] = items
    _write_json(path, cur)
    if removed.get("by") == "timeline":  # the user already saw this cut: no review
        step = {"hook_off": "hook", "caption": "captions"}.get(removed.get("kind"), "edl")
        _queue_job(jid, step, skip_review=step != "captions")
    else:
        _queue_job(jid, "trim")
    worker.wake()
    return {"applied": items, "notes": cur.get("notes", [])}


# ---------- timeline editor ----------

def _timeline_idle(jid: str) -> dict[str, Any]:
    j = _job_or_404(jid)
    if j["status"] in ("queued", "running"):
        raise errors.http(409, "Wait for the current run to finish", "wait_run")
    return j


def _engine(args: list[str]) -> dict[str, Any]:
    try:
        return worker.run_engine_sync(args, timeout=120)
    except Exception as e:  # noqa: BLE001 - RuntimeError, TimeoutExpired, bad JSON
        msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
        raise HTTPException(502, re.sub(r"^\w+(Error|Exception): ", "", msg)[:300]) from e


def _snapshot(path: Path) -> tuple[bytes, int] | None:
    """Bytes and mtime of a file (None when it does not exist), to put it back as it was."""
    return (path.read_bytes(), path.stat().st_mtime_ns) if path.exists() else None


def _put_back(path: Path, snap: tuple[bytes, int] | None) -> None:
    if snap is None:
        path.unlink(missing_ok=True)
        return
    path.write_bytes(snap[0])
    os.utime(path, ns=(snap[1], snap[1]))  # an EDL older than fixes.json counts as stale


def _timeline_run(jid: str, args: list[str]) -> dict[str, Any]:
    """Run a timeline engine command that may change fixes.json and queue the rebuild."""
    fx = work_dir() / jid / "fixes.json"
    before = _snapshot(fx)
    res = _engine(args)
    changed = bool(res.get("changed"))
    if changed:
        try:
            _timeline_idle(jid)  # the engine call is slow: a run may have started meanwhile
        except HTTPException:
            _put_back(fx, before)  # nothing gets queued: leave the edit as it was
            raise
        step = res.get("from_step") or ("hook" if res.get("hook_changed") else "edl")
        # from captions on, the cut and its review are not redone: no marker to leave behind
        _queue_job(jid, step, skip_review=step != "captions")
        worker.wake()
    return {"changed": changed, "job": _job_public(db.get_job(jid))}  # type: ignore[arg-type]


@app.get("/api/jobs/{jid}/timeline-data")
def timeline_data(jid: str) -> dict[str, Any]:
    j = _job_or_404(jid)
    if not (work_dir() / jid / "edl.json").exists():
        raise errors.http(409, "this job has no finished cut yet", "no_cut_yet")
    data = _engine(["timeline-data", "--job", jid])
    data["preview"] = preview_maker.status(jid)
    data["busy"] = j["status"] in ("queued", "running")
    return data


@app.get("/api/jobs/{jid}/cut-parts")
def cut_parts(jid: str) -> dict[str, Any]:
    """What the AI cut out of the take (speech only), for the job page's quick fixes."""
    j = _job_or_404(jid)
    if not (work_dir() / jid / "edl.json").exists():
        raise errors.http(409, "this job has no finished cut yet", "no_cut_yet")
    data = _engine(["cut-parts", "--job", jid])
    data["preview"] = preview_maker.status(jid)
    data["busy"] = j["status"] in ("queued", "running")
    return data


class Verdict(BaseModel):
    src: list[float]
    text: str = ""
    kind: str = ""
    by: str = ""
    origin: Literal["cut", "unsure"]
    verdict: Literal["right", "wrong"]


class VerdictSave(BaseModel):
    items: list[Verdict]


@app.post("/api/jobs/{jid}/verdicts")
def save_verdicts(jid: str, body: VerdictSave, request: Request) -> dict[str, Any]:
    """The reviewer's right / wrong on AI cuts (verdicts.json); nothing is re-rendered."""
    _job_or_404(jid)
    if not 1 <= len(body.items) <= 300:
        raise errors.http(422, "send 1 to 300 verdicts", "bad_verdicts")
    for v in body.items:
        ok = len(v.src) == 2 and all(math.isfinite(x) for x in v.src)
        if not ok or not 0 <= v.src[0] < v.src[1]:
            raise errors.http(422, "each verdict needs a time range", "bad_verdicts")
    f = work_dir() / jid / "verdicts_new.json"
    _write_json(f, {"items": [v.model_dump() for v in body.items]})
    user = getattr(request.state, "user", None) or {}
    return _engine(["verdict-save", "--job", jid, "--json", str(f),
                    "--user", str(user.get("username") or "")])


@app.get("/api/jobs/{jid}/covers/more")
def more_covers_status(jid: str) -> dict[str, Any]:
    _job_or_404(jid)
    return cover_more.status(jid)


@app.post("/api/jobs/{jid}/covers/more")
def more_covers(jid: str) -> dict[str, Any]:
    """Find other covers: adds covers from moments not offered yet, in the background."""
    _job_or_404(jid)
    if not cover_more.start(jid) and cover_more.status(jid)["state"] != "making":
        raise errors.http(409, "Only a finished edit can get more covers", "covers_busy")
    return cover_more.status(jid)


@app.get("/api/jobs/{jid}/preview/status")
def preview_status(jid: str) -> dict[str, Any]:
    _job_or_404(jid)
    return preview_maker.status(jid)


@app.post("/api/jobs/{jid}/preview")
def make_preview(jid: str) -> dict[str, Any]:
    _job_or_404(jid)
    preview_maker.start(jid)
    return preview_maker.status(jid)


@app.get("/api/jobs/{jid}/preview")
def get_preview(jid: str) -> FileResponse:
    _job_or_404(jid)
    if preview_maker.status(jid)["state"] != "ready":
        raise errors.http(404, "no preview yet", "no_preview")
    return FileResponse(_in_media(work_dir() / jid / "preview.mp4"), media_type="video/mp4")


@app.post("/api/jobs/{jid}/timeline")
def save_timeline(jid: str, body: TimelineSave) -> dict[str, Any]:
    keep = _kept_ranges(body.keep)
    caps = _caption_edits(body.captions)
    _timeline_idle(jid)
    kf = work_dir() / jid / "timeline_target.json"
    _write_json(kf, {"keep": keep, "captions": caps})
    args = ["timeline-save", "--job", jid, "--keep-file", str(kf)]
    if body.hook_off:
        args.append("--hook-off")
    return _timeline_run(jid, args)


@app.delete("/api/jobs/{jid}/timeline")
def reset_timeline(jid: str) -> dict[str, Any]:
    _timeline_idle(jid)
    return _timeline_run(jid, ["timeline-reset", "--job", jid])


@app.post("/api/jobs/{jid}/cancel")
def cancel_job(jid: str) -> dict[str, Any]:
    j = _job_or_404(jid)
    if j["status"] == "queued":
        db.update_job(jid, status="canceled")
        worker.set_skip_review(jid, False)  # the timeline save it was for will not run
    elif j["status"] == "running":
        worker.kill(jid)
    return _job_public(db.get_job(jid))  # type: ignore[arg-type]


@app.delete("/api/jobs/{jid}")
def delete_job(jid: str, files: bool = False) -> dict[str, str]:
    j = _job_or_404(jid)
    _no_posts(jid)
    if j["status"] == "running":
        raise errors.http(409, "cancel it first", "cancel_first")
    db.delete_job(jid)
    if files:
        shutil.rmtree(work_dir() / jid, ignore_errors=True)
        for p in [j.get("output"), *(j.get("thumbnails") or [])]:
            if p:
                Path(p).unlink(missing_ok=True)
    return {"deleted": jid}


@app.get("/api/jobs/{jid}/video")
def job_video(jid: str, download: bool = False) -> FileResponse:
    j = _job_or_404(jid)
    if not j.get("output"):
        raise errors.http(404, "no output yet", "no_output")
    p = _in_media(j["output"])
    return FileResponse(p, media_type="video/mp4",
                        filename=p.name if download else None)


def _need_account(j: dict[str, Any]) -> None:
    if not j.get("account_id"):
        raise errors.http(409, "Set an account first", "set_account_first")


def _no_posts(jid: str) -> None:
    if posts.has_posts(jid):
        raise errors.http(409, "Remove its upload reports first", "remove_reports_first")


class PostBody(BaseModel):
    video_url: str = ""
    link_ids: list[str] = []
    ok: bool = True  # False: checked and not fit to post on TikTok, with the reason
    reason: str = ""


def _post_errors(e: Exception) -> HTTPException:
    if isinstance(e, PermissionError):
        return errors.http(403, e)
    if isinstance(e, LookupError):
        return errors.http(409, e)
    return errors.http(400, e)


@app.get("/api/jobs/{jid}/posts")
def job_posts(jid: str) -> dict[str, Any]:
    _job_or_404(jid)
    return posts.get_posts(jid)


@app.put("/api/jobs/{jid}/posts/{platform}")
def job_post_save(jid: str, platform: str, body: PostBody, request: Request) -> dict[str, Any]:
    j = _job_or_404(jid)
    try:
        return posts.save_post(j, platform, body.video_url, body.link_ids, request.state.user,
                               ok=body.ok, reason=body.reason)
    except (ValueError, PermissionError, LookupError) as e:
        raise _post_errors(e) from e


@app.delete("/api/jobs/{jid}/posts/{platform}")
def job_post_delete(jid: str, platform: str, request: Request) -> dict[str, str]:
    _job_or_404(jid)
    try:
        posts.delete_post(jid, platform, request.state.user)
    except PermissionError as e:
        raise _post_errors(e) from e
    return {"deleted": platform}


@app.post("/api/jobs/{jid}/social")
def regenerate_social(jid: str) -> dict[str, bool]:
    """"Buat ulang": new AI captions for both platforms."""
    j = _job_or_404(jid)
    if j["status"] != "done":
        raise errors.http(409, "The edit isn't finished yet", "social_not_done")
    social.request(jid, "ai", list(social.PLATFORMS))
    return {"pending": True}


class SocialCopied(BaseModel):
    platform: Literal["tiktok", "shopee"]
    text: str = Field(max_length=5000)


@app.post("/api/jobs/{jid}/social/copied")
def social_copied(jid: str, body: SocialCopied, request: Request) -> dict[str, bool]:
    """Log what a person copied (and whether they edited the caption first)."""
    j = _job_or_404(jid)
    line = social.log_copy(j, request.state.user, body.platform, body.text)
    return {"edited": line["edited"]}


@app.get("/api/jobs/{jid}/downloads")
def job_downloads(jid: str) -> list[dict[str, Any]]:
    _job_or_404(jid)
    return posts.downloads_of(jid)


@app.post("/api/jobs/{jid}/download")
def prepare_download(jid: str) -> dict[str, str]:
    """Make (or reuse) the one-file download: the chosen cover as the first frames, then
    the edit, named "<product>_<video id>.mp4"."""
    j = _job_or_404(jid)
    _need_account(j)
    if j["status"] != "done":  # a re-run may change the product, cut or cover
        raise errors.http(409, "wait for the edit to finish", "wait_edit")
    if not j.get("output") or not Path(j["output"]).exists():
        raise errors.http(409, "no video yet", "no_video")
    th = j.get("thumbnails") or []
    if not th:
        raise errors.http(409, "no cover yet", "no_cover")
    n = j.get("chosen_thumb") or 0
    cover = _in_media(th[n if 0 <= n < len(th) else 0])
    try:
        downloads.prepare(j, _in_media(j["output"]), cover)
    except (RuntimeError, subprocess.TimeoutExpired) as e:
        raise errors.http(500, f"could not make the download: {e}", "download_failed",
                          error=str(e)) from e
    return {"name": downloads.name(j), "url": f"/api/jobs/{jid}/download-file"}


@app.get("/api/jobs/{jid}/download-file")
def download_file(jid: str, request: Request) -> FileResponse:
    j = _job_or_404(jid)
    _need_account(j)
    p = downloads.file_path(jid)
    if not p.exists():
        raise errors.http(404, "make the download first", "make_download_first")
    # HEAD probes never count, nor the later pieces a phone fetches with Range
    rng = request.headers.get("range", "").replace(" ", "").lower()
    if request.method == "GET" and (not rng or rng.startswith("bytes=0-")):
        posts.record_download(jid, request.state.user["id"], downloads.name(j))
        worker.save_crops_soon(jid)
    return FileResponse(_in_media(p), media_type="video/mp4", filename=downloads.name(j))


@app.post("/api/jobs/{jid}/product")
def set_job_product(jid: str, body: JobProduct) -> dict[str, Any]:
    """Give a job that stopped at "needs_product" its product, then continue the edit."""
    j = _job_or_404(jid)
    _no_posts(jid)
    if j["status"] in ("running", "queued"):
        raise errors.http(409, "job is running or queued", "job_busy")
    guess = ((j.get("match_info") or {}).get("guess") or {}).get("name")
    pid, name = _resolve_product(body.product, fill_name=guess,
                                 fill_photo=work_dir() / jid / "product_seen.jpg")
    if not pid:
        raise errors.http(400, "paste a Shopee product link", "paste_shopee_link")
    p = prod.get(pid) or {}
    worker.set_meta_product(jid, pid, name, p.get("ref_photo"))
    worker.set_skip_review(jid, False)
    db.update_job(jid, product_id=pid, product_name=name, status="queued", step=None,
                  error=None, from_step=None, progress=0, file_name=None,
                  match_info={**(j.get("match_info") or {}), "confirmed": True})
    worker.wake()
    return _job_public(db.get_job(jid))  # type: ignore[arg-type]


@app.post("/api/jobs/{jid}/ready")
def set_ready(jid: str, body: ReadyBody) -> dict[str, Any]:
    """Mark a finished edit ready to upload (or take the mark back)."""
    j = _job_or_404(jid)
    if body.ready and j["status"] != "done":
        raise errors.http(409, "only a finished edit can be marked ready", "only_done_ready")
    db.update_job(jid, ready=time.time() if body.ready else None)
    if body.ready:
        worker.save_crops_soon(jid)
    return _job_public(db.get_job(jid) or j)


@app.post("/api/jobs/{jid}/change-product")
def change_job_product(jid: str, body: JobProduct) -> dict[str, Any]:
    """A finished edit got the wrong product: switch it and redo only what shows the
    product (captions: brand spelling and highlighted words; the video they are burned
    into; the cover title and tagline). The cut, hook and redo-note fixes are kept."""
    j = _job_or_404(jid)
    _no_posts(jid)
    if j["status"] in ("running", "queued"):
        raise errors.http(409, "job is running or queued", "job_busy")
    if j["status"] == "needs_product":
        return set_job_product(jid, body)
    pid, name = _resolve_product(body.product)
    if not pid:
        raise errors.http(400, "pick a product or paste its Shopee link", "pick_product")
    if pid == j.get("product_id"):
        raise errors.http(400, "that is already the product of this edit", "same_product")
    p = prod.get(pid) or {}
    d = work_dir() / jid
    worker.set_meta_product(jid, pid, name, p.get("ref_photo"))
    # The cover title follows the product. An auto-picked tagline is picked again (it was
    # written with the wrong product's name); one the user typed is kept.
    worker.forget_product_search(jid)
    # an old download name belonged to the other product; it downloads as <new stem>_<video id>
    db.update_job(jid, product_id=pid, product_name=name, file_name=None,
                  match_info={**(j.get("match_info") or {}), "confirmed": True})
    _queue_job(jid, "captions" if (d / "edl.json").exists() else None)
    worker.wake()
    return _job_public(db.get_job(jid))  # type: ignore[arg-type]


@app.get("/api/jobs/{jid}/product-seen")
def job_product_seen(jid: str) -> FileResponse:
    _job_or_404(jid)
    return FileResponse(_in_media(work_dir() / jid / "product_seen.jpg"),
                        media_type="image/jpeg", headers={"Cache-Control": "no-cache"})


@app.get("/api/jobs/{jid}/thumb/{n}")
def job_thumb(jid: str, n: int, download: bool = False) -> FileResponse:
    th = _job_or_404(jid).get("thumbnails") or []
    if not 0 <= n < len(th):
        raise HTTPException(404, "no such thumbnail")
    p = _in_media(th[n])
    return FileResponse(p, media_type="image/jpeg", filename=p.name if download else None)


@app.get("/api/jobs/{jid}/frame/{n}")
def job_frame(jid: str, n: int) -> FileResponse:
    """Plain (uncovered) candidate frame n from the job's thumbnails.json."""
    _job_or_404(jid)
    f = work_dir() / jid / "thumbnails.json"
    try:
        items = json.loads(f.read_text(encoding="utf-8"))
        path = items[n]["path"] if 0 <= n < len(items) else None
    except (OSError, ValueError, KeyError, TypeError):
        path = None
    if not path:
        raise HTTPException(404, "no such frame")
    return FileResponse(_in_media(path), media_type="image/jpeg")


@app.get("/api/covers/{template}/{path:path}")
def cover_template_file(template: str, path: str) -> FileResponse:
    """Read-only cover template assets (engine/autoeditaff/covers/<template>/)."""
    covers = (ENGINE_DIR / "autoeditaff" / "covers").resolve()
    root = (covers / template).resolve()
    p = (root / (path or "index.html")).resolve()
    if root.parent != covers or not p.is_relative_to(root) or not p.is_file():
        raise HTTPException(404, "file not found")
    return FileResponse(p, headers={"Cache-Control": "no-cache"})


@app.get("/api/jobs/{jid}/log", response_class=PlainTextResponse)
def job_log(jid: str) -> str:
    _job_or_404(jid)
    p = work_dir() / jid / "dashboard.log"
    if not p.exists():
        return ""
    return "\n".join(p.read_text(encoding="utf-8", errors="replace").splitlines()[-60:])


@app.get("/api/jobs/{jid}/timeline")
def job_timeline(jid: str) -> dict[str, Any]:
    """Steps of the last run with their times, plus the full engine log (capped)."""
    j = _job_or_404(jid)
    p = work_dir() / jid / "dashboard.log"
    text = p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""
    steps = worker.parse_log(text)
    if j["status"] != "running":  # a step that started but never finished stopped the run
        for s in steps:
            if s["status"] == "running":
                s["status"] = "failed" if j["status"] == "failed" else "stopped"
    lines = text.splitlines()
    return {"steps": steps, "log": "\n".join(lines[-400:]), "truncated": len(lines) > 400}


# ---------- input videos ----------

def _own_takes(request: Request) -> set[str] | None:
    """Talent see only the takes they uploaded; everyone else sees all (None)."""
    user = request.state.user
    return users.takes_of(user["id"]) if user["role"] == "talent" else None


@app.get("/api/inputs")
def list_inputs(request: Request, account: str | None = None) -> list[dict[str, Any]]:
    """Takes the user may see; ?account= narrows like the job lists (all / none / an id)."""
    own = _own_takes(request)
    s = request.state.scope
    return [t for t in takes.list_takes() if scope.matches(s, t, account)
            and (own is None or t["name"] in own)]


@app.post("/api/inputs")
def upload_inputs(request: Request, files: list[UploadFile] = File(...),
                  account_id: str | None = Form(None)) -> list[str]:
    acc = None
    s = request.state.scope
    if account_id:
        if not s.all and account_id not in s.accounts:
            raise errors.http(400, "That account is not yours", "account_not_yours")
        acc = accounts.get_account(account_id)
        if acc is None or not acc["active"]:
            raise errors.http(400, "Unknown or inactive account", "account_inactive")
    elif request.state.user["role"] in ("talent", "uploader"):
        raise errors.http(400, "Pick an account", "pick_account")
    folder = input_dir()
    if acc:
        folder = takes.folder_dir(acc["folder"])
        folder.mkdir(parents=True, exist_ok=True)
    names = []
    for f in files:  # record each take as soon as it is saved: a later bad file must not orphan it
        name = takes.rel(_save_upload(f, folder, VIDEO_EXT))
        users.record_take(name, request.state.user["id"])
        names.append(name)
    return names


class TakesSkip(BaseModel):
    names: list[str]
    skip: bool = True


@app.post("/api/inputs/skip")
def skip_inputs(body: TakesSkip, request: Request) -> dict[str, int]:
    """Take takes off the to-edit queue without editing them, or put them back."""
    for n in body.names:
        try:
            p = takes.resolve(n)
        except ValueError as e:
            raise errors.http(400, e) from e
        if not files.visible_path(request.state.scope, p):
            raise errors.http(404, f"video not found in input: {n}", "video_not_found", name=n)
    return {"changed": takes.set_skipped(body.names, body.skip)}


@app.delete("/api/inputs/{name:path}")
def delete_input(name: str, request: Request) -> dict[str, str]:
    try:
        p = takes.resolve(name)
    except ValueError as e:
        raise errors.http(400, e) from e
    if not files.visible_path(request.state.scope, p):
        raise errors.http(404, f"video not found in input: {name}", "video_not_found", name=name)
    p.unlink(missing_ok=True)
    return {"deleted": takes.rel(p)}


# ---------- products ----------

class ProductCreate(BaseModel):
    url: str
    name: str | None = None


class ProductPatch(BaseModel):
    name: str | None = None
    cover_title: str | None = None
    file_name: str | None = None  # the download name's stem; "" = from the product name


def _norm_text(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(ch for ch in text if not unicodedata.combining(ch)).lower()
    text = re.sub(r"['’‘`]", "", text)  # "L'Oréal" -> "loreal", as shoppers type it
    return re.sub(r"[^\w%]+", " ", text).strip()


def _hit(p: dict[str, Any]) -> dict[str, Any]:
    links = p.get("links") or []
    # The Chrome helper shows this Shopee CDN photo in its pickers (it can't load the app's own).
    image = next((lk["image"] for lk in links if lk.get("image")), None)
    return {"id": p["id"], "name": p.get("name") or "", "cover_title": p.get("cover_title"),
            "title": (p.get("title") or "")[:140], "has_photo": _has_photo(p),
            "image": image, "links": len(links)}


@app.get("/api/products/search")
def search_products(q: str = "", limit: int = 20) -> list[dict[str, Any]]:
    """Products whose name, cover title, Shopee title or id contain every word typed
    (accents and case ignored). Name matches first. Needs 2 characters or more."""
    words = _norm_text(q).split()
    if len("".join(words)) < 2:
        return []
    ranked: list[tuple[int, str, dict[str, Any]]] = []
    for p in prod.list_products():
        name = _norm_text(p.get("name") or "")
        links = " ".join(f"{lk.get('item_id') or ''} {_norm_text(lk.get('seller') or '')}"
                         for lk in p.get("links") or [])
        hay = " ".join([name, _norm_text(p.get("cover_title") or ""),
                        _norm_text(p.get("title") or ""), str(p["id"]), links])
        if not all(w in hay for w in words):
            continue
        rank = 0 if name.startswith(words[0]) else 1 if all(w in name for w in words) else 2
        ranked.append((rank, name, p))
    ranked.sort(key=lambda r: (r[0], r[1]))
    return [_hit(p) for _, _, p in ranked[:max(1, min(limit, 50))]]


@app.get("/api/products/recent")
def recent_products(request: Request, limit: int = 5) -> list[dict[str, Any]]:
    """Products of the most recent edits (newest first), shown before the user types."""
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for j in db.list_jobs(500, None, scope.where(request.state.scope)):
        pid = j.get("product_id")
        if not pid or pid in seen:
            continue
        seen.add(pid)
        p = prod.get(pid)
        if p:
            out.append(_hit(p))
        if len(out) >= limit:
            break
    return out


@app.get("/api/products")
def list_products(request: Request, account: str | None = None) -> list[dict[str, Any]]:
    s = request.state.scope
    out = []
    done = db.done_counts(scope.where(s, account))
    stats = posts.link_stats(s, account)
    for p in prod.list_products():
        p = posts.with_link_stats(p, stats)
        p["has_photo"] = _has_photo(p)
        p["incomplete"] = not p.get("name") or not p["has_photo"]
        p["n_done"] = done.get(p["id"], 0)
        p["file_stem"] = filenames.product_stem(p, None)
        p.pop("ref_photo", None)
        out.append(p)
    return out


class ProductImport(BaseModel):
    urls: list[str]


@app.get("/api/product-imports")
def product_imports() -> list[dict[str, Any]]:
    return imports.items()


@app.post("/api/product-imports")
def add_product_imports(body: ProductImport) -> list[dict[str, Any]]:
    """Queue Shopee links; they are added one by one in the background."""
    return imports.add(body.urls)


@app.delete("/api/product-imports")
def clear_product_imports() -> list[dict[str, Any]]:
    return imports.clear()


class ShopeePage(BaseModel):
    item_id: str
    shop_id: str | None = None
    title: str | None = None
    image: str | None = None
    stats: dict[str, Any] = {}  # numbers the page and item/get gave (Update data, the panel)
    captured_at: float | None = None  # unix seconds they were read


class ShopeeFail(BaseModel):
    item_id: str
    reason: str | None = None


class ShopeeStatus(BaseModel):
    state: str
    message: str | None = None
    version: str | None = None


@app.get("/api/events")
def get_events(request: Request, after: int | None = None) -> dict[str, Any]:
    """Finished background tasks for the pop-ups. Call without `after` to get where to
    start, then with the last id seen."""
    return events.since(after, request.state.scope)


@app.get("/api/activity")
def activity(request: Request) -> dict[str, Any]:
    """What is going on right now, for the top bar: the edit being made, the queue, redo
    product links being added, cover titles being written."""
    running, queued = [], 0
    s = request.state.scope
    for j in db.list_jobs(1000):
        if not scope.sees_job(s, j):
            continue
        if j["status"] == "running":
            running.append({"id": j["id"], "video": Path(j["video"]).stem,
                            "product": j.get("product_name"), "step": j.get("step"),
                            "progress": j.get("progress") or 0, "started": j.get("started")})
        elif j["status"] == "queued":
            queued += 1
    imp = [i for i in imports.items() if i["state"] in ("waiting", "adding")]
    tit = [i for i in title_queue.items() if i["state"] in ("waiting", "working")]
    return {"running": running, "queued": queued,
            "imports": len(imp), "titles": len(tit), "parallel": worker.parallel_jobs()}


@app.get("/api/events/recent")
def recent_events(request: Request, limit: int = 30) -> list[dict[str, Any]]:
    """The bell's list, newest first."""
    return events.recent(limit, request.state.scope)


@app.post("/api/events/test")
def test_event() -> dict[str, Any]:
    """Settings > Notifications > Send a test."""
    events.emit("success", "Test notification", "Pop-ups are working.", "/settings", "test")
    return {"ok": True}


@app.get("/api/shopee/pending")
def shopee_pending() -> dict[str, Any]:
    """For the Chrome extension: the next product page to read (name/photo missing), and the
    offer pages the dashboard asked to read (`offers`, item ids). An item's offer waits for its
    product page, and offers ready go before the next page: page 1, offer 1, page 2, offer 2."""
    ready = offers.hand_out(hold=shopee_ext.page_waiting)
    return {**shopee_ext.pending(lease=not ready), "offers": ready}


@app.post("/api/shopee/product")
def shopee_product(body: ShopeePage) -> dict[str, Any]:
    """For the Chrome extension: name and photo read from a Shopee product page."""
    if not re.fullmatch(r"\d{3,20}", body.item_id.strip()):
        raise HTTPException(400, "not a Shopee item id")
    args = ["product-page", body.item_id.strip()]
    for flag, v in (("--shop", body.shop_id), ("--title", body.title), ("--image", body.image)):
        if v and str(v).strip():
            args += [flag, str(v).strip()]
    try:
        entry = worker.run_engine_sync(args, timeout=240)
    except Exception as e:  # noqa: BLE001
        msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
        msg = re.sub(r"^\w+(Error|Exception): ", "", msg)[:300]
        shopee_ext.done(body.item_id, None, msg)
        raise HTTPException(400, msg) from e
    shopee_ext.done(body.item_id, entry)
    try:  # the seller link's own photo, title and numbers, for the link tables
        with prod.db() as c:
            afstore.save_item_image(c, body.item_id.strip(), body.image)
            afstore.save_item_title(c, body.item_id.strip(), body.title)
            if body.stats:
                afstore.save_item_stats(c, body.item_id.strip(), body.stats,
                                        at=min(body.captured_at or time.time(), time.time()))
    except sqlite3.Error:
        pass
    name = str(entry.get("name") or entry.get("id"))[:120]
    # what this page gave: one product has many seller links, so its name alone would make
    # every notification of an Update data run look the same
    title = " ".join((body.title or "").split())[:160] or None
    stats = {k: body.stats[k] for k in ("price", "sold_month", "sold_total", "rating")
             if isinstance(body.stats.get(k), int | float)}
    facts = [f"Rp{stats['price']:,.0f}" if "price" in stats else "",
             f"{stats['sold_month']:,.0f} sold/mo" if "sold_month" in stats else "",
             f"{stats['sold_total']:,.0f} sold" if "sold_total" in stats else "",
             f"★ {stats['rating']:.1f}" if "rating" in stats else ""]
    text = " — ".join(x for x in (title or name, " · ".join(f for f in facts if f)) if x)
    events.emit("warning" if entry.get("incomplete") else "success", "Product details read",
                text, f"/products/{entry['id']}" if entry.get("id") else "/products",
                "product_read",
                {"name": name, "incomplete": bool(entry.get("incomplete")), "title": title,
                 "item_id": body.item_id.strip(), "stats": stats})
    return {"id": entry.get("id"), "name": entry.get("name"),
            "incomplete": bool(entry.get("incomplete")), "note": entry.get("note")}


class KnownBody(BaseModel):
    item_ids: list[str]


class SaveItem(BaseModel):
    item_id: str
    shop_id: str
    name: str = ""
    image: str = ""
    seller: str = ""
    stats: dict[str, Any] = {}
    target: Literal["existing", "new", "group"] = "new"
    group: str | None = None  # target "group": the items with this key become one new product
    product_id: str | None = None
    captured_at: float | None = None  # unix seconds the numbers were read (extension clock)


class SaveBody(BaseModel):
    items: list[SaveItem]


@app.post("/api/shopee/known")
def shopee_known(body: KnownBody) -> dict[str, Any]:
    """For the Chrome helper: which of these Shopee items are already on a product."""
    if not all(re.fullmatch(r"\d{3,20}", i) for i in body.item_ids):
        raise HTTPException(400, "not a Shopee item id")
    return research.known(body.item_ids)


@app.post("/api/shopee/save")
def shopee_save(body: SaveBody) -> dict[str, Any]:
    """For the Chrome helper: save researched items (numbers, seller) onto products."""
    for it in body.items:
        if not re.fullmatch(r"\d{3,20}", it.item_id) or not re.fullmatch(r"\d{1,20}", it.shop_id):
            raise HTTPException(400, "not a Shopee item or shop id")
    return {"results": research.save([it.model_dump() for it in body.items])}


@app.get("/api/shopee/saves")
def shopee_saves() -> list[dict[str, Any]]:
    return research.saves()


@app.post("/api/shopee/fail")
def shopee_fail(body: ShopeeFail) -> dict[str, Any]:
    """For the Chrome extension: a product page gave no data."""
    if not re.fullmatch(r"\d{3,20}", body.item_id.strip()):
        raise HTTPException(400, "not a Shopee item id")
    shopee_ext.done(body.item_id, None, (body.reason or "no data on the page")[:300])
    return shopee_ext.status()


@app.post("/api/shopee/status")
def shopee_heartbeat(body: ShopeeStatus) -> dict[str, Any]:
    shopee_ext.heartbeat(body.state, body.message, body.version)
    return {"ok": True}


@app.get("/api/shopee/status")
def shopee_status() -> dict[str, Any]:
    return {**shopee_ext.status(), "ext_dir": str(REPO_ROOT / "extension"),
            "offers": offers.progress()}


class OffersAsk(BaseModel):
    product_ids: list[str] | None = None  # None: every link missing sales numbers or commission


class OfferResult(BaseModel):
    item_id: str
    stats: dict[str, Any] | None = None  # creators, commission, commission_pct, no_offer
    seller: str | None = None
    captured_at: float | None = None
    error: str | None = None  # no data on the page


class OffersStop(BaseModel):
    item_ids: list[str] | None = None


@app.post("/api/shopee/offers")
def shopee_offers(body: OffersAsk) -> dict[str, Any]:
    """Dashboard's Update data (Products): the Chrome helper reads the product pages (sales,
    price, rating, photo) and the affiliate offer pages (commission, creators) of saved Shopee
    links: every link of the picked products, or with none picked the links still missing
    sales numbers (product page) or a commission (offer page)."""
    want = set(body.product_ids) if body.product_ids is not None else None
    links = [lk for p in prod.list_products() if want is None or p["id"] in want
             for lk in p["links"] if lk["platform"] == "shopee" and lk["active"]]
    if want is None:
        links = [lk for lk in links if offers.needs_sales(lk)]
    ready = _openable(links)
    pages = shopee_ext.refresh(ready)
    return {**offers.request(body.product_ids), "pages": pages, "no_ids": len(links) - len(ready)}


@app.post("/api/shopee/offer")
def shopee_offer(body: OfferResult) -> dict[str, Any]:
    """For the Chrome helper: one offer page read for the dashboard's list."""
    if not re.fullmatch(r"\d{3,20}", body.item_id.strip()):
        raise HTTPException(400, "not a Shopee item id")
    err = (body.error or "").strip()[:300] or None
    return offers.result(body.item_id.strip(), None if err else body.stats, body.seller,
                         body.captured_at, err)


@app.post("/api/shopee/offers/stop")
def shopee_offers_stop(body: OffersStop) -> dict[str, Any]:
    """For the Chrome helper's Stop, and the dashboard: stop handing these offers out."""
    return offers.stop(body.item_ids)


@app.post("/api/shopee/retry")
def shopee_retry() -> dict[str, Any]:
    shopee_ext.retry_all()
    return shopee_ext.status()


def _with_stats(p: dict[str, Any] | None, request: Request) -> dict[str, Any]:
    """A product answer whose links carry their posted-video counts (one stats query)."""
    return posts.with_link_stats(p or {}, posts.link_stats(request.state.scope))


@app.post("/api/products")
def add_product(body: ProductCreate, request: Request) -> dict[str, Any]:
    args = ["product", body.url.strip()]
    if body.name and body.name.strip():
        args += ["--name", body.name.strip()]
    try:
        return _with_stats(worker.run_engine_sync(args), request)
    except Exception as e:  # noqa: BLE001
        raise errors.http(400, f"could not add product: {e}", "product_add_failed",
                          error=str(e)) from e


@app.patch("/api/products/{pid}")
def patch_product(pid: str, body: ProductPatch, request: Request) -> dict[str, Any]:
    p = prod.get(pid) or {}
    if not p:
        raise errors.http(404, "product not found", "product_not_found")
    if body.name is not None:
        p["name"] = body.name.strip()
    if body.cover_title is not None:
        title = body.cover_title.strip()
        if not 1 <= len(title) <= 60:
            raise errors.http(400, "cover_title must be 1-60 characters", "cover_title_length")
        p["cover_title"] = title
        p["cover_title_source"] = "user"
    if body.file_name is not None:
        p["file_name"] = filenames.fold(body.file_name)
    return _with_stats(prod.save(p), request)


class TitleQueue(BaseModel):
    ids: list[str]


@app.get("/api/title-suggestions")
def title_suggestions() -> list[dict[str, Any]]:
    return title_queue.items()


@app.post("/api/title-suggestions")
def add_title_suggestions(body: TitleQueue) -> list[dict[str, Any]]:
    """Suggest cover titles for these products in the background, one at a time."""
    known = {p["id"] for p in prod.list_products()}
    return title_queue.add([i for i in body.ids if i in known])


@app.delete("/api/title-suggestions/{pid}")
def done_title_suggestion(pid: str) -> list[dict[str, Any]]:
    return title_queue.remove(pid)


@app.delete("/api/title-suggestions")
def clear_title_suggestions() -> list[dict[str, Any]]:
    return title_queue.clear()


@app.post("/api/products/{pid}/suggest-title")
def suggest_title(pid: str) -> dict[str, Any]:
    """Cover title options (the LLM writes them from what the product is; checked to fit
    the cover frame in 2 lines). Not saved; the page fills the field."""
    if not prod.get(pid):
        raise errors.http(404, "product not found", "product_not_found")
    try:
        return worker.run_engine_sync(["title", pid], timeout=120)
    except Exception as e:  # noqa: BLE001
        raise errors.http(502, f"could not suggest a title: {e}", "title_suggest_failed",
                          error=str(e)) from e


class LinkRefresh(BaseModel):
    link_ids: list[str] | None = None  # none: every active Shopee link of the product


@app.post("/api/products/{pid}/refresh-links")
def refresh_links(pid: str, body: LinkRefresh) -> dict[str, Any]:
    """Update data: the Chrome helper opens these links' Shopee pages again (price, sold, rating,
    photo) and reads their offer pages (commission, creators). Links without a Shopee shop and
    item id cannot be opened and are counted apart."""
    p = prod.get(pid)
    if not p or p.get("id") != pid:
        raise errors.http(404, "product not found", "product_not_found")
    want = set(body.link_ids) if body.link_ids is not None else None
    links = [lk for lk in p.get("links", []) if lk["platform"] == "shopee" and lk["active"]
             and (want is None or lk["id"] in want)]
    ready = _openable(links)
    queued = shopee_ext.refresh(ready)
    offers.request([pid])
    return {"queued": queued, "no_ids": len(links) - len(ready)}


def _openable(links: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The Shopee links whose product page can be opened: ids stored, or else read from a full
    product address."""
    ready = []
    for lk in links:
        ids = afstore.shopee_ids_in_url(lk.get("url"))
        shop = lk.get("shop_id") or (ids[0] if ids and ids[1] == (lk.get("item_id") or ids[1])
                                     else None)
        item = lk.get("item_id") or (ids[1] if ids else None)
        if shop and item:
            ready.append({**lk, "shop_id": shop, "item_id": item})
    return ready


@app.post("/api/products/{pid}/rerender-covers")
def rerender_covers(pid: str, request: Request) -> dict[str, int]:
    """Re-render the covers of this product's finished videos (after a new cover title). Videos
    with an upload report keep theirs: that cover is already out on Shopee/TikTok."""
    if not prod.get(pid):
        raise errors.http(404, "product not found", "product_not_found")
    done = []
    for j in db.list_jobs(100000, pid, scope.where(request.state.scope)):
        wd = work_dir() / j["id"]
        if (j.get("product_id") == pid and j["status"] == "done"
                and ((wd / "cover.json").exists() or (wd / "thumbnails.json").exists())):
            done.append(j["id"])
    states = posts.upload_states(done)
    todo = [jid for jid in done if states[jid] == "ready"]
    for jid in todo:
        _queue_cover(jid)
    if todo:
        worker.wake()
    return {"queued": len(todo), "posted": len(done) - len(todo)}


def _reports(n: int) -> str:
    return f"{n} upload report{'' if n == 1 else 's'}"


@app.delete("/api/products/{pid}")
def delete_product(pid: str) -> dict[str, str]:
    """Refused while upload reports carry any of its links: the reports keep their record."""
    with prod.db() as c:
        c.execute("BEGIN IMMEDIATE")  # no report can take one of its links meanwhile
        ids = [r["id"] for r in c.execute("SELECT id FROM product_links WHERE product_id=?",
                                          (pid,))]
        if n := posts.reports_carrying(c, ids):
            raise errors.http(409, f"Its links are on {_reports(n)}; turn them off instead",
                              "product_links_reported", n=n)
        afstore.delete_product(c, pid)
    return {"deleted": pid}


# ---------- product links ----------

class LinkCreate(BaseModel):
    url: str
    seller: str | None = None


class LinkPatch(BaseModel):
    seller: str | None = None
    active: bool | None = None


class LinkMove(BaseModel):
    product_id: str


ALREADY_ON = re.compile(r"this link is already on .+ \(\w+\)$")


@app.post("/api/products/{pid}/links")
def add_link(pid: str, body: LinkCreate, request: Request) -> dict[str, Any]:
    """A Shopee link is read by the engine (name, photo, item id) and added to this product;
    a TikTok link is stored as pasted."""
    url = body.url.strip()
    platform = afstore.platform_of(url)
    if platform is None:
        raise errors.http(400, "paste a Shopee or TikTok link", "paste_link")
    if (prod.get(pid) or {}).get("id") != pid:  # an old item id is not a product id here
        raise errors.http(404, "product not found", "product_not_found")
    seller = (body.seller or "").strip()[:120] or None
    if platform == "tiktok":
        with prod.db() as c:
            try:
                afstore.add_link(c, pid, url, seller=seller)
            except afstore.LinkExists as e:  # pragma: no cover - TikTok links carry no item
                raise HTTPException(409, str(e)) from e
        return _with_stats(prod.get(pid), request)
    try:
        worker.run_engine_sync(["product", url, "--to", pid], timeout=240)
    except Exception as e:  # noqa: BLE001
        msg = str(e).strip().splitlines()[-1] if str(e).strip() else "failed"
        msg = re.sub(r"^\w+(Error|Exception): ", "", msg)[:300]
        if ALREADY_ON.match(msg):
            raise HTTPException(409, msg) from e
        raise errors.http(400, f"could not read the link: {msg}", "link_read_failed",
                          error=msg) from e
    if seller:
        with prod.db() as c:
            for lk in (afstore.get_product(c, pid) or {}).get("links", []):
                if lk["url"] == url and not lk.get("seller"):
                    afstore.update_link(c, lk["id"], seller=seller)
    return _with_stats(prod.get(pid), request)


def _link_or_404(c: Any, lid: str) -> dict[str, Any]:
    lk = afstore.get_link(c, lid)
    if not lk:
        raise errors.http(404, "link not found", "link_not_found")
    return lk


@app.get("/api/sellers")
def sellers_stats(request: Request, account: str | None = None) -> dict[str, Any]:
    """Distinct posted videos per seller and per seller x product."""
    return {"sellers": sellers.seller_videos(request.state.scope, account)}


@app.get("/api/links/{lid}/videos")
def link_videos(lid: str, request: Request, account: str | None = None) -> list[dict[str, Any]]:
    """The posted videos that carry this seller link (any product's video)."""
    with prod.db() as c:
        _link_or_404(c, lid)
    return posts.videos_for_link(lid, request.state.scope, account)


@app.patch("/api/links/{lid}")
def patch_link(lid: str, body: LinkPatch, request: Request) -> dict[str, Any]:
    with prod.db() as c:
        _link_or_404(c, lid)
        f: dict[str, Any] = {}
        if body.seller is not None:
            f["seller"] = body.seller.strip()[:120] or None
        if body.active is not None:
            f["active"] = body.active
        lk = afstore.update_link(c, lid, **f)
    return {**lk, **posts.stats_fields(posts.link_stats(request.state.scope).get(lid, {}))}


@app.post("/api/links/{lid}/move")
def move_link(lid: str, body: LinkMove, request: Request) -> dict[str, Any]:
    """A link filed under the wrong product moves to another one; it keeps its id."""
    with prod.db() as c:
        lk = _link_or_404(c, lid)
        if not afstore.get_product(c, body.product_id):
            raise errors.http(404, "product not found", "product_not_found")
        if lk["product_id"] == body.product_id:
            raise errors.http(400, "the link is already on that product", "link_already_there")
        afstore.move_link(c, lid, body.product_id)
        return _with_stats(afstore.get_product(c, body.product_id), request)


@app.delete("/api/links/{lid}")
def delete_link(lid: str) -> dict[str, str]:
    """Refused while upload reports carry the link: turning it off keeps their record."""
    with prod.db() as c:
        c.execute("BEGIN IMMEDIATE")  # no report can take the link meanwhile
        _link_or_404(c, lid)
        if n := posts.reports_carrying(c, [lid]):
            raise errors.http(409, f"This link is on {_reports(n)}; turn it off instead",
                              "link_reported", n=n)
        afstore.delete_link(c, lid)
    return {"deleted": lid}


# ---------- Riset produk (owner) and link tasks ----------

@app.get("/api/research/links")
def research_links_list(request: Request, account: str | None = None) -> list[dict[str, Any]]:
    """Every seller link with its numbers, the reading before, videos and open task (owner)."""
    return research_links.rows(request.state.scope, account)


class TasksIn(BaseModel):
    link_ids: list[str]
    target: int
    account_id: str | None = None
    note: str | None = None


class TaskPatch(BaseModel):
    target: int | None = None
    note: str | None = None


@app.get("/api/tasks")
def list_tasks(request: Request, account: str | None = None, done: bool = False
               ) -> list[dict[str, Any]]:
    owner = request.state.user["role"] == "owner"
    return tasks.listing(request.state.scope, account, done=done, owner=owner)


@app.post("/api/tasks")
def make_tasks(body: TasksIn, request: Request) -> list[dict[str, Any]]:
    try:
        return tasks.make(body.link_ids, body.target, body.account_id, body.note,
                          request.state.user["id"])
    except ValueError as e:
        raise errors.http(400, e) from e


@app.patch("/api/tasks/{tid}")
def patch_task(tid: str, body: TaskPatch) -> dict[str, Any]:
    try:
        return tasks.update(tid, body.target, body.note)
    except LookupError as e:
        raise errors.http(404, e) from e
    except ValueError as e:
        raise errors.http(400, e) from e


@app.delete("/api/tasks/{tid}")
def delete_task(tid: str) -> dict[str, str]:
    try:
        tasks.delete(tid)
    except LookupError as e:
        raise errors.http(404, e) from e
    return {"deleted": tid}


# ---------- Komisi (owner): Shopee commission reports ----------

class SourceIn(BaseModel):
    name: str


@app.get("/api/commission/sources")
def commission_sources() -> list[dict[str, Any]]:
    return commission.list_sources()


@app.post("/api/commission/sources")
def commission_create_source(body: SourceIn) -> dict[str, Any]:
    try:
        return commission.create_source(body.name)
    except ValueError as e:
        raise errors.http(400, e) from e


@app.patch("/api/commission/sources/{sid}")
def commission_rename_source(sid: str, body: SourceIn) -> dict[str, Any]:
    try:
        return commission.rename_source(sid, body.name)
    except LookupError as e:
        raise errors.http(404, e) from e
    except ValueError as e:
        raise errors.http(400, e) from e


@app.delete("/api/commission/sources/{sid}")
def commission_delete_source(sid: str) -> dict[str, str]:
    try:
        commission.delete_source(sid)
    except LookupError as e:
        raise errors.http(404, e) from e
    return {"deleted": sid}


@app.post("/api/commission/upload")
def commission_upload(request: Request, file: UploadFile = File(...),
                      target: str = Form(...)) -> dict[str, Any]:
    name = file.filename or "report.csv"
    if Path(name).suffix.lower() != ".csv":
        raise errors.http(400, f"{name}: unsupported file type", "unsupported_file", name=name)
    kind, _, arg = target.partition(":")
    if target != "peek" and kind not in ("account", "source", "new"):
        raise errors.http(400, f"bad target: {target}")
    try:
        lines = commission.parse_report(file.file.read())
    except commission.ReportError as e:
        raise errors.http(400, e) from e
    now = time.time()
    try:
        if target == "peek":
            sid = "peek"
            commission.set_peek(request.state.user["id"], name, lines, now)
            done = {"new": len(lines), "updated": 0, "same": 0}
        else:
            if kind == "account":
                sid = commission.source_for_account(arg)["id"]
            elif kind == "source":
                sid = arg
                if not any(s["id"] == sid for s in commission.list_sources()):
                    raise commission._not_found(sid)
            else:
                sid = commission.create_source(arg)["id"]
            done = commission.save_lines(sid, lines, now)
    except LookupError as e:
        raise errors.http(404, e) from e
    except ValueError as e:
        raise errors.http(400, e) from e
    times = sorted(x["order_time"] for x in lines if x["order_time"])
    return {"source": sid, **done, "lines": len(lines),
            "first": times[0] if times else None, "last": times[-1] if times else None}


def _local(epoch: int | None) -> str | None:
    return None if epoch is None else time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(epoch))


def _covers(lines: list[dict[str, Any]], a: int, b: int) -> bool:
    """True when the lines hold at least one order on every local day from a to b."""
    have = {x["order_time"][:10] for x in lines}
    d = date.fromisoformat(time.strftime("%Y-%m-%d", time.localtime(a)))
    last = time.strftime("%Y-%m-%d", time.localtime(b))
    while d.isoformat() <= last:
        if d.isoformat() not in have:
            return False
        d += timedelta(days=1)
    return True


@app.get("/api/commission/summary")
def commission_summary(
    request: Request, source: str, since: int | None = None, until: int | None = None,
    shop_id: str | None = None, l1: str | None = None, l2: str | None = None,
    status: str | None = None, offer: str | None = None, buyer: str | None = None,
    pct_min: float | None = None, pct_max: float | None = None,
    pct_lt: float | None = None, channel: str | None = None, mine: int = 0, unit: str | None = None,
) -> dict[str, Any]:
    account_ids: set[str] = set()
    head: dict[str, Any]
    a, b = _local(since), _local(None if until is None else until - 1)  # until is exclusive
    span = until - since if since is not None and until is not None and until > since else 0
    has_prev = span > 0
    # one window is enough: the previous period of the same length through the range's end
    lo = _local(since - span) if since is not None and has_prev else a
    hi = _local(until)
    if source == "peek":
        got = commission.get_peek(request.state.user["id"], time.time())
        if got is None:
            raise errors.http(404, "The quick look expired", "commission_peek_gone")
        everything = [x for x in got[1]
                      if (not lo or x["order_time"] >= lo) and (not hi or x["order_time"] < hi)]
        times = sorted(x["order_time"] for x in got[1] if x["order_time"])
        first, last = (times[0], times[-1]) if times else (None, None)
        head = {"id": "peek", "name": got[0], "account_id": None, "matched": False}
    elif source == "all":
        everything = commission.load_lines("all", lo, hi, raw=False)
        first, last = commission.source_span("all")
        account_ids = {s["account_id"] for s in commission.list_sources()
                       if s["account_id"] and s["lines"]}
        head = {"id": "all", "name": "all", "account_id": None, "matched": True}
    else:
        src = next((s for s in commission.list_sources() if s["id"] == source), None)
        if src is None:
            raise errors.http(404, commission._not_found(source))
        everything = commission.load_lines(source, lo, hi, raw=False)
        first, last = src["first"], src["last"]
        if src["account_id"]:
            account_ids = {src["account_id"]}
        head = {"id": src["id"], "name": src["name"], "account_id": src["account_id"],
                "matched": bool(src["account_id"])}
    head.update(first=first, last=last)

    def within(lo_: str | None, hi_: str | None) -> list[dict[str, Any]]:
        return [x for x in everything
                if (not lo_ or x["order_time"] >= lo_) and (not hi_ or x["order_time"] < hi_)]

    prev_lines: list[dict[str, Any]] | None = None
    covered = False
    if since is not None and has_prev:
        prev_lines = within(_local(since - span), _local(since))
        covered = _covers(prev_lines, since - span, since - 1)
    matched = head["matched"]
    match = (commission.match_for({x["item_id"] for x in everything}, account_ids)
             if matched else None)
    f = commission.Filters(since=a, until=b, shop_id=shop_id, l1=l1, l2=l2, status=status,
                           offer=offer, buyer=buyer, pct_min=pct_min, pct_max=pct_max,
                           pct_lt=pct_lt,
                           channel=channel, mine=bool(mine) and matched)
    out = commission.summarize(within(a, hi), f, match, prev_lines, covered, unit)
    return {**out, "source": head, "range": {"since": a, "until": b}}


@app.get("/api/products/{pid}/photo")
def product_photo(pid: str) -> FileResponse:
    p = prod.get(pid)
    if not p or not p.get("ref_photo"):
        raise HTTPException(404, "no photo")
    return FileResponse(_in_media(p["ref_photo"]))


@app.post("/api/products/{pid}/photo")
def upload_product_photo(pid: str, request: Request,
                         file: UploadFile = File(...)) -> dict[str, Any]:
    p = prod.get(pid)
    if not p:
        raise errors.http(404, "product not found", "product_not_found")
    ext = Path(file.filename or "x.jpg").suffix.lower()
    if ext not in {".jpg", ".jpeg", ".png", ".webp"}:
        raise errors.http(400, "photo must be jpg, png or webp", "photo_type")
    dest = products_dir() / f"ref_{pid}_{int(time.time())}{ext}"
    with dest.open("wb") as out:
        shutil.copyfileobj(file.file, out)
    p["ref_photo"] = str(dest)
    return _with_stats(prod.save(p), request)


# ---------- templates, bgm, fonts ----------

@app.get("/api/templates")
def list_templates() -> list[dict[str, Any]]:
    return tpl.list_templates()


@app.get("/api/templates/base")
def template_base() -> dict[str, Any]:
    return tpl.deep_merge(tpl.base(), tpl.global_overlay())


@app.put("/api/templates/{name}")
def save_template(name: str, overlay: dict[str, Any]) -> dict[str, str]:
    try:
        tpl.save(name, overlay)
    except ValueError as e:
        raise errors.http(400, e) from e
    return {"saved": name}


@app.delete("/api/templates/{name}")
def delete_template(name: str) -> dict[str, str]:
    tpl.delete(name)
    return {"deleted": name}


def _list_files(d: Path, exts: set[str]) -> list[dict[str, Any]]:
    return [{"name": p.name, "size_mb": round(p.stat().st_size / 1e6, 2)}
            for p in sorted(d.iterdir()) if p.suffix.lower() in exts]


@app.get("/api/bgm")
def list_bgm() -> list[dict[str, Any]]:
    return _list_files(bgm_dir(), AUDIO_EXT)


@app.post("/api/bgm")
def upload_bgm(files: list[UploadFile] = File(...)) -> list[str]:
    return [_save_upload(f, bgm_dir(), AUDIO_EXT).name for f in files]


@app.get("/api/bgm/{name}")
def get_bgm(name: str) -> FileResponse:
    return FileResponse(_in_media(bgm_dir() / Path(name).name))


@app.get("/api/fonts")
def list_fonts() -> list[dict[str, Any]]:
    return _list_files(fonts_dir(), FONT_EXT)


@app.post("/api/fonts")
def upload_fonts(files: list[UploadFile] = File(...)) -> list[str]:
    return [_save_upload(f, fonts_dir(), FONT_EXT).name for f in files]


# ---------- settings ----------

class SettingsBody(BaseModel):
    engine_overrides: dict[str, Any] | None = None
    telegram: dict[str, Any] | None = None
    link_limits: dict[str, PositiveInt | None] | None = None
    parallel_jobs: Annotated[int, Field(ge=1, le=worker.MAX_PARALLEL)] | None = None


def _lan_ips() -> list[str]:
    ips = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    return sorted(ips)


def _gpu() -> str | None:
    try:
        r = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.used,memory.total",
                            "--format=csv,noheader"], capture_output=True, text=True, timeout=5)
        return r.stdout.strip().splitlines()[0] if r.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired, IndexError):
        return None


@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    eff = tpl.deep_merge(tpl.base(), tpl.global_overlay())
    ollama: dict[str, Any] = {"url": eff["llm"]["url"], "ok": False, "models": []}
    try:
        r = httpx.get(f"{eff['llm']['url'].rstrip('/')}/api/tags", timeout=2)
        ollama["ok"] = r.status_code == 200
        ollama["models"] = [m["name"] for m in r.json().get("models", [])]
    except (httpx.HTTPError, ValueError):
        pass
    tg = notify.telegram_settings()
    return {
        "paths": {"media_root": str(media_root()), "input": str(input_dir()),
                  "output": str(output_dir()), "work": str(work_dir())},
        "models": {"llm": eff["llm"]["model"], "whisper": eff["transcribe"]["model"],
                   "detector": eff["detect"]["model"],
                   "similarity": eff["detect"]["similarity_model"]},
        "engine_overrides": tpl.global_overlay(),
        "ollama": ollama, "gpu": _gpu(), "lan_ips": _lan_ips(),
        "telegram": {"enabled": bool(tg.get("enabled")), "chat_id": tg.get("chat_id", ""),
                     "has_token": bool(tg.get("token"))},
        "link_limits": posts.limits(),
        "parallel_jobs": worker.parallel_jobs(), "max_parallel": worker.MAX_PARALLEL,
    }


@app.put("/api/settings")
def put_settings(body: SettingsBody) -> dict[str, Any]:
    if body.engine_overrides is not None:
        db.set_setting("engine_overrides", body.engine_overrides)
    if body.telegram is not None:
        cur = notify.telegram_settings()
        new = {**cur, **{k: v for k, v in body.telegram.items() if k != "token" or v}}
        db.set_setting("telegram", new)
    if body.link_limits is not None:
        bad = set(body.link_limits) - set(posts.PLATFORMS)
        if bad:
            raise HTTPException(400, f"unknown platform: {sorted(bad)[0]}")
        db.set_setting("link_limits", {**posts.limits(), **body.link_limits})
    if body.parallel_jobs is not None:
        db.set_setting("parallel_jobs", body.parallel_jobs)
        worker.wake()  # more slots: start the next queued edits now
    return get_settings()


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True}


@app.get("/api/files")
def files_list(request: Request, path: str = "") -> dict[str, Any]:
    try:
        return files.listing(path, request.state.scope)
    except ValueError as e:
        raise errors.http(400, e) from e
    except FileNotFoundError as e:
        raise errors.http(404, "folder not found", "folder_not_found") from e


@app.get("/api/files/thumb")
def files_thumb(request: Request, path: str) -> FileResponse:
    try:
        p = files.safe_path(path)
    except ValueError as e:
        raise errors.http(400, e) from e
    if not p.is_file() or not files.visible(request.state.scope, path):
        raise HTTPException(404, "file not found")
    t = files.video_thumb(p)
    if not t:
        raise HTTPException(415, "no frame")
    return FileResponse(t, headers={"Cache-Control": "max-age=86400"})


@app.get("/api/files/raw")
def files_raw(request: Request, path: str, download: bool = False) -> FileResponse:
    try:
        p = files.safe_path(path)
    except ValueError as e:
        raise errors.http(400, e) from e
    if not p.is_file() or not files.visible(request.state.scope, path):
        raise HTTPException(404, "file not found")
    return FileResponse(p, filename=p.name if download else None)


@app.get("/api/system")
def system_stats() -> dict[str, Any]:
    from . import system
    return system.snapshot()


@app.get("/ca.cer", include_in_schema=False)
def ca_cert() -> Response:
    """The local CA a phone installs once to trust the dashboard's https address (public cert,
    no key; outside /api so a phone can fetch it before anyone logs in)."""
    from . import tls
    der = tls.ca_der()
    if der is None:
        raise HTTPException(404, "no local certificate authority")
    return Response(der, media_type="application/x-x509-ca-cert")


# ---------- PWA ----------

if WEB_DIST.exists():
    app.mount("/assets", StaticFiles(directory=WEB_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        if path.startswith("api/"):
            raise HTTPException(404)
        f = (WEB_DIST / path).resolve()
        if path and f.is_file() and f.is_relative_to(WEB_DIST):
            return FileResponse(f)
        return FileResponse(WEB_DIST / "index.html", headers={"Cache-Control": "no-cache"})
