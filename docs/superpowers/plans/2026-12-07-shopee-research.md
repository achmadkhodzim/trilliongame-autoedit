# Shopee Product Research Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show exact Shopee numbers on search cards, collect items with their affiliate commission in the browser, save chosen items to the app's products, and show the numbers where seller links are chosen.

**Architecture:** The existing helper extension gains pure parsers (tested with `node --test`), a search-page overlay and panel, and an offer-page reader that shares the helper's one-tab queue. The store gets a `link_stats` table keyed by Shopee item id; the backend gets three extension endpoints and a background runner for new products; the dashboard formats the stats on link rows.

**Tech Stack:** Chrome MV3 plain JS (no build step), Python 3.12 + SQLite (`store/afstore`, stdlib), FastAPI (`backend/app`), React + TypeScript (`web/`).

**Spec:** `docs/superpowers/specs/2026-12-07-shopee-research-design.md`

## Global Constraints

- Never make Shopee requests of our own: read only answers the page loads (`fetch`/XHR hook). One Shopee tab at a time across both queues. Stop on login/check pages. No captcha solving, no clicks on Shopee.
- Hooks never throw into the page (wrap everything in `try`).
- Card stats, panel and offer reading work without the app and without an extension key. Only Save (and the "already in app" lookup) needs the app.
- Rows live only in `chrome.storage.local`. Each row expires **3 days** after `max(seen_at, offer_at)`; collecting again restarts it. "Clear" removes all rows.
- "Get all" covers only the items of the current results page's `search_items` answer, skipping rows with `offer_at` within **24 hours**.
- Exact counts only, never Shopee's `*_text` fields. Price = `item_card_display_price.price / 100000`. `revenue_month = sold_month * price`.
- Saving fills `product_links.seller` only when it is empty.
- `extension/samples/` is gitignored; never commit it. Tests that use it skip when it is missing.
- Field names are shared end to end (extension row → API → web): `price, sold_total, sold_month, revenue_month, likes, location, listed_at, rating, is_ad, creators, commission, commission_pct, no_offer`.
- UI copy in English and Indonesian (`web/src/i18n/*.ts`); extension panel copy in Indonesian like the cards' reference ("Terjual", "Terjual/bulan", "Creator").
- Python: ruff (line length 100), type hints. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A search answer item with `item_data: null`, no `itemid`, or a null price (ads, collection cards): no crash; such entries are skipped or kept with nulls, and `revenue_month` is null. → Task 3 test `parseSearch skips entries without ids and keeps nulls`.
2. The same item arriving from page 2, a scroll, or a new search: one row, newest numbers win, `ticked`, `offer_at` and offer numbers kept. → Task 3 test `mergeRows keeps ticks and offer data`.
3. Offer answer with `code != 0`, `data: null`, or a rate like `"9,5%"`: row gets `no_offer: true` or `9.5`, never NaN. → Task 3 test `parseOffer handles no offer and comma decimals`.
4. Saving to an existing product an item that is already a link of another product: nothing moves; that item reports `updated` with the product it is really on (so the dialog can say where), and the other items still save. → Task 2 test `test_save_reports_item_on_other_product`.
5. A seller typed in the app and a save carrying Shopee's seller: typed one stays. → Task 2 test `test_save_keeps_typed_seller`.

---

### Task 1: Store keeps the latest stats per Shopee item

**Files:**
- Modify: `store/afstore/schema.sql` (new table at the end)
- Modify: `store/afstore/products.py` (`_link`, `_links_of`, new functions)
- Test: `store/tests/test_products.py`

**Interfaces:**
- Produces:
  - `STAT_FIELDS: tuple[str, ...] = ("price", "sold_total", "sold_month", "revenue_month", "likes", "location", "listed_at", "rating", "is_ad", "creators", "commission", "commission_pct", "no_offer")`
  - `save_item_stats(c, item_id: str, stats: dict[str, Any], at: float) -> dict[str, Any]` — merges: keys not in `STAT_FIELDS` dropped, `None` values do not overwrite stored ones; sets `at`; commits; returns the merged stats.
  - `item_stats(c, item_id: str) -> tuple[dict[str, Any], float] | None`
  - Links returned by `_links_of` (so `get_product`, `list_products`) carry `stats: dict | None` and `stats_at: float | None`.

