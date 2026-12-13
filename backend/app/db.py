"""SQLite store for dashboard state (jobs + settings). Engine data stays in the work dirs."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from collections.abc import Iterator
from contextlib import closing, contextmanager
from typing import Any

from .config import db_path

_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  folder TEXT NOT NULL UNIQUE,
  studio TEXT NOT NULL DEFAULT '',
  shopee_username TEXT NOT NULL DEFAULT '',
  tiktok_username TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  video TEXT NOT NULL,
  product_id TEXT,
  product_name TEXT,
  candidates TEXT,          -- JSON list of product ids when auto-matching
  template TEXT NOT NULL DEFAULT 'default',
  status TEXT NOT NULL,     -- queued | running | done | failed | canceled
  step TEXT,
  progress REAL NOT NULL DEFAULT 0,
  from_step TEXT,           -- re-run from this step (forced)
  error TEXT,
  output TEXT,
  thumbnails TEXT,          -- JSON list of paths
  chosen_thumb INTEGER,
  match_info TEXT,          -- JSON from engine `match`
  started REAL,             -- last run start (running)
  finished REAL,            -- last run end (done | failed | canceled)
  ready REAL,               -- when the user marked the edit ready to upload
  created REAL NOT NULL,
  updated REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  t REAL NOT NULL,
  level TEXT NOT NULL,      -- success | error | warning | info
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,                -- dashboard path to open
  kind TEXT,                -- edit_done, note_read, ...: the dashboard words it per language
  params TEXT               -- JSON that fills in the kind's text
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS file_counters (  -- retired: old per-stem download numbers
  stem TEXT PRIMARY KEY,
  last INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,      -- U0001…
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,       -- owner | admin | uploader | talent
  active INTEGER NOT NULL DEFAULT 1,
  created REAL NOT NULL,
  language TEXT             -- en | id: the dashboard language they picked (NULL: not picked)
);
CREATE TABLE IF NOT EXISTS user_accounts (
  user_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  PRIMARY KEY (user_id, account_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created REAL NOT NULL,
  expires REAL NOT NULL,
  last_seen REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS api_keys (
  key_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS takes (  -- who uploaded each raw take
  name TEXT PRIMARY KEY,
  uploaded_by TEXT NOT NULL,
  at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS take_arrivals (  -- when each take on disk was first seen
  name TEXT PRIMARY KEY,    -- relative to input/, as takes.rel gives it
  first_seen REAL NOT NULL,
  skipped REAL              -- taken off the to-edit queue without an edit
);
CREATE TABLE IF NOT EXISTS downloads (  -- one row per served download file
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_downloads_job ON downloads(job_id);
CREATE TABLE IF NOT EXISTS posts (  -- upload reports: where a video was posted
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  video_url TEXT NOT NULL,
  reported_by TEXT NOT NULL,
  reported_at REAL NOT NULL,
  account_id TEXT,  -- the account it was posted from, kept even if the video's account changes
  updated_by TEXT,
  updated_at REAL,
  not_ok INTEGER NOT NULL DEFAULT 0,  -- 1: checked and not fit to post on this platform (TikTok)
  reason TEXT,  -- why not, written by the uploader
  UNIQUE(job_id, platform)
);
CREATE INDEX IF NOT EXISTS idx_posts_job ON posts(job_id);
CREATE TABLE IF NOT EXISTS post_links (
  post_id INTEGER NOT NULL,
  link_id TEXT NOT NULL,
  PRIMARY KEY (post_id, link_id)
);
CREATE INDEX IF NOT EXISTS idx_post_links_link ON post_links(link_id);
CREATE TABLE IF NOT EXISTS link_tasks (  -- the owner's video targets per seller link (Riset produk)
  id TEXT PRIMARY KEY,           -- T0001
  link_id TEXT NOT NULL,         -- no foreign key: a deleted link keeps its task for the owner
  account_id TEXT,               -- NULL: every account
  target INTEGER NOT NULL,       -- videos wanted
  note TEXT,
  title TEXT,                    -- listing title and product name when made (for a deleted link)
  product_name TEXT,
  created REAL NOT NULL,
  created_by TEXT,
  closed_at REAL                 -- set the first time progress reaches the target
);
CREATE INDEX IF NOT EXISTS idx_link_tasks_link ON link_tasks(link_id);
CREATE TABLE IF NOT EXISTS commission_sources (  -- where a Shopee commission report comes from
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account_id TEXT UNIQUE,        -- an app account's source; null = some other Shopee account
  created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS commission_lines (  -- one row per report line; re-uploads upsert
  source_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  order_time TEXT NOT NULL,      -- the report's local (WIB) text
  click_time TEXT,
  status TEXT NOT NULL,
  status_raw TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  shop_id TEXT NOT NULL DEFAULT '',
  shop_name TEXT NOT NULL DEFAULT '',
  shop_type TEXT NOT NULL DEFAULT '',
  item_name TEXT NOT NULL DEFAULT '',
  l1 TEXT NOT NULL DEFAULT '',
  l2 TEXT NOT NULL DEFAULT '',
  l3 TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  qty INTEGER NOT NULL DEFAULT 0,
  offer TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT '',
  sales REAL NOT NULL DEFAULT 0,
  refund REAL NOT NULL DEFAULT 0,
  pct_shopee REAL NOT NULL DEFAULT 0,
  pct_xtra REAL NOT NULL DEFAULT 0,
  com_shopee REAL NOT NULL DEFAULT 0,
  com_xtra REAL NOT NULL DEFAULT 0,
  commission REAL NOT NULL DEFAULT 0,
  net_commission REAL NOT NULL DEFAULT 0,
  buyer TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT '',
  tag1 TEXT NOT NULL DEFAULT '',
  tag2 TEXT NOT NULL DEFAULT '',
  tag3 TEXT NOT NULL DEFAULT '',
  tag4 TEXT NOT NULL DEFAULT '',
  tag5 TEXT NOT NULL DEFAULT '',
  raw TEXT NOT NULL DEFAULT '{}',  -- JSON of the report's own columns
  imported_at REAL,
  updated_at REAL,
  PRIMARY KEY (source_id, order_id, item_id, model_id)
);
CREATE INDEX IF NOT EXISTS idx_commission_lines_time ON commission_lines(source_id, order_time);
"""

