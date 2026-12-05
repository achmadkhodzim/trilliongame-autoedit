# Products with many links, and video ids: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A product becomes its own thing (`P0001`…) holding any number of Shopee and TikTok links (`L0001`…), stored in the dashboard's SQLite database; every job gets a never-reused video id (`V0001`…) used in the download name `<stem>_<video id>.mp4`; a link can be moved to another product; the 20 existing products and 34+ edits migrate automatically.

**Architecture:** A new tiny stdlib-only package `store/` (`afstore`) owns the product tables, the id counters and the one-time import of the old `products/*.json` files. Both the engine (separate uv project, run as a subprocess) and the backend depend on it by path, so there is one definition of the tables. The engine's `catalog` and the backend's `products` keep their function names but read and write through `afstore`. The web Products page shows each product's links in a Shopee list and a TikTok list.

**Tech Stack:** Python 3.12 + sqlite3 (stdlib) + uv path dependencies; FastAPI; React 19 + TanStack Query; `node --test` for web helpers.

**Spec:** `docs/superpowers/specs/2026-12-05-team-upload-workflow-design.md` (Part 1 only; Parts 2 and 3 get their own plans).

## Global Constraints

- Database: `$MEDIA_ROOT/dashboard.sqlite3` (the backend's existing file, `config.db_path()`); the engine resolves the same path from `get_settings().media_root`.
- Ids: `P`, `L`, `V` + number zero-padded to 4 digits, growing past 9999 (`V10000`); one counter per prefix; never reused, also after deletes.
- Product photos stay files under `$MEDIA_ROOT/products/`; old JSON files move to `$MEDIA_ROOT/products/legacy/` (kept, never deleted).
- A Shopee item id belongs to at most one product.
- TikTok links are stored as pasted, never fetched.
- Download name: `<stem>_<video_id>.mp4`; edits already downloaded before this change (they have `work/<job>/download.json`) keep their stored `jobs.file_name`.
- Never read raw media; never read `.env`. All paths via `MEDIA_ROOT`.
- Dashboard copy in English, sentence case.
- Python: ruff (line length 100) + type hints. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `engine/autoeditaff/llm.py` or `.superpowers/`.
- Test commands: `cd store; uv run pytest -q`, `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests`, `cd backend; uv run pytest -q; uv run ruff check app tests`, `cd web; npm test; npm run build`.

## Review Focus

1. The engine (subprocess) and the backend write the same database at the same moment: no "database is locked" error reaches the user (WAL + 30 s timeout). Test in Task 1.
2. An existing job whose `job.json` still says `product_id: "<old Shopee item id>"` re-renders its cover with the right cover title. Test in Task 2.
3. Pasting a Shopee link that is already on another product into product X's "Add link": refused with that product's name and id, nothing changes. Test in Task 4.
4. A backend restart after the migration changes nothing: no duplicate products, ids and video ids stable. Test in Task 3.
5. The Chrome extension fills a product through its *second* Shopee link (not the first). Test in Task 2.

---

### Task 1: the `afstore` package (tables, ids, products, links)

**Files:**
- Create: `store/pyproject.toml` (name `autoeditaff-store`, package `afstore`, hatchling, no dependencies, dev group ruff + pytest, ruff line length 100)
- Create: `store/afstore/__init__.py`, `store/afstore/schema.sql`, `store/afstore/products.py`
- Test: `store/tests/test_products.py`
- Modify: `engine/pyproject.toml`, `backend/pyproject.toml` (add `autoeditaff-store` dependency with `[tool.uv.sources] autoeditaff-store = { path = "../store", editable = true }`)

**Interfaces:**
- Produces (all in `afstore.products`, every function takes an open connection first):
  - `connect(db: Path) -> sqlite3.Connection` — row_factory `sqlite3.Row`, `timeout=30`, `PRAGMA journal_mode=WAL`, runs `schema.sql`.
  - `next_id(c, prefix: str) -> str` — counter table `id_counters(prefix TEXT PRIMARY KEY, last INTEGER NOT NULL)`.
  - `PRODUCT_FIELDS = ("name", "title", "cover_title", "cover_title_source", "file_name", "ref_photo", "note", "incomplete", "detect_prompt", "filled_from")`
  - `get_product(c, pid: str) -> dict | None` — the product's fields + `id`, `created`, `updated`, `links` (list, oldest first), and derived read-only `url`, `item_id`, `shop_id` from its first active Shopee link (None when it has none).
  - `list_products(c) -> list[dict]` (newest `updated` first), `find_by_name(c, name) -> dict | None`
  - `save_product(c, entry: dict) -> dict` — inserts (new `P` id) when `entry` has no `id`, else updates; only `PRODUCT_FIELDS` are written; returns `get_product`.
  - `delete_product(c, pid) -> None` (its links too)
  - `platform_of(url: str) -> str | None` — `"shopee"` when the host contains `shopee.` or ends with `shp.ee` / `shope.ee` (same rule as `engine/autoeditaff/shopee.py:is_shopee`); `"tiktok"` when the host is `tiktok.com` or ends with `.tiktok.com`; else None.
  - `class LinkExists(Exception)` with attribute `product_id: str`
  - `add_link(c, pid, url, *, item_id=None, shop_id=None, seller=None) -> dict` — platform from `platform_of` (ValueError when None); a Shopee `item_id` already on another product raises `LinkExists`; on the same product returns that link (url/shop_id refreshed).
  - `link_for_item(c, item_id: str) -> dict | None`, `get_link(c, lid) -> dict | None`
  - `update_link(c, lid, *, seller=..., active=...) -> dict`, `move_link(c, lid, pid) -> dict` (KeyError for an unknown link or product), `delete_link(c, lid) -> None`
  - `import_legacy(c, products_dir: Path) -> int` — only when the `products` table is empty: every `products_dir/*.json` holding a dict with `id` (so not `last_match.json`), oldest file time first, becomes a product (fields carried by name) with one Shopee link (`url`, `item_id` = old `id`, `shop_id`) when it had a `url`; each file then moves to `products_dir/legacy/`. Returns the number imported. Both the engine and the backend call it whenever they open the database, so whichever runs first migrates.
- Link dict keys: `id, product_id, platform, url, seller, item_id, shop_id, active, created`.

- [ ] **Step 1: Write the failing tests** in `store/tests/test_products.py` (fixture: `c = connect(tmp_path / "t.sqlite3")`):

```python
def test_ids_count_up_per_prefix_and_never_come_back(c):
    a = save_product(c, {"name": "Lipcream OMG"})
    b = save_product(c, {"name": "Rider Vest"})
    assert (a["id"], b["id"]) == ("P0001", "P0002")
    delete_product(c, "P0002")
    assert save_product(c, {"name": "X"})["id"] == "P0003"
    assert next_id(c, "V") == "V0001"
    c.execute("UPDATE id_counters SET last=9999 WHERE prefix='V'")
    assert next_id(c, "V") == "V10000"

def test_product_holds_links_of_both_platforms(c):
    p = save_product(c, {"name": "Lipcream OMG"})
    add_link(c, p["id"], "https://s.shopee.co.id/abc", item_id="111", shop_id="9")
    add_link(c, p["id"], "https://vt.tiktok.com/ZS123/", seller="OMG Official")
    got = get_product(c, p["id"])
    assert [l["platform"] for l in got["links"]] == ["shopee", "tiktok"]
    assert (got["url"], got["item_id"], got["shop_id"]) == ("https://s.shopee.co.id/abc", "111", "9")

def test_a_shopee_item_lives_on_one_product(c):
    p1, p2 = save_product(c, {"name": "A"}), save_product(c, {"name": "B"})
    l1 = add_link(c, p1["id"], "https://shopee.co.id/product/9/111", item_id="111")
    with pytest.raises(LinkExists) as e:
        add_link(c, p2["id"], "https://s.shopee.co.id/zzz", item_id="111")
    assert e.value.product_id == p1["id"]
    assert add_link(c, p1["id"], "https://s.shopee.co.id/new", item_id="111")["id"] == l1["id"]

def test_move_link_keeps_its_id(c):
    p1, p2 = save_product(c, {"name": "A"}), save_product(c, {"name": "B"})
    l = add_link(c, p1["id"], "https://vt.tiktok.com/x/")
    assert move_link(c, l["id"], p2["id"])["product_id"] == p2["id"]
    assert get_product(c, p1["id"])["links"] == [] and get_link(c, l["id"])["id"] == l["id"]
    with pytest.raises(KeyError):
        move_link(c, l["id"], "P9999")

def test_unknown_platform_is_refused(c):
    p = save_product(c, {"name": "A"})
    with pytest.raises(ValueError):
        add_link(c, p["id"], "https://example.com/x")

def test_save_writes_only_product_fields(c):
    p = save_product(c, {"name": "A", "links": [{"x": 1}], "url": "u", "bogus": 1})
    assert get_product(c, p["id"])["links"] == [] and get_product(c, p["id"])["url"] is None

def test_import_legacy_once(tmp_path, c):                              # Review Focus 4
    d = tmp_path / "products"; d.mkdir()
    write(d / "111.json", {"id": "111", "shop_id": "9", "name": "Rider Vest", "url": "https://s.shopee.co.id/x",
                           "cover_title": "RIDER VEST", "cover_title_source": "user", "file_name": "ridervest"})
    write(d / "last_match.json", [{"video": "v"}])
    assert import_legacy(c, d) == 1
    p = get_product(c, "P0001")
    assert (p["name"], p["cover_title"], p["file_name"], p["item_id"]) == ("Rider Vest", "RIDER VEST", "ridervest", "111")
    assert (d / "legacy" / "111.json").exists() and (d / "last_match.json").exists()
    assert import_legacy(c, d) == 0

def test_a_second_writer_waits_instead_of_failing(tmp_path):  # Review Focus 1
    db = tmp_path / "t.sqlite3"
    a, b = connect(db), connect(db)
    a.execute("BEGIN IMMEDIATE"); a.execute("INSERT INTO id_counters VALUES ('Z', 1)")
    threading.Timer(0.3, a.commit).start()
    assert save_product(b, {"name": "late"})["id"] == "P0001"
```

- [ ] **Step 2: Run** `cd store; uv run pytest -q` — Expected: FAIL (`ModuleNotFoundError: afstore.products` or missing names).

- [ ] **Step 3: Implement** `schema.sql` (tables `id_counters`, `products` with `id` + `PRODUCT_FIELDS` + `created`, `updated`; `product_links` with the link keys, `UNIQUE(item_id)` where not null via a partial unique index, index on `product_id`) and `afstore/products.py` with the signatures above. `save_product`/`add_link`/`move_link`/`delete_*` commit before returning.

- [ ] **Step 4: Run** `cd store; uv run pytest -q; uv run ruff check afstore tests` — Expected: all pass, ruff clean.

- [ ] **Step 5: Add the path dependency** to `engine/pyproject.toml` and `backend/pyproject.toml`, then `cd engine; uv sync` and `cd backend; uv sync` — Expected: both resolve and `uv run python -c "import afstore.products"` exits 0 in each.

- [ ] **Step 6: Commit**

```bash
git add store engine/pyproject.toml engine/uv.lock backend/pyproject.toml backend/uv.lock
git commit -m "store: products with many links and id counters in the dashboard database"
```

---

### Task 2: engine catalog on the database

**Files:**
- Modify: `engine/autoeditaff/catalog.py` (`add_from_link`, `fill_from_page`, `has`, `get`, `save`, `find`, `cover_title`; `catalog_dir()` stays for photos and `last_match.json`)
- Modify: `engine/autoeditaff/cli.py` (`product` subcommand gains `--to PRODUCT_ID`)
- Modify tests that write catalog JSON by hand: `engine/tests/test_pure.py` (tests at lines ~222-330), `engine/tests/test_cover.py` (`test_cover_title_no_catalog_entry`, `test_add_from_link_preserves_user_edits`)
- Test: `engine/tests/test_catalog_db.py`

**Interfaces:**
- Consumes: `afstore.products` (Task 1).
- Produces:
  - `catalog.db() -> sqlite3.Connection` = `products.connect(get_settings().media_root / "dashboard.sqlite3")`, then `import_legacy(c, catalog_dir())` (callers close it; use `contextlib.closing`).
  - `add_from_link(url, llm_cfg, name=None, ref=None, product_id: str | None = None) -> dict` — the product (with `links`). The link's item id found on a product → that product is refreshed exactly as today (typed fields win). Else `product_id` given → link added to it (name/photo filled only where empty). Else a new product. `LinkExists` propagates when `product_id` names a different product than the one holding the item.
  - `fill_from_page(item_id, shop_id, title, image, llm_cfg) -> dict` — finds the product through `link_for_item`; creates a product + Shopee link `https://shopee.co.id/product/<shop>/<item>` when none; same filling rules as today.
  - `get(key_or_url, llm_cfg) -> dict` accepts `P…` ids, Shopee links, and legacy numeric item ids (resolved through `link_for_item`); KeyError when unknown.
  - `has(key) -> bool` true for a product id or a legacy item id with a link; `find(product_id, name)` same resolution, then by name.
- CLI: `autoeditaff product URL [--name N] [--ref PHOTO] [--to P0012]` prints the product JSON; on `LinkExists` exits non-zero with `this link is already on <name> (<pid>)` as the last stderr line.

- [ ] **Step 1: Write the failing tests** in `engine/tests/test_catalog_db.py` (fixture sets `MEDIA_ROOT` to `tmp_path`, monkeypatches `shopee.fetch_product` to return `{"item_id", "shop_id", "name", "title", "url", "ref_photo", "note", "slug_name"}` and `titles.suggest` to `{"title": "T"}`):

```python
def test_second_link_of_the_same_item_refreshes_not_duplicates(fx):
    a = catalog.add_from_link("https://s.shopee.co.id/a", {}, )
    b = catalog.add_from_link("https://s.shopee.co.id/a", {})
    assert a["id"] == b["id"] == "P0001" and len(b["links"]) == 1

def test_link_added_to_a_chosen_product(fx):
    p = catalog.add_from_link("https://s.shopee.co.id/a", {})          # item 111
    fx.item = "222"
    q = catalog.add_from_link("https://s.shopee.co.id/b", {}, product_id=p["id"])
    assert q["id"] == p["id"] and [l["item_id"] for l in q["links"]] == ["111", "222"]

def test_extension_fills_through_the_second_link(fx):                 # Review Focus 5
    p = save_product_with_links(name="", items=["111", "222"])         # helper in the test
    e = catalog.fill_from_page("222", "9", "Lipcream OMG Matte 01", None, {})
    assert e["id"] == p["id"] and e["title"] == "Lipcream OMG Matte 01"

def test_legacy_item_id_still_finds_its_product(fx):                   # Review Focus 2
    p = catalog.add_from_link("https://s.shopee.co.id/a", {})          # item 111
    assert catalog.find("111", "whatever")["id"] == p["id"]
    assert catalog.has("111") and catalog.get("111", {})["id"] == p["id"]
    assert catalog.cover_title(catalog.find("111", "x"), "x") == "T"

def test_link_on_another_product_is_refused(fx):
    p = catalog.add_from_link("https://s.shopee.co.id/a", {})
    other = catalog.save({"name": "Other"})
    with pytest.raises(LinkExists):
        catalog.add_from_link("https://s.shopee.co.id/a", {}, product_id=other["id"])
```

(`catalog.save` returns the saved product; adjust its signature to `save(entry) -> dict`.)

- [ ] **Step 2: Run** `cd engine; uv run pytest tests/test_catalog_db.py -q` — Expected: FAIL (`product_id` unexpected keyword / ids are item ids).

- [ ] **Step 3: Implement** the catalog functions above on `afstore.products`, keeping every rule the old code has (typed `cover_title`, `cover_title_source`, `file_name` and `name` win; a re-fetch keeps `title`, `filled_from`; `incomplete` and `note` as today). Add `--to` to the `product` subparser and pass it through; `match`/`batch`/`title`/`run --product` keep working through `get`.

- [ ] **Step 4: Port the old catalog tests** in `test_pure.py` and `test_cover.py` from writing `products/<id>.json` to `catalog.save(...)` / `add_link(...)`, keeping each test's assertion.

- [ ] **Step 5: Run** `cd engine; uv run pytest -q; uv run ruff check autoeditaff tests` — Expected: all pass (180 + new), ruff clean.

- [ ] **Step 6: Commit**

```bash
git add engine/autoeditaff/catalog.py engine/autoeditaff/cli.py engine/tests
git commit -m "engine: catalog reads products and links from the dashboard database"
```

---

### Task 3: one-time migration of the old catalog and the jobs pointing at it

**Files:**
- Modify: `backend/app/products.py` (all five functions go through `afstore`), `backend/app/db.py` (`init` calls the import and the job remap), `backend/app/shopee_ext.py` (`_incomplete` works on links)
- Test: `backend/tests/test_migration.py`

**Interfaces:**
- Produces:
  - `backend.app.db.remap_legacy_products() -> int` — jobs whose `product_id` is an item id with a link get that link's product id; `candidates` lists are mapped the same way (unknown ids kept). Idempotent.
  - `backend.app.products`: `list_products()`, `get(pid)`, `save(entry) -> dict`, `delete(pid)`, `find_by_name(name)` — same names as today, now backed by `afstore`; `get` also resolves a legacy item id.
  - `shopee_ext` rows: `{"product_id", "item_id", "shop_id", "name"}`; leases and fail counts keyed by `item_id` (as the extension posts).
- Consumes: `afstore.products.connect`, `import_legacy` (Task 1).
- `db.init()` order: `afstore.products.connect` (schema) → `import_legacy(c, products_dir())` → jobs schema/migrations → `remap_legacy_products()`.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_migration.py` (fixture: `MEDIA_ROOT=tmp_path`, two legacy JSON files `111.json`, `222.json`, jobs inserted with `product_id="111"` and `candidates=["111", "222", "999"]` before `db.init()` runs the remap):

```python
def test_startup_moves_products_and_jobs_once(media):
    db.init()
    assert db.get_job("j1")["product_id"] == "P0001"
    assert db.get_job("j2")["candidates"] == ["P0001", "P0002", "999"]
    db.init()                                                            # restart
    assert [p["id"] for p in products.list_products()] in (["P0002", "P0001"], ["P0001", "P0002"])
    assert db.get_job("j1")["product_id"] == "P0001"

def test_extension_queue_uses_link_item_ids(media):
    db.init()
    item = shopee_ext.pending()["item"]
    assert item["item_id"] in ("111", "222") and "/product/9/" in item["page"]
```

(The jobs table must exist before the remap in the fixture: call `db.init()` once with no legacy files, insert jobs, then add the legacy files and call `db.init()` again — the import runs because `products` is still empty.)

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_migration.py -q` — Expected: FAIL (`remap_legacy_products` missing; job ids not remapped).

- [ ] **Step 3: Implement** the backend `products` module on `afstore` (one `afstore` connection per call via `products.connect(db_path())`, closed after), `remap_legacy_products`, the new `db.init` order, and `shopee_ext._incomplete` returning one row per product that is missing name/photo/title and has a Shopee link with a `shop_id` (that link's ids).

- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: all pass. Fix existing backend tests that wrote `products/<id>.json` by hand (`test_filenames.py` and others found by `grep -rln '"products"' backend/tests`) to save through `products.save`, keeping their assertions.

- [ ] **Step 5: Commit**

```bash
git add backend/app/products.py backend/app/db.py backend/app/shopee_ext.py backend/tests
git commit -m "backend: move the old product files into the database on start; jobs follow"
```

---

### Task 4: backend product and link routes

**Files:**
- Modify: `backend/app/main.py` (product section ~lines 897-1230, `_resolve_product`, `search_products`)
- Test: `backend/tests/test_links.py`

**Interfaces:**
- Consumes: `backend.app.products`, `afstore.products` (`add_link`, `move_link`, `update_link`, `delete_link`, `get_link`, `LinkExists`, `platform_of`), engine CLI `product URL --to PID`.
- Produces (routes; product JSON now carries `links`):
  - `GET /api/products` — each product as today plus `links` (all, active and not).
  - `POST /api/products` `{url, name?}` — unchanged behaviour (new product or refresh), now returns a `P` id.
  - `POST /api/products/{pid}/links` `{url, seller?}` — Shopee: runs `product URL --to pid` (timeout 240); TikTok: `add_link` directly with `seller`. 400 `"paste a Shopee or TikTok link"` for other hosts; 404 unknown product; 409 `"this link is already on <name> (<pid>)"` on `LinkExists`. Returns the product.
  - `PATCH /api/links/{lid}` `{seller?, active?}` → the link. `POST /api/links/{lid}/move` `{product_id}` → the target product; 400 `"the link is already on that product"`; 404 unknown link/product. `DELETE /api/links/{lid}` → `{"deleted": lid}`.
  - `search_products` also matches a link's item id and seller.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_links.py` (engine call monkeypatched: `worker.run_engine_sync` records args and, for `product … --to P0001`, adds a Shopee link via `afstore` and returns the product):

```python
def test_add_tiktok_link_with_seller(api):
    r = api.post("/api/products/P0001/links", json={"url": "https://vt.tiktok.com/ZS1/", "seller": "OMG"})
    assert r.status_code == 200
    assert [(l["platform"], l["seller"]) for l in r.json()["links"]][-1] == ("tiktok", "OMG")

def test_add_shopee_link_goes_through_the_engine(api, calls):
    api.post("/api/products/P0001/links", json={"url": "https://s.shopee.co.id/b"})
    assert calls[-1] == ["product", "https://s.shopee.co.id/b", "--to", "P0001"]

def test_link_already_on_another_product_is_refused(api):              # Review Focus 3
    r = api.post("/api/products/P0002/links", json={"url": "https://s.shopee.co.id/a"})  # item 111 on P0001
    assert r.status_code == 409 and r.json()["detail"] == "this link is already on Rider Vest (P0001)"
    p1 = next(p for p in api.get("/api/products").json() if p["id"] == "P0001")
    assert len(p1["links"]) == 1                                         # P0001 unchanged

def test_other_hosts_are_refused(api):
    assert api.post("/api/products/P0001/links", json={"url": "https://example.com"}).status_code == 400

def test_move_link(api):
    r = api.post("/api/links/L0001/move", json={"product_id": "P0002"})
    assert r.status_code == 200 and r.json()["id"] == "P0002"
    assert api.post("/api/links/L0001/move", json={"product_id": "P0002"}).status_code == 400

def test_products_list_carries_links(api):
    p = next(p for p in api.get("/api/products").json() if p["id"] == "P0001")
    assert p["links"][0]["item_id"] == "111"
```

(The `LinkExists` → 409 path for Shopee comes from the engine's last stderr line; the fake engine raises `RuntimeError("this link is already on Rider Vest (P0001)")` and the route maps that message to 409.)

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_links.py -q` — Expected: FAIL (404 routes).

- [ ] **Step 3: Implement** the routes above; `_resolve_product` and product routes keep working with `P` ids.

- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add backend/app/main.py backend/tests/test_links.py
git commit -m "backend: add, move and remove product links"
```

---

### Task 5: video ids and the new download name

**Files:**
- Modify: `backend/app/db.py` (`jobs.video_id` column + unique index; `insert_job` assigns it; `assign_missing_video_ids()`; `forget_unsent_file_names(is_sent)`; remove `assign_file_name`, `assign_missing_file_names`), `backend/app/filenames.py` (`download_name`), `backend/app/downloads.py` (`name` delegates), `backend/app/worker.py` (drop the name assignment in `sync_from_summary`), `backend/app/main.py` (lifespan; drop `_rename_unsent` and the `file_name=None` writes, keep clearing `file_name` on product change)
- Modify tests: `backend/tests/test_filenames.py`, `backend/tests/test_downloads.py`

**Interfaces:**
- Produces:
  - `db.insert_job(**f)` sets `video_id = afstore.products.next_id(c, "V")` in the same connection unless given.
  - `db.assign_missing_video_ids() -> int` — jobs without one, oldest `created` first.
  - `db.forget_unsent_file_names(is_sent: Callable[[str], bool]) -> int` — clears `file_name` of jobs for which `is_sent(job_id)` is False.
  - `filenames.download_name(job: dict) -> str` — `"<file_name>.mp4"` when `file_name` is set; else `"<stem>_<video_id>.mp4"`; else `"<video_id or id>.mp4"`.
- Lifespan order after `db.init()`: `assign_missing_video_ids()`, `forget_unsent_file_names(lambda j: (work_dir() / j / "download.json").exists())`.

- [ ] **Step 1: Write the failing tests** (replace the counter tests in `test_filenames.py`):

```python
def test_jobs_get_video_ids_in_order_and_never_again(media):
    a = db.insert_job(id="a", video="a.mp4", status="queued")
    b = db.insert_job(id="b", video="b.mp4", status="queued")
    assert (a["video_id"], b["video_id"]) == ("V0001", "V0002")
    db.delete_job("b")
    assert db.insert_job(id="c", video="c.mp4", status="queued")["video_id"] == "V0003"

def test_backfill_video_ids_by_creation(media):
    insert_raw_jobs_without_video_id(("t2", 2), ("t1", 1))             # helper: direct SQL insert
    assert db.assign_missing_video_ids() == 2
    assert [db.get_job(j)["video_id"] for j in ("t1", "t2")] == ["V0001", "V0002"]

def test_download_name(media):
    j = {"id": "j", "video_id": "V0042", "product_id": None, "product_name": "Sunsilk Shampoo Pouch", "file_name": None}
    assert download_name(j) == "sunsilkshampoopouch_V0042.mp4"
    assert download_name({**j, "file_name": "ridervest_3"}) == "ridervest_3.mp4"
    assert download_name({**j, "product_name": None}) == "V0042.mp4"

def test_only_downloaded_edits_keep_their_old_name(media):
    for jid in ("sent", "unsent"):
        db.insert_job(id=jid, video=f"{jid}.mp4", status="done", file_name=f"x_{jid}")
    assert db.forget_unsent_file_names(lambda j: j == "sent") == 1
    assert (db.get_job("sent")["file_name"], db.get_job("unsent")["file_name"]) == ("x_sent", None)
```

In `test_downloads.py`, the fixture job gets `"video_id": "V0007"`, keeps `"file_name": "ridervestsingletpria_3"` for the old-name tests, and `test_unnamed_edit_downloads_under_its_job_id` becomes: `file_name=None`, product name "Rider Vest" → name `"ridervest_V0007.mp4"`.

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_filenames.py tests/test_downloads.py -q` — Expected: FAIL (`video_id` KeyError / missing functions).

- [ ] **Step 3: Implement** the interfaces above and remove the per-stem counter code paths (the `file_counters` table stays in the schema, unused).

- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add backend/app backend/tests
git commit -m "backend: every job gets a video id; downloads are named <product>_<video id>"
```

---

### Task 6: web — links on Products, video ids shown

**Files:**
- Create: `web/src/lib/links.ts`, `web/src/lib/links.test.ts`, `web/src/components/products/ProductLinks.tsx`
- Modify: `web/src/lib/api.ts` (`ProductLink` type; `Product.links`; `Job.video_id`; client calls for the four link routes), `web/src/pages/Products.tsx` (render `ProductLinks` in card and row views; File name preview text), job list rows and `web/src/pages/JobDetail.tsx` header (show `video_id`)

**Interfaces:**
- Consumes: Task 4 routes; Task 5 `video_id`.
- Produces (`links.ts`): `linkPlatform(url: string): 'shopee' | 'tiktok' | null` (same host rule as `afstore.platform_of`), `splitLinks(links: ProductLink[]): { shopee: ProductLink[]; tiktok: ProductLink[] }` (order kept).
- `ProductLinks({ product, products })`: two lists, "Shopee links" and "TikTok links", each row: seller (or item id, else "No seller"), the link opening in a new tab, a "Move to…" product picker (other products, by name), Remove. One "Add link" field under the lists: paste a link; a TikTok link shows a "Seller" field; the button reads "Add Shopee link" / "Add TikTok link" by what was pasted, disabled with the tip "Paste a Shopee or TikTok link" otherwise. Errors show the server's `detail` in a toast.
- File name preview copy: `Downloads as {stem}_V0042.mp4 (the video's own id)`.

- [ ] **Step 1: Write the failing tests** in `links.test.ts`:

```ts
test('linkPlatform', () => {
  assert.equal(linkPlatform('https://s.shopee.co.id/abc'), 'shopee')
  assert.equal(linkPlatform('https://shp.ee/x'), 'shopee')
  assert.equal(linkPlatform('https://vt.tiktok.com/ZS1/'), 'tiktok')
  assert.equal(linkPlatform('https://www.tiktok.com/@a/video/1'), 'tiktok')
  assert.equal(linkPlatform('https://nottiktok.com/x'), null)
  assert.equal(linkPlatform('not a url'), null)
})
test('splitLinks keeps order per platform', () => {
  const l = (id: string, platform: 'shopee' | 'tiktok') => ({ id, platform } as ProductLink)
  assert.deepEqual(splitLinks([l('L1', 'shopee'), l('L2', 'tiktok'), l('L3', 'shopee')]).shopee.map((x) => x.id), ['L1', 'L3'])
})
```

- [ ] **Step 2: Run** `cd web; npm test` — Expected: FAIL (cannot find `./links`).

- [ ] **Step 3: Implement** `links.ts`, the api types and calls, `ProductLinks`, and the Products/job views changes above.

- [ ] **Step 4: Run** `cd web; npm test; npm run build` — Expected: tests pass, build succeeds.

- [ ] **Step 5: Check in the browser** (backend restarted only when the queue is idle; new tab, `tabId` on every call, close it after; no saving real products): Products shows `P` ids with their Shopee link lists; pasting a TikTok link shows the Seller field and "Add TikTok link"; a job page shows its `V` id; the Download note shows `<stem>_V….mp4`. Read-only checks only, unless the user agrees to a test product.

- [ ] **Step 6: Commit**

```bash
git add web/src
git commit -m "web: product links in Shopee and TikTok lists, move a link, video ids"
```