- [ ] **Step 1: Write the failing tests**

```python
def test_item_stats_merge_and_reach_links(c):
    p = save_product(c, {"name": "OMG"})
    add_link(c, p["id"], "https://shopee.co.id/product/9/111", item_id="111", shop_id="9")
    save_item_stats(c, "111", {"sold_month": 2000, "price": 27919, "junk": 1}, at=100.0)
    save_item_stats(c, "111", {"commission": 47464, "commission_pct": 17, "sold_month": None}, at=200.0)
    stats, at = item_stats(c, "111")
    assert stats == {"sold_month": 2000, "price": 27919, "commission": 47464, "commission_pct": 17}
    assert at == 200.0
    lk = get_product(c, p["id"])["links"][0]
    assert lk["stats"]["commission"] == 47464 and lk["stats_at"] == 200.0


def test_link_without_stats_has_none(c):
    p = save_product(c, {"name": "X"})
    add_link(c, p["id"], "https://s.shopee.co.id/a", item_id="5")
    lk = get_product(c, p["id"])["links"][0]
    assert lk["stats"] is None and lk["stats_at"] is None
```

- [ ] **Step 2: Run** `cd store; uv run pytest tests/test_products.py -q -k stats` — Expected: FAIL (import error `save_item_stats`).

- [ ] **Step 3: Add the table** to `schema.sql`:

```sql
CREATE TABLE IF NOT EXISTS link_stats (  -- latest Shopee numbers per item (research helper)
  item_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,                     -- JSON, keys from STAT_FIELDS
  at REAL NOT NULL                        -- when the numbers were captured
);
```

`CREATE TABLE IF NOT EXISTS` runs on every `connect`, so existing databases get it with no migration.

- [ ] **Step 4: Implement** `STAT_FIELDS`, `save_item_stats`, `item_stats`; make `_links_of` `LEFT JOIN link_stats s ON s.item_id = product_links.item_id` selecting `s.data AS stats_json, s.at AS stats_at`, and have `_link` pop `stats_json` (parse JSON, or `None`) into `stats`, defaulting `stats`/`stats_at` to `None` when the columns are absent (plain `SELECT *` callers).

- [ ] **Step 5: Run** `cd store; uv run pytest -q; uv run ruff check afstore tests` — Expected: all pass, no lint.

- [ ] **Step 6: Commit** `store: keep the latest Shopee stats per item (link_stats)`.

---

### Task 2: Backend endpoints to look up and save research items

**Files:**
- Create: `backend/app/research.py`
- Modify: `backend/app/main.py` (three routes near the other `/api/shopee/*` routes)
- Modify: `backend/app/access.py` (`_ADMIN` list)
- Test: `backend/tests/test_research.py`

**Interfaces:**
- Consumes: Task 1 `save_item_stats`, `STAT_FIELDS`; existing `store.link_for_item`, `store.add_link`, `store.update_link`, `store.LinkExists`, `worker.run_engine_sync(args, timeout)` with `["product-page", item_id, "--shop", shop_id, "--title", name, "--image", image]`.
- Produces (HTTP, all owner/admin, extension key accepted like the other `/api/shopee/*`):
  - `POST /api/shopee/known` body `{"item_ids": [str]}` → `{item_id: {"product_id": str, "product_name": str | null}}` for items already linked.
  - `POST /api/shopee/save` body `{"items": [SaveItem]}`, `SaveItem = {item_id, shop_id, name, image, seller, stats: {…STAT_FIELDS}, target: "existing" | "new", product_id?: str}` → `{"results": [{"item_id", "state": "updated" | "linked" | "queued" | "failed", "product_id": str | null, "error": str | null}]}`. Items already linked are always `updated` whatever the target.
  - `GET /api/shopee/saves` → list of queued/running/finished new-product saves `{item_id, name, state: "waiting" | "adding" | "added" | "failed", product_id, error, queued}` (in memory, like `imports.py`).