JSON_COLS = ("candidates", "thumbnails", "match_info")


@contextmanager
def conn() -> Iterator[sqlite3.Connection]:
    c = sqlite3.connect(db_path(), timeout=30)
    c.row_factory = sqlite3.Row
    try:
        with _lock:
            yield c
            c.commit()
    finally:
        c.close()


def init() -> None:
    """Tables and migrations. The old product files move into the database first (once),
    then jobs that still name an old Shopee item id get its product's id."""
    from afstore import products as store

    from .config import products_dir

    with closing(store.connect(db_path())) as sc:
        store.import_legacy(sc, products_dir())
    with conn() as c:
        c.executescript(SCHEMA)
        have = {r[1] for r in c.execute("PRAGMA table_info(jobs)")}
        for col in ("started", "finished", "ready"):
            if col not in have:
                c.execute(f"ALTER TABLE jobs ADD COLUMN {col} REAL")
        if "file_name" not in have:  # old "<stem>_<n>" name, kept for downloaded edits
            c.execute("ALTER TABLE jobs ADD COLUMN file_name TEXT")
        if "video_id" not in have:  # V0001…: the video's own id, never reused
            c.execute("ALTER TABLE jobs ADD COLUMN video_id TEXT")
        if "account_id" not in have:  # the account whose folder the video came from
            c.execute("ALTER TABLE jobs ADD COLUMN account_id TEXT")
        have_ev = {r[1] for r in c.execute("PRAGMA table_info(events)")}
        for col in ("kind", "params"):  # events worded per language by the dashboard
            if col not in have_ev:
                c.execute(f"ALTER TABLE events ADD COLUMN {col} TEXT")
        have_posts = {r[1] for r in c.execute("PRAGMA table_info(posts)")}
        if "account_id" not in have_posts:
            c.execute("ALTER TABLE posts ADD COLUMN account_id TEXT")
        if "not_ok" not in have_posts:
            c.execute("ALTER TABLE posts ADD COLUMN not_ok INTEGER NOT NULL DEFAULT 0")
        if "reason" not in have_posts:
            c.execute("ALTER TABLE posts ADD COLUMN reason TEXT")
        # reports made before the column existed: the video's account at the time of this update
        c.execute("UPDATE posts SET account_id = (SELECT account_id FROM jobs "
                  "WHERE jobs.id = posts.job_id) WHERE account_id IS NULL")
        if "language" not in {r[1] for r in c.execute("PRAGMA table_info(users)")}:
            c.execute("ALTER TABLE users ADD COLUMN language TEXT")
        if "active_account" not in {r[1] for r in c.execute("PRAGMA table_info(users)")}:
            c.execute("ALTER TABLE users ADD COLUMN active_account TEXT")  # NULL: all mine
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS jobs_video_id ON jobs(video_id) "
                  "WHERE video_id IS NOT NULL")
    grant_accounts_once()
    remap_legacy_products()


def grant_accounts_once() -> None:
    """First start with account scopes: every existing non-owner member gets every existing
    account, so nobody loses sight of their videos. Never again: new members start with none."""
    if get_setting("accounts_granted_v1"):
        return
    with conn() as c:
        c.execute("INSERT OR IGNORE INTO user_accounts (user_id, account_id) "
                  "SELECT u.id, a.id FROM users u, accounts a WHERE u.role != 'owner'")
    set_setting("accounts_granted_v1", True)