- `research.py` functions: `known(item_ids: list[str]) -> dict`, `save(items: list[dict]) -> list[dict]`, `saves() -> list[dict]`. Seller is written with `UPDATE product_links SET seller=? WHERE id=? AND (seller IS NULL OR seller='')` (do **not** pass seller to `add_link`, whose `COALESCE(?, seller)` would overwrite).

- [ ] **Step 1: Write the failing tests** in `test_research.py`, reusing the `api` fixture pattern from `test_links.py` (P0001 "Rider Vest" with item `111`, P0002 "Sunsilk Pouch"; monkeypatched `run_engine_sync` that, for `product-page`, saves a new product and adds the link `https://shopee.co.id/product/<shop>/<item>`):

```python
def item(iid, **kw):
    return {"item_id": iid, "shop_id": "9", "name": "OMG Lip", "image": "abc", "seller": "Cilubaa",
            "stats": {"sold_month": 2000, "commission": 47464, "commission_pct": 17}, **kw}

def test_known_lists_linked_items(api):
    assert api.post("/api/shopee/known", json={"item_ids": ["111", "999"]}).json() == {
        "111": {"product_id": "P0001", "product_name": "Rider Vest"}}

def test_save_updates_linked_item_stats_and_empty_seller(api):
    r = api.post("/api/shopee/save", json={"items": [item("111", target="new")]}).json()
    assert r["results"][0]["state"] == "updated"
    lk = next(p for p in api.get("/api/products").json() if p["id"] == "P0001")["links"][0]
    assert lk["seller"] == "Cilubaa" and lk["stats"]["commission"] == 47464

def test_save_keeps_typed_seller(api):
    api.patch(f"/api/links/{link_id_of(api, '111')}", json={"seller": "Typed"})
    api.post("/api/shopee/save", json={"items": [item("111", target="new")]})
    assert link_of(api, "111")["seller"] == "Typed"

def test_save_to_existing_product_adds_link(api):
    r = api.post("/api/shopee/save", json={"items": [item("222", target="existing", product_id="P0002")]}).json()
    assert r["results"][0] == {"item_id": "222", "state": "linked", "product_id": "P0002", "error": None}
    assert link_of(api, "222")["url"] == "https://shopee.co.id/product/9/222"

def test_save_reports_item_on_other_product(api):
    # 111 is on P0001; asking for P0002 must not move it, others still save
    r = api.post("/api/shopee/save", json={"items": [
        item("111", target="existing", product_id="P0002"), item("333", target="existing", product_id="P0002")]}).json()
    got = {x["item_id"]: (x["state"], x["product_id"]) for x in r["results"]}
    assert got == {"111": ("updated", "P0001"), "333": ("linked", "P0002")}  # 111 stays on P0001

def test_save_unknown_product_fails_that_item_only(api):
    r = api.post("/api/shopee/save", json={"items": [item("444", target="existing", product_id="P9999")]}).json()
    assert r["results"][0]["state"] == "failed" and "P9999" in r["results"][0]["error"]

def test_save_new_product_runs_in_background(api):
    r = api.post("/api/shopee/save", json={"items": [item("555", target="new")]}).json()
    assert r["results"][0]["state"] == "queued"
    wait_until(lambda: api.get("/api/shopee/saves").json()[0]["state"] == "added")
    lk = link_of(api, "555")
    assert lk["seller"] == "Cilubaa" and lk["stats"]["sold_month"] == 2000
    assert ["product-page", "555", "--shop", "9", "--title", "OMG Lip", "--image", "abc"] in api.calls

def test_save_rejects_bad_item_id(api):
    assert api.post("/api/shopee/save", json={"items": [item("12ab", target="new")]}).status_code == 400
```

(`link_of`, `link_id_of`, `wait_until` are small helpers in the test file.) Also add `("POST", "/api/shopee/save")` and `("POST", "/api/shopee/known")` to the uploader/talent 403 cases in `test_access.py`.

- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_research.py tests/test_access.py -q` — Expected: FAIL (404s).

- [ ] **Step 3: Implement** `research.py` and the three routes (Pydantic models `KnownBody`, `SaveItem`, `SaveBody`; item and shop ids must match `\d{3,20}` / `\d{1,20}` else 400). New products: background thread one at a time, mirroring `imports.py` (module lock, `_items`, thread set back to `None` when idle); after the engine call, set seller (if empty) and `save_item_stats(…, at=time.time())`; emit `events.emit("success", "Product saved from Shopee", name, "/products")`. Add the three routes to `_ADMIN` in `access.py`.

- [ ] **Step 4: Run** `cd backend; uv run pytest -q; uv run ruff check app tests` — Expected: all pass.

- [ ] **Step 5: Commit** `backend: save Shopee research items to products (known, save, saves)`.

---

### Task 3: Extension parsers and row logic (pure, node-tested)

**Files:**
- Create: `extension/research/parse.js`, `extension/research/rows.js`
- Create: `extension/tests/parse.test.js`, `extension/tests/rows.test.js`
- Create: `extension/package.json` (`{"private": true, "type": "commonjs", "scripts": {"test": "node --test tests/"}}`, no dependencies)

Both files work as classic content scripts (attach to `globalThis.AffResearch`) and as CommonJS for tests:

```js
;(function (root) { const api = { /* … */ }
  if (typeof module !== 'undefined') module.exports = api
  else root.AffResearch = Object.assign(root.AffResearch || {}, api) })(globalThis)