def remap_legacy_products() -> int:
    """Jobs (and their candidate lists) that name an old product id, which was a Shopee item
    id, get the id of the product holding that link. Unknown ids are kept."""
    with conn() as c:
        new = {r[0]: r[1] for r in c.execute(
            "SELECT item_id, product_id FROM product_links WHERE item_id IS NOT NULL")}
        if not new:
            return 0
        n = 0
        for jid, pid, cands in c.execute(
                "SELECT id, product_id, candidates FROM jobs").fetchall():
            upd: dict[str, Any] = {}
            if pid in new:
                upd["product_id"] = new[pid]
            if cands:
                old = json.loads(cands)
                mapped = [new.get(x, x) for x in old]
                if mapped != old:
                    upd["candidates"] = json.dumps(mapped, ensure_ascii=False)
            if upd:
                c.execute(f"UPDATE jobs SET {','.join(f'{k}=?' for k in upd)} WHERE id=?",
                          [*upd.values(), jid])
                n += 1
        return n


def _row(r: sqlite3.Row | None) -> dict[str, Any] | None:
    if r is None:
        return None
    d = dict(r)
    for k in JSON_COLS:
        if d.get(k):
            d[k] = json.loads(d[k])
    return d


def _enc(v: Any) -> Any:
    return json.dumps(v, ensure_ascii=False) if isinstance(v, list | dict) else v


def insert_job(**f: Any) -> dict[str, Any]:
    from afstore.products import next_id

    now = time.time()
    f.setdefault("created", now)
    f["updated"] = now
    with conn() as c:
        if not f.get("video_id"):
            f["video_id"] = next_id(c, "V")
        cols = ",".join(f)
        c.execute(f"INSERT INTO jobs ({cols}) VALUES ({','.join('?' * len(f))})",
                  [_enc(v) for v in f.values()])
    return get_job(f["id"])  # type: ignore[return-value]


def update_job(job_id: str, **f: Any) -> None:
    f["updated"] = now = time.time()
    st = f.get("status")
    if st == "running":
        f.setdefault("started", now)
        f.setdefault("finished", None)
    elif st == "queued":
        f.setdefault("started", None)
        f.setdefault("finished", None)
    elif st in ("done", "failed", "canceled"):
        f.setdefault("finished", now)
    sets = ",".join(f"{k}=?" for k in f)
    with conn() as c:
        c.execute(f"UPDATE jobs SET {sets} WHERE id=?", [*(_enc(v) for v in f.values()), job_id])


def get_job(job_id: str) -> dict[str, Any] | None:
    with conn() as c:
        return _row(c.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone())


def list_jobs(limit: int = 200, product_id: str | None = None,
              where: tuple[str, list[str]] | None | bool = True) -> list[dict[str, Any]]:
    """Newest first. `where` is a (clause, params) filter applied before `limit`
    (see scope.where); None means nothing is visible; the default adds no filter."""
    if where is None:
        return []
    clauses: list[str] = []
    params: list[Any] = []
    if product_id:
        clauses.append("product_id=?")
        params.append(product_id)
    if isinstance(where, tuple):
        clauses.append(where[0])
        params.extend(where[1])
    sql = "SELECT * FROM jobs" + (" WHERE " + " AND ".join(clauses) if clauses else "")
    with conn() as c:
        rows = c.execute(sql + " ORDER BY created DESC LIMIT ?", (*params, limit)).fetchall()
    return [_row(r) for r in rows]  # type: ignore[misc]


def done_counts(where: tuple[str, list[str]] | None | bool = True) -> dict[str, int]:
    """Finished edits per product id; `where` as in list_jobs."""
    if where is None:
        return {}
    sql = "SELECT product_id, COUNT(*) FROM jobs WHERE status='done' AND product_id IS NOT NULL"
    params: list[str] = []
    if isinstance(where, tuple):
        sql += " AND " + where[0]
        params = where[1]
    with conn() as c:
        rows = c.execute(sql + " GROUP BY product_id", params).fetchall()
    return {r[0]: r[1] for r in rows}


def queued_jobs() -> list[dict[str, Any]]:
    with conn() as c:
        rows = c.execute("SELECT * FROM jobs WHERE status='queued' ORDER BY created").fetchall()
    return [_row(r) for r in rows]  # type: ignore[misc]


def assign_missing_video_ids() -> int:
    """Give jobs from before video ids theirs, oldest first. Returns how many."""
    from afstore.products import next_id

    with conn() as c:
        rows = c.execute("SELECT id FROM jobs WHERE video_id IS NULL "
                         "ORDER BY created, rowid").fetchall()
        for r in rows:
            c.execute("UPDATE jobs SET video_id=? WHERE id=?", (next_id(c, "V"), r[0]))
    return len(rows)


def forget_old_file_names() -> int:
    """Drop every old "<stem>_<n>" download name: all edits download as "<stem>_<video id>".
    Returns how many were cleared."""
    with conn() as c:
        return c.execute("UPDATE jobs SET file_name=NULL WHERE file_name IS NOT NULL").rowcount


def delete_job(job_id: str) -> None:
    with conn() as c:
        c.execute("DELETE FROM jobs WHERE id=?", (job_id,))


def get_setting(key: str, default: Any = None) -> Any:
    with conn() as c:
        r = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return json.loads(r["value"]) if r else default


def set_setting(key: str, value: Any) -> None:
    with conn() as c:
        c.execute("INSERT INTO settings (key, value) VALUES (?, ?) "
                  "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                  (key, json.dumps(value, ensure_ascii=False)))