```

**Interfaces (produces):**
- `parseSearch(json) -> Row[]` — from `items[]`; skip entries without `itemid`/`shopid`. Row: `{item_id: string, shop_id: string, name, image, seller, price, sold_total, sold_month, revenue_month, likes, location, listed_at, rating, is_ad}` using the spec's field table; missing values are `null`; `revenue_month` null unless both numbers exist (rounded to whole rupiah).
- `parseOffer(json) -> {item_id, creators, commission, commission_pct, seller, no_offer}` — `no_offer: true` (other numbers null) when `code !== 0` or no `data`.
- `rupiah(s: string) -> number | null` (`"Rp47.464"` → 47464), `percent(s: string) -> number | null` (`"17%"` → 17, `"9,5%"` → 9.5).
- `itemIdFromHref(href: string) -> {shop_id, item_id} | null` (`-i.<shop>.<item>` and `/product/<shop>/<item>`).
- `TTL_MS = 3 * 86400000`, `RECENT_MS = 86400000`.
- `mergeRows(store: Record<string, StoredRow>, rows: Row[], now: number) -> Record<string, StoredRow>` — new copy; sets `seen_at = now`; keeps `ticked`, `saved_at`, `offer_at` and offer fields of existing rows.
- `applyOffer(store, offer, now) -> store` — sets offer fields and `offer_at = now`; creates the row (`item_id` only) if search never saw it; fills `seller` from the offer only when the row has none.
- `expire(store, now) -> store` — drops rows with `max(seen_at, offer_at ?? 0) + TTL_MS <= now`.
- `getAllTargets(pageItemIds: string[], store, now) -> string[]` — page order, skipping rows with `offer_at` within `RECENT_MS`.
- `toSaveItem(row, choice: {target: 'new'} | {target: 'existing', product_id}) -> SaveItem` (Task 2 shape; `stats` holds only the shared stat fields).

- [ ] **Step 1: Write the failing tests** (inline fixtures, numbers from the spec):

```js
test('parseSearch reads exact counts and computes revenue', () => {
  const [r] = parseSearch({ items: [{ itemid: 1835009883, shopid: 62582411, adsid: null,
    item_card_displayed_asset: { name: 'MAYBELLINE Superstay', shop_location: 'Semarang' },
    item_data: { liked_count: 688965, ctime: 1547440567, shop_data: { shop_name: 'Maybelline Indonesia Official Store' },
      item_rating: { rating_star: 4.9029 },
      item_card_display_price: { price: 9310000000 },
      item_card_display_sold_count: { historical_sold_count: 9513277, monthly_sold_count: 308539, monthly_sold_count_text: '1RB+ Terjual/Bln' } } }] })
  assert.deepEqual([r.item_id, r.price, r.sold_month, r.revenue_month, r.is_ad], ['1835009883', 93100, 308539, 308539 * 93100, false])
  assert.equal(r.seller, 'Maybelline Indonesia Official Store')
})
test('parseSearch skips entries without ids and keeps nulls', () => {
  const rows = parseSearch({ items: [{ item_data: null }, { itemid: 5, shopid: 6, item_data: null }] })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].revenue_month, null)
})
test('parseOffer reads creators and commission', () => {
  const o = parseOffer({ code: 0, data: { item_id: '43874202159', commission: 'Rp47.464', affiliate_promoted_last_7days: '409',
    commission_rate: { max_commission_rate: '17%' }, batch_item_for_item_card_full: { shop_name: 'Cilubaa Grosir' } } })
  assert.deepEqual(o, { item_id: '43874202159', creators: 409, commission: 47464, commission_pct: 17, seller: 'Cilubaa Grosir', no_offer: false })
})
test('parseOffer handles no offer and comma decimals', () => {
  assert.equal(parseOffer({ code: 1, data: null }).no_offer, true)
  assert.equal(percent('9,5%'), 9.5)
  assert.equal(rupiah('Rp1.234.567'), 1234567)
})
test('itemIdFromHref reads both link styles', () => { /* -i.1346168602.29911708676?… and /product/9/111 */ })
test('mergeRows keeps ticks and offer data', () => {
  let s = mergeRows({}, [{ item_id: '1', sold_month: 5 }], 1000)
  s = applyOffer({ ...s, 1: { ...s['1'], ticked: true } }, { item_id: '1', commission: 10, no_offer: false }, 2000)
  s = mergeRows(s, [{ item_id: '1', sold_month: 7 }], 3000)
  assert.deepEqual([s['1'].sold_month, s['1'].ticked, s['1'].commission, s['1'].offer_at, s['1'].seen_at], [7, true, 10, 2000, 3000])
})
test('expire drops only items past 3 days since last collected', () => {
  const s = { a: { seen_at: 0 }, b: { seen_at: 0, offer_at: TTL_MS - 1 } }
  assert.deepEqual(Object.keys(expire(s, TTL_MS)), ['b'])
})
test('getAllTargets keeps page order and skips offers read in the last 24 h', () => {
  const s = { a: { offer_at: 0 }, b: { offer_at: RECENT_MS * 2 - 5 }, c: {} }
  assert.deepEqual(getAllTargets(['c', 'b', 'a'], s, RECENT_MS * 2), ['c', 'a'])
})
```

Plus one test that runs `parseSearch`/`parseOffer` on `samples/search_items.json` and `samples/product_offer.json` when they exist (`{ skip: !fs.existsSync(...) }`): 59 search rows with numeric `sold_month`; offer `commission === 47464`, `commission_pct === 17`, `creators === 409`.

- [ ] **Step 2: Run** `cd extension; node --test tests/` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `parse.js` and `rows.js` to the interfaces above.
- [ ] **Step 4: Run** `cd extension; node --test tests/` — Expected: all pass.
- [ ] **Step 5: Commit** `extension: parse Shopee search and offer answers; research rows with 3-day expiry`.

---

### Task 4: Hooks and the shared offer queue

**Files:**
- Modify: `extension/page-hook.js` (also pass on search and offer answers)
- Create: `extension/research/offer.js` (isolated world on the affiliate portal)
- Modify: `extension/background.js` (rows store, offer queue, expiry)
- Modify: `extension/manifest.json` (version `0.6.0`; host permission and content scripts for `https://affiliate.shopee.co.id/*`)

**Interfaces:**
- Consumes: Task 3 `parseSearch`, `parseOffer`, `mergeRows`, `applyOffer`, `expire`, `getAllTargets`.
- Produces (runtime messages to the background, used by Tasks 5–6):
  - `{type: 'searchRows', rows: Row[], pageItemIds: string[]}` → merges into storage key `researchRows`; replies `{ok}`.
  - `{type: 'offer', data}` from `offer.js` → applied when it matches the current offer tab.
  - `{type: 'tick', item_id, on: boolean}` → sets `ticked`; `on` queues the item's offer page unless read within 24 h.
  - `{type: 'getAll', pageItemIds}` → queues `getAllTargets(...)`; `{type: 'stopOffers'}` empties the queue and closes the offer tab.
  - `{type: 'researchState'}` → `{rows, queue: string[], current: item_id | null, done, total, state, message}`.
  - `{type: 'clearRows'}`.
  - Storage keys: `researchRows`, `offerQueue: string[]`, `offerRun: {done, total}`.
- Page hook posts `{source: 'autoeditaff-hook', kind: 'search', url, json}` for `/api/v4/search/search_items` and `{kind: 'offer', url, json}` for `/api/v3/offer/product`; it keeps the existing `pdp` message unchanged. Parsing happens in the isolated world (Task 5 for search, `offer.js` for offers), not in the page.

Queue rules (one slot, `current.kind: 'pdp' | 'offer'`):
- `step()` serves `offerQueue` first, opening `https://affiliate.shopee.co.id/offer/product_offer/<item_id>` in one visible reused tab (reuse the `watchTab` code path; store it as `offerTab`). Gap between pages: `WATCH_GAP` (3 s). Closing the offer tab stops the run (empties `offerQueue`).
- On `onUpdated`: for an offer tab, a URL on `affiliate.shopee.co.id` that does not contain `/offer/product_offer/`, or a `shopee.co.id/(verify|buyer/login)` URL, → `needs_check` (same pause, badge and Resume as today; both queues wait).
- Timeout (`PAGE_TIMEOUT`, 45 s) on an offer page: mark the row `offer_failed_at = now`, move on; no app call.
- The app-driven name/photo queue runs only when `offerQueue` is empty; app offline must not stop the offer queue (catch `api()` errors only around the app path).
- Alarm tick also runs `expire()` on `researchRows`.

- [ ] **Step 1: Implement** the hook additions, `offer.js` (listens for `kind: 'offer'`, `parseOffer`, sends `{type:'offer', data}`; falls back after 8 s to reading the visible commission/percentage text only if no answer came), background changes and manifest.
- [ ] **Step 2: Run** `cd extension; node --test tests/` — Expected: still all pass. Then `node --check extension/background.js extension/page-hook.js extension/research/offer.js` — Expected: no output.
- [ ] **Step 3: Manual check** in Chrome (reload the unpacked extension). In the extension's service-worker DevTools run `chrome.storage.local.set({offerQueue: ['43874202159']})` and wait for the next alarm tick (≤30 s): the offer tab opens and closes, and `researchRows['43874202159']` now has `commission`, `commission_pct` and `creators` (the row is created by the offer if search never saw it). Then, in the visible offer tab, navigate to `https://affiliate.shopee.co.id/` while a page is pending: the badge turns `!` and nothing else opens until Resume.
- [ ] **Step 4: Commit** `extension: read affiliate offer pages through the helper's one-tab queue`.

---

### Task 5: Search page cards and the research panel

**Files:**
- Create: `extension/research/search.js` (isolated world, `https://shopee.co.id/*`, `run_at: document_idle`), `extension/research/panel.css` (loaded into a shadow root via `chrome.runtime.getURL`, listed in `web_accessible_resources`)
- Modify: `extension/manifest.json` (content script entry with `research/parse.js`, `research/rows.js`, `research/search.js`)

**Interfaces:**
- Consumes: Task 3 `parseSearch`, `itemIdFromHref`; Task 4 messages `searchRows`, `tick`, `getAll`, `stopOffers`, `researchState`, `clearRows`; `chrome.storage.onChanged` for live updates.

Behavior:
- On a `kind: 'search'` hook message: `parseSearch`, remember the latest answer's item ids as `pageItemIds` (replaced by each new answer on this tab), send `searchRows`.
- Cards: a `MutationObserver` on `document.body` finds `li[data-sqe="item"]` whose `a[href]` gives an item id via `itemIdFromHref`; append (once, marked `data-aff`) an overlay inside the card with: Ad tag (if `is_ad`), `Terjual`, `Terjual/bulan`, `Rp …/bulan`, ♥ likes, `Creator`, commission Rp, commission %, location, listed (`"3 tahun · 28 Jan 2023"` from `listed_at`), a tick box and "Link Affiliate" (opens the offer page in a new tab with `window.open`). Offer lines show `–` until read, "no offer" when `no_offer`. Numbers use `id-ID` grouping. Placement (user confirmed, like the reference tool): the block is inserted **inside the matched card, directly under the product photo and above the product name**, in normal flow (the card grows taller; nothing floats over Shopee's content). A card is matched only by the item id in its own link, never by position, so ads and lazy-loaded cards cannot get another item's numbers; a card whose item id has no row yet gets the block when its row arrives. Clicks on the block's own controls must not trigger Shopee's card link (`preventDefault` + `stopPropagation` on them).
- Panel: fixed, collapsible, inside a shadow root so Shopee's CSS cannot reach it. Header shows row count; table columns: tick, name (+seller), Terjual, Terjual/bulan, Omset/bulan, Creator, Komisi, % Komisi, Saved. Buttons: "Ambil semua" (Get all, current page only), "Stop", "Simpan" (Task 6), "Hapus semua" (with a confirm). Progress `12 / 59` from `researchState`.
- Only runs its card/panel UI on `/search` pages; the message listener for hook answers runs on all `shopee.co.id` pages.

- [ ] **Step 1: Implement** `search.js`, `panel.css`, manifest entry.
- [ ] **Step 2: Run** `node --check extension/research/search.js` and `cd extension; node --test tests/` — Expected: pass.
- [ ] **Step 3: Manual check** on `https://shopee.co.id/search?keyword=omg%20lipcream&sortBy=sales`: every rendered card gets its block under the photo, and the numbers match that card's product (compare 3 cards' "Terjual/bulan" against their item ids in the panel); scrolling to the bottom decorates the late cards; page 2 adds rows to the panel without duplicates; ticking one card opens its offer page and fills Creator/Komisi on that card and row; "Ambil semua" shows progress and Stop ends it; Shopee's own card click still opens the product. Screenshot one card at ≤512 px for the record.
- [ ] **Step 4: Commit** `extension: exact numbers on Shopee search cards and a research panel`.

---

### Task 6: Save panel (choose new or existing product)

**Files:**
- Modify: `extension/research/search.js` (save dialog inside the shadow root)
- Modify: `extension/background.js` (messages that call the app)
- Modify: `extension/README.md` (new section "Product research"), `CLAUDE.md` (one line under Commands: `cd extension; node --test tests/`)

**Interfaces:**
- Consumes: Task 2 endpoints; Task 3 `toSaveItem`; existing background `api(path, body)` (sends the extension key).
- Produces background messages: `{type: 'known', item_ids}` → `POST /api/shopee/known`; `{type: 'searchProducts', q}` → `GET /api/products/search?q=`; `{type: 'save', items: SaveItem[]}` → `POST /api/shopee/save`, then sets `saved_at` on rows whose result is not `failed`; `{type: 'saves'}` → `GET /api/shopee/saves`. Each replies `{ok, result}` or `{ok: false, error}`.

Behavior:
- "Simpan" with nothing ticked says so. Otherwise call `known`; app offline or no key → show the error in the dialog (`Can't reach the app` / `Add your extension key`), rows untouched.
- Dialog lists ticked rows: already-linked rows read "Sudah ada di <product name> — angka diperbarui"; each new row has a choice "Produk baru" (default) / "Produk yang ada" with a search box (debounced 300 ms, top 8 hits, shows name + id).
- "Simpan" sends one `save`; per-row results shown inline (`updated`, `linked`, `queued`, `failed` + error). While any are `queued`, poll `saves` every 3 s until none are waiting/adding, then mark them done.

- [ ] **Step 1: Implement** the dialog, background messages and docs.
- [ ] **Step 2: Run** `node --check` on changed files; `cd extension; node --test tests/` — Expected: pass.
- [ ] **Step 3: Manual check** with the app running (`scripts\dashboard.ps1`): save one item to an existing product and one as a new product; the Products page shows both links with seller and numbers; saving with the app stopped shows the offline error and keeps ticks.
- [ ] **Step 4: Commit** `extension: save researched items to the app's products`.

---

### Task 7: Dashboard shows the numbers on link rows

**Files:**
- Create: `web/src/lib/linkStats.ts`, `web/src/lib/linkStats.test.ts`
- Modify: `web/src/lib/api.ts` (`ProductLink` gets `stats?: LinkStats | null; stats_at?: number | null`; new `LinkStats` with the shared stat fields, all optional)
- Modify: `web/src/lib/links.ts` (`LinkSort` adds `'commission' | 'sold_month'`; `SORTS` order `['fewest', 'most', 'last_used', 'newest', 'commission', 'sold_month']`), `web/src/lib/links.test.ts` (update the `linkSorts` assertion)
- Modify: `web/src/components/upload/ReportPanel.tsx` (row lines), `web/src/components/products/ProductLinks.tsx` (row lines)
- Modify: `web/src/i18n/upload.ts`, `web/src/i18n/products.ts` (en + id strings)

**Interfaces:**
- Consumes: Task 1/2 `stats`, `stats_at` on links from `GET /api/products`.
- Produces: `statLine(s: LinkStats, t?: Messages) -> string` (report row: `17% · Rp47.464/sale · 2.000 terjual/bln · 409 creator`, parts with missing values left out, "no affiliate offer" when `no_offer`), `extraLine(s: LinkStats, t?: Messages) -> string` (Products page: total sold, revenue/month, likes, listed date), `dataFrom(at: number, t?: Messages) -> string` (`data from 12 Dec` / `data dari 12 Des`).

- [ ] **Step 1: Write the failing tests** in `linkStats.test.ts`:

```ts
test('statLine shows commission, sales and creators in order', () => {
  assert.equal(statLine({ commission_pct: 17, commission: 47464, sold_month: 2000, creators: 409 }, msgs('en')),
    '17% · Rp47.464/sale · 2.000 sold/mo · 409 creators')
  assert.equal(statLine({ commission_pct: 9.5, sold_month: 2000 }, msgs('id')), '9,5% · 2.000 terjual/bln')
})
test('statLine says when there is no affiliate offer', () => {
  assert.equal(statLine({ no_offer: true, sold_month: 5 }, msgs('en')), 'No affiliate offer · 5 sold/mo')
})
test('sortLinks by commission and monthly sales puts links without stats last', () => {
  const l = (id: string, stats: object | null) => ({ id, created: 0, stats }) as ProductLink
  assert.deepEqual(sortLinks([l('a', null), l('b', { commission: 5 }), l('c', { commission: 9 })], 'commission').map((x) => x.id), ['c', 'b', 'a'])
  assert.deepEqual(sortLinks([l('a', { sold_month: 1 }), l('b', null), l('c', { sold_month: 3 })], 'sold_month').map((x) => x.id), ['c', 'a', 'b'])
})
```

- [ ] **Step 2: Run** `cd web; npm test` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `linkStats.ts`, the new sorts, i18n strings (sort labels: en `Highest commission`, `Most sold/month`; id `Komisi tertinggi`, `Terjual/bulan terbanyak`). In `ReportPanel.tsx` each row shows the existing label line (seller now filled), then `· location` when present, a second line `statLine` (creators part in the warning colour token used elsewhere for warnings), and `dataFrom(stats_at)` in muted text; rows without stats render as today. `ProductLinks.tsx` shows `statLine` and `extraLine` under each link that has stats.
- [ ] **Step 4: Run** `cd web; npm test; npm run lint; npm run build` — Expected: all pass, build succeeds.
- [ ] **Step 5: Manual check** in the dashboard: upload report for a video whose product has a saved item shows the seller, numbers and "data from"; sorting by commission works; a product with no stats looks unchanged.
- [ ] **Step 6: Commit** `web: seller-link rows show Shopee commission and sales`.

---

## Order and dependencies

Task 1 → Task 2 → Task 6 and Task 7 depend on the stored shape; Task 3 → Task 4 → Task 5 → Task 6. Tasks 1–2 (Python) and Task 3 (extension, pure) are independent of each other.
