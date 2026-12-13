# Komisi Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner-only "Komisi" page that imports Shopee affiliate commission CSVs (saved per source, or "just look") and shows tiles, charts and tables with filters. Orders on app-account sources are matched against saved products and videos.

**Architecture:**
- A new backend module `backend/app/commission.py` parses the CSV, upserts lines into two new SQLite tables, keeps in-memory peeks, and builds one summary payload in pure Python.
- FastAPI routes under `/api/commission/*` are owner only (no access rule).
- A React page `web/src/pages/Commission.tsx` draws the payload with hand-built SVG/HTML charts in `web/src/components/commission/`.

**Tech Stack:** Python 3.12, FastAPI, SQLite (stdlib `csv`, `sqlite3`); React + Vite + Tailwind v4 + TanStack Query; `node --test` for web lib tests.

**Spec:** `docs/superpowers/specs/2026-12-13-commission-dashboard-design.md`. Read it first. The mockup the owner approved is `.superpowers/brainstorm/887-1797164022/content/komisi-v6.html` (not committed; open it in a browser for layout and wording).

**Out of this plan:** spec goal 10 (helper commission readings per Shopee account) is plan 2. Here, "helper rate" reads today's per-item `link_stats` `commission_pct`. Product images are not shown (owner: "no need image for now").

## Global Constraints

- Owner only: the backend routes get no row in `backend/app/access.py` (a route with no row is owner only), and the web page has no `PAGES` entry in `web/src/lib/roles.ts`.
- CSV headers must match exactly, including Shopee's typos: `Tipe toko.`, `Nama Barange`, `Kampanye Partnerr`, `Status Pemebelian`. The file starts with a UTF-8 BOM.
- Unique line key: (`source_id`, `ID Pemesanan`, `ID Barang`, `ID Model`). Re-upload upserts and never deletes.
- Status mapping: `Tertunda`→`pending`, `Belum Dibayar`→`unpaid`, `Dibatalkan`→`cancelled`, anything else→`completed` (raw text kept).
- Sales and commission count `pending` + `completed` lines only. The cancel rate is cancelled lines ÷ all lines.
- A line's rate % = `Persentase Komisi Shopee pada Produk` + `Persentase Komisi XTRA pada Produk`, rounded to an integer for grouping.
- Times stay as the CSV's local (WIB) text `YYYY-MM-DD HH:MM:SS`. Query bounds arrive as epoch seconds and are converted with `time.localtime`.
- Channel groups from `Platform` (lowercased):
  - contains `live` → `live`
  - contains `video` → `video`
  - matches `facebook|instagram|tiktok|youtube|whatsapp|telegram|twitter|social` → `social`
  - else → `other`

  Always keep the raw value too.
- Peek: one per user, lasting 2 hours (7200 s) or until restart, never written to the database.
- Matching only on app-account sources (`commission_sources.account_id` not null) or "all accounts".
- Every UI string goes in `web/src/i18n/commission.ts` with `en` and `id` holding identical keys. Every new error code goes in `web/src/i18n/errors.ts` (both languages) and, when it has params, in `web/src/lib/serverText.ts`.
- No new npm or Python dependencies. No chart library.
- Chart colours:
  - commission: `--chart-shopee`
  - orders, channels, click delay: `--chart-tiktok`
  - XTRA and offer types: `--chart-done`
  - sales: a new `--chart-sales` token in `web/src/index.css`, `#5b8def` in dark. Pick the light value and validate both modes with the dataviz validator (`node <dataviz skill>/scripts/validate_palette.js "<hexes>" --mode light|dark --surface <card colour>`).
- Never read raw media or `.env` files. Stage only your own paths, never `git add -A`, `git add .` or `commit -a`. Don't touch or stage the owner's uncommitted files (`git status` shows them; they include `engine/autoeditaff/*.py`, `engine/tests/*`, `web/src/components/ParagraphReview.tsx`, `web/src/i18n/jobDetail.ts`, `web/src/lib/cutParts*.ts`, `web/src/lib/paragraph*.ts`, `.claude/skills/*`, `.superpowers/`).
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A newer export of the same day uploaded on top of an older one.** Status changes (pending → cancelled) update in place; the totals never double.
2. **A CSV that isn't a commission report** (wrong file, a different Shopee export, an empty file). Expect a clear coded 400 error and nothing saved.
3. **A date range with no lines** for the chosen source. Every chart and table shows an empty state and nothing throws (division by zero in rates, `max()` of empty).
4. **A product whose lines carry different rates** (variants/promos). The product's rate is the one with the most sales, and the lo–hi range is shown.
5. **Switching source from an app account to "Akun Live" or the peek.** The app-match columns, the "Produk saya" filter and its tile disappear, and no stale `mine=1` filter is sent.

---

### Task 1: CSV parser

**Files:**
- Create: `backend/app/commission.py`
- Create: `backend/tests/fixtures/commission_sample.csv`
- Test: `backend/tests/test_commission_parse.py`

**Interfaces:**
- Produces:
  - `HEADER: tuple[str, ...]`: the 48 column names in file order (copy from the fixture's first line).
  - `class ReportError(Exception)`, raised via `errors.coded(...)` with code `commission_csv_bad`, param `missing` = comma-joined missing headers.
  - `parse_report(data: bytes) -> list[dict[str, Any]]`. Each line dict has these keys:
    - ids: `order_id`, `item_id`, `model_id`
    - times and status: `order_time`, `click_time` (str or None), `status` (`pending|unpaid|cancelled|completed`), `status_raw`, `note`
    - store and item: `shop_id`, `shop_name`, `shop_type` (`Mall` if the raw value contains "Mall" else `Preferred`), `item_name`, `l1`, `l2`, `l3`
    - order: `price`, `qty` (int), `offer`, `campaign`
    - money and rates: `sales`, `refund`, `pct_shopee`, `pct_xtra`, `com_shopee`, `com_xtra`, `commission`, `net_commission`
    - other: `buyer` (`new` if `Status Pemebelian`=="Baru" else `existing`), `platform`, `content_type`, `tag1`..`tag5`
    - `raw`: the original row as a dict of all 48 columns
  - Numbers parse with `''`/`--` → 0.0. Percents strip `%`. `click_time` `''` → None.

- [ ] **Step 1: Create the fixture CSV**

  Write it with a UTF-8 BOM, the exact header line below, and these 8 rows. They cover each status, two rates for one item (I2), the `Baru` buyer, an empty click time and a refund.

  Header (one line):
  `ID Pemesanan,Status Pesanan,Kode Pesanan Affiliate,Waktu Pemesanan,Waktu Terselesaikan,Waktu Klik,Nama Toko,ID Shop,Tipe toko.,ID Barang,Nama Barange,ID Model,Tipe Produk,ID Promosi,L1 Kategori Global,L2 Kategori Global,L3 Kategori Global,Harga(Rp),Jumlah,Tipe Penawaran,Kampanye Partnerr,Nilai Pembelian(Rp),Jumlah Pengembalian Dana(Rp),Persentase Komisi Shopee pada Produk,Komisi Barang Shopee(Rp),Persentase Komisi XTRA pada Produk,Komisi XTRA Produk(Rp),Total Komisi per Produk(Rp),Komisi Shopee per Pesanan(Rp),Komisi XTRA per Pesanan(Rp),Total Komisi per Pesanan(Rp),Nama MCN Terhubung,ID Kontrak MCN,Persentase Biaya Manajemen MCN,Biaya Manajemen MCN(Rp),Persentase Pembagian Komisi Affiliate,Komisi Bersih Affiliate (Rp),Status Produk Affiliate,Catatan Produk,Tipe Pesanan,Status Pemebelian,Tag_link1,Tag_link2,Tag_link3,Tag_link4,Tag_link5,Platform,Content Type`

  | order | status | order time | click time | shop (id, type) | item (id, model) | L1/L2 | qty | offer | sales | refund | %S | komS | %X | komX | total | buyer | Platform |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
  | O1 | Tertunda | 2026-12-12 00:04:19 | 2026-12-12 00:03:39 | Toko A (S1, Preferred(Non-CB)) | I1 (M1) | Perawatan & Kecantikan/Kosmetik | 1 | Tawaran dari Penjual | 10000 | | 7.00% | 700 | 11.00% | 1100 | 1800 | Ada | Shopeelive-Shopee |
  | O2 | Tertunda | 2026-12-12 00:10:00 | 2026-12-11 22:00:00 | Toko A (S1, Preferred(Non-CB)) | I2 (M2) | Perawatan & Kecantikan/Kosmetik | 2 | Komisi XTRA | 20000 | | 7.00% | 1400 | 11.00% | 2200 | 3600 | Baru | Shopeelive-Shopee |
  | O3 | Tertunda | 2026-12-12 13:00:00 | | Toko A (S1, Preferred(Non-CB)) | I2 (M3) | Perawatan & Kecantikan/Kosmetik | 1 | Tawaran dari Penjual | 5000 | | 3.00% | 150 | 0.00% | 0 | 150 | Ada | Shopeelive-Shopee |
  | O4 | Belum Dibayar | 2026-12-12 13:30:00 | 2026-12-12 13:29:00 | Toko B (S2, Shopee Mall(Non-CB)) | I3 (M4) | Handphone & Aksesoris/Aksesoris | 1 | Tawaran dari Penjual | 8000 | | 3.00% | 0 | 3.00% | 0 | 0 | Ada | Shopeelive-Shopee |
  | O5 | Dibatalkan | 2026-12-12 14:00:00 | 2026-12-12 13:59:00 | Toko B (S2, Shopee Mall(Non-CB)) | I3 (M4) | Handphone & Aksesoris/Aksesoris | 0 | Tawaran dari Penjual | 0 | 9800 | 3.00% | 0 | 3.00% | 0 | 0 | Ada | Shopeelive-Shopee |
  | O6 | Selesai | 2026-12-12 20:00:00 | 2026-12-12 19:00:00 | Toko B (S2, Shopee Mall(Non-CB)) | I4 (M5) | Handphone & Aksesoris/Aksesoris | 1 | Komisi Shopee | 30000 | | 0.00% | 0 | 0.00% | 0 | 0 | Ada | ShopeeVideo-Shopee |
  | O7 | Tertunda | 2026-12-11 23:59:00 | 2026-12-11 23:58:00 | Toko A (S1, Preferred(Non-CB)) | I1 (M1) | Perawatan & Kecantikan/Kosmetik | 1 | Tawaran dari Penjual | 10000 | | 7.00% | 700 | 11.00% | 1100 | 1800 | Ada | Shopeelive-Shopee |
  | O1 | Tertunda | 2026-12-12 00:04:19 | 2026-12-12 00:03:39 | Toko A (S1, Preferred(Non-CB)) | I5 (M6) | Pakaian Wanita/Atasan | 1 | Tawaran dari Penjual | 4000 | | 7.00% | 280 | 10.00% | 400 | 680 | Ada | Instagram |

  Fill the remaining columns plausibly (affiliate code, `--` for Waktu Terselesaikan, item names "Item One".."Item Five", `Normal Product`, empty ID Promosi, L3 = L2, Harga = sales/qty or 0, the per-order commission columns equal to the line's, empty MCN fields, `0`, `0.00%`, `0`, `100.00%`, Komisi Bersih = Total, Status Produk Affiliate = Status Pesanan, a note (`Pesanan tidak memenuhi S&K.` for O5), `Pesanan Produk dari Toko yang Dipromosikan`, empty tags, empty Content Type).

- [ ] **Step 2: Write the failing tests** in `backend/tests/test_commission_parse.py`

```python
from pathlib import Path
import pytest
from app import commission

SAMPLE = (Path(__file__).parent / "fixtures" / "commission_sample.csv").read_bytes()

def test_parses_every_row_with_typed_fields():
    lines = commission.parse_report(SAMPLE)
    assert len(lines) == 8
    o2 = next(l for l in lines if l["order_id"] == "O2")
    assert o2["status"] == "pending" and o2["qty"] == 2 and o2["sales"] == 20000.0
    assert o2["pct_shopee"] == 7.0 and o2["pct_xtra"] == 11.0 and o2["commission"] == 3600.0
    assert o2["buyer"] == "new" and o2["shop_type"] == "Preferred" and o2["l1"] == "Perawatan & Kecantikan"
    assert o2["raw"]["Nama Barange"] == o2["item_name"]

def test_status_mapping_keeps_raw():
    by = {l["order_id"] + l["item_id"]: l for l in commission.parse_report(SAMPLE)}
    assert by["O4I3"]["status"] == "unpaid" and by["O5I3"]["status"] == "cancelled"
    assert by["O6I4"]["status"] == "completed" and by["O6I4"]["status_raw"] == "Selesai"
    assert by["O5I3"]["refund"] == 9800.0 and by["O6I4"]["shop_type"] == "Mall"

def test_empty_click_time_is_none():
    o3 = next(l for l in commission.parse_report(SAMPLE) if l["order_id"] == "O3")
    assert o3["click_time"] is None

def test_wrong_file_is_a_coded_error():
    with pytest.raises(commission.ReportError) as e:
        commission.parse_report("a,b\n1,2\n".encode())
    assert e.value.code == "commission_csv_bad" and "ID Pemesanan" in e.value.params["missing"]

def test_empty_file_is_a_coded_error():
    with pytest.raises(commission.ReportError):
        commission.parse_report(b"")
```

- [ ] **Step 3: Run them.** `cd backend; uv run pytest -q tests/test_commission_parse.py`. Expected: FAIL (no module `app.commission`).
- [ ] **Step 4: Implement `HEADER`, `ReportError`, `parse_report`** in `backend/app/commission.py`. Use `csv.DictReader` over `data.decode("utf-8-sig")`. Check that `HEADER`'s key columns are present: `ID Pemesanan`, `ID Barang`, `ID Model`, `Waktu Pemesanan`, `Status Pesanan`, `Nilai Pembelian(Rp)`, `Total Komisi per Produk(Rp)`. Look at `app/errors.py` `coded()` for how codes and params attach to an exception.
- [ ] **Step 5: Run the tests again.** Expected: PASS (5 passed). Then run `uv run ruff check app tests`. Expected: clean.
- [ ] **Step 6: Commit** `backend/app/commission.py`, `backend/tests/test_commission_parse.py` and `backend/tests/fixtures/commission_sample.csv` with the message "Komisi: parse Shopee commission report CSV".

### Task 2: Storage — sources, upsert, peeks

**Files:**
- Modify: `backend/app/db.py` (SCHEMA)
- Modify: `backend/app/commission.py`
- Test: `backend/tests/test_commission_store.py`

**Interfaces:**
- Consumes: `parse_report` (Task 1).
- Produces:
  - **Tables in `db.SCHEMA`:**
    - `commission_sources(id TEXT PRIMARY KEY, name TEXT NOT NULL, account_id TEXT UNIQUE, created REAL NOT NULL)`
    - `commission_lines`, with:
      - primary key `(source_id, order_id, item_id, model_id)`
      - one column per parsed key (`raw` stored as JSON text)
      - `imported_at REAL`, `updated_at REAL`
      - index `(source_id, order_time)`
  - `list_sources() -> list[dict]`. Each source is `{id, name, account_id, account_name, lines, first, last, updated}`, where `first`/`last` are the min/max `order_time` and `updated` is the max `updated_at`. App-account sources come first, then others by name.
  - `source_for_account(account_id: str) -> dict`: gets or creates the account's source, named after the account.
  - `create_source(name: str) -> dict`: an "other" source with id `CS0001…`, from `afstore.products.next_id(c, "CS")`.
  - `rename_source(sid: str, name: str) -> dict` and `delete_source(sid: str) -> None` (removes its lines).
  - `save_lines(sid: str, lines: list[dict], now: float) -> dict`: returns `{"new": n, "updated": m, "same": k}`. "Updated" means any parsed field (including raw) differs; `imported_at` is kept and `updated_at` changes only on an update.
  - `load_lines(source: str, since: str | None, until: str | None) -> list[dict]`, where `source` is a source id or `"all"` (every app-account source). Each line gets `account_id` attached (from its source). Bounds are inclusive local time strings.
  - Peeks:
    - `set_peek(uid: str, name: str, lines: list[dict], now: float) -> None`
    - `get_peek(uid: str, now: float) -> tuple[str, list[dict]] | None`: None after `PEEK_TTL = 7200` seconds.
  - Errors: `source_not_found` (404) and `source_name_taken` (400, param `name`).

- [ ] **Step 1: Write the failing tests.** Use the `tmp_path`/`MEDIA_ROOT` + `db.init()` fixture pattern from `tests/test_offers.py`:
  - `test_save_then_resave_counts_new_updated_same`: save the sample → `{"new": 8, "updated": 0, "same": 0}`. Change O4's status to `Dibatalkan` in the bytes and save again → `{"new": 0, "updated": 1, "same": 7}`. Then `load_lines(sid, None, None)` has 8 lines and O4 is `cancelled`.
  - `test_lines_of_two_sources_never_mix`: save the sample into an account source and into `create_source("Akun Live")`; `load_lines` of each returns 8 lines, and `"all"` returns only the account's 8.
  - `test_load_lines_by_time`: with since `2026-12-12 00:00:00` and until `2026-12-12 23:59:59`, the 2026-12-11 line O7 is left out (7 lines).
  - `test_source_for_account_is_stable`: two calls give the same id, and the name equals the account's name (create an account through `app.accounts` like `tests/test_accounts.py` does).
  - `test_delete_source_removes_its_lines`.
  - `test_peek_expires`: `set_peek("U1", "f.csv", lines, now=1000)`; `get_peek("U1", 1000 + 7199)` is not None; `get_peek("U1", 1000 + 7201)` is None; `get_peek("U2", 1000)` is None.
- [ ] **Step 2: Run them.** `uv run pytest -q tests/test_commission_store.py`. Expected: FAIL.
- [ ] **Step 3: Implement** the schema and the functions above. Peeks live in a module-level dict guarded by a `threading.Lock`.
- [ ] **Step 4: Run** `uv run pytest -q tests/test_commission_store.py tests/test_commission_parse.py tests/test_migration.py`. Expected: PASS. Then run ruff.
- [ ] **Step 5: Commit** with the message "Komisi: report sources, idempotent line upsert, peeks".

### Task 3: Summary — pure aggregation

**Files:**
- Modify: `backend/app/commission.py`
- Test: `backend/tests/test_commission_summary.py`

**Interfaces:**
- Consumes: line dicts from Task 1/2.
- Produces:
  - `@dataclass(frozen=True) class Filters`, with fields (default None or False):
    - `since: str | None`, `until: str | None`
    - `shop_id: str | None`, `l1: str | None`, `l2: str | None`
    - `status: str | None`, `offer: str | None`, `buyer: str | None` (`new|existing`)
    - `pct_min: int | None`, `pct_max: int | None`
    - `channel: str | None` (`live|video|social|other`)
    - `mine: bool = False`
  - `channel_of(platform: str) -> str` (the Global Constraints rule).
  - `summarize(lines: list[dict], f: Filters, match: dict[str, dict] | None, prev_lines: list[dict] | None, covered_prev: bool) -> dict`.
    - `match` maps item_id → `{product_id, name, videos, posted, helper_pct}`, or is None when the source isn't matched.
    - `mine` filters to items in `match`.
    - Filters apply to `lines` before anything is counted, except `since`/`until`, which the loader already applied.
  - **Returned dict:**
    - `tiles`: `{orders, items_sold, sales, commission, rate, new_buyers, cancel_rate, cancelled_lines, refund, unpaid_orders, unpaid_sales, mine_commission, matched_products}`
      - `rate` = commission/sales×100, or 0 when sales is 0
      - `orders` = distinct `order_id` among counted lines
      - `new_buyers` = distinct orders with buyer `new`
      - `mine_*` are None when `match` is None
    - `prev`: the same tile keys over `prev_lines` when `covered_prev`, else None.
    - `series`: `{"unit": "hour"|"day", "points": [{key, sales, commission, orders}]}`. Hours `"00".."23"` (all 24, zeros included) when the counted lines span one local day, else every day from the first to the last (`YYYY-MM-DD`) with zeros.
    - `heatmap`: `[{day, hour, orders}]` when `unit=="day"`, else None.
    - `pct_groups`: `[{pct, sales, commission, items, stores}]`, sorted by pct, one per integer rate present.
    - `channels`: `[{channel, raw: [str], sales, commission, orders}]` for all four channel keys (zeros kept, so the UI can grey them out).
    - `split`: `{shopee, xtra}` (sums of `com_shopee` and `com_xtra`).
    - `stores`: `[{shop_id, name, type, products, sold, sales, commission, rate, cancel_rate}]`, sorted by commission desc.
    - `categories`: `[{name, sales, commission}]`, by l1, or by l2 within `f.l1` when it is set.
    - `offers`: `[{offer, sales, commission}]`.
    - `delay`: `[{bucket, orders}]`, buckets `1m,5m,15m,1h,1d,more`; minutes from click to order per distinct order; lines without a click are left out.
    - `products`: `[{item_id, shop_id, name, store, pct, pct_lo, pct_hi, sold, sales, commission, rate, cancel_rate, app}]`.
      - `pct` = the rate carrying the most sales; ties go to the higher rate.
      - `app` = the `match` entry or None.
    - `filters`: `{stores: [{shop_id, name}], l1: [str], offers: [str]}`, from the lines before filtering.
  - "Counted" in every money/order figure means status in (`pending`, `completed`), unless `f.status` asks for another status, in which case only that status counts.

- [ ] **Step 1: Write the failing tests** on the parsed fixture. Take the counted lines as O1 (two items), O2, O3, O6 and O7, and use `Filters()` with no time bounds unless a test says otherwise.
  - `test_tiles_count_pending_and_completed_only`:
    - `orders == 5` (O1, O2, O3, O6, O7)
    - `sales == 10000+20000+5000+30000+10000+4000`
    - `commission == 1800+3600+150+0+1800+680`
    - `unpaid_orders == 1`, `unpaid_sales == 8000`
    - `cancelled_lines == 1`, `cancel_rate == round(1/8*100, 1)`, `refund == 9800`
    - `new_buyers == 1`
  - `test_rate_is_zero_without_sales`: summarize `[]` → tiles `rate == 0`, and every list is empty or all zeros. Nothing raises.
  - `test_pct_groups_by_integer_rate`: 18% holds O1/I1, O2 and O7 (sales 40000); 3% holds O3 (5000); 0% holds O6; 17% holds O1/I5.
  - `test_product_rate_is_the_one_with_most_sales`: I2 has `pct == 18`, `pct_lo == 3`, `pct_hi == 18`.
  - `test_channels_group_platform`: live, video and social come from the three Platform values; `other` is zero. `raw` lists the original strings.
  - `test_series_is_hourly_for_one_day_and_daily_for_more`: with only the 2026-12-12 lines, `unit == "hour"`, 24 points, and point `"00"` sales == 10000+20000+4000. With all lines, `unit == "day"`, 2 points, and `heatmap` is not None.
  - `test_delay_buckets_by_order`: O1 (40 s) → `1m`; O2 (2 h 10 min) → `1d`; O3 is left out.
  - `test_filters_store_pct_channel_and_mine`:
    - `shop_id="S2"` leaves O6 only among counted lines.
    - `pct_min=17, pct_max=18` drops O3 and O6.
    - `channel="social"` leaves the O1/I5 line.
    - `mine=True` with `match={"I1": {...}}` leaves I1 lines, and `mine_commission` equals their commission.
  - `test_prev_only_when_covered`: `covered_prev=False` → `prev is None`; True → a dict with the same keys as `tiles`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** `Filters`, `channel_of` and `summarize` (plus small private helpers). Round money to whole rupiah and percents to 1 decimal.
- [ ] **Step 4: Run the tests.** Expected: PASS. Then run ruff.
- [ ] **Step 5: Commit** with the message "Komisi: summary payload (tiles, series, groups, stores, products)".

### Task 4: Routes and matching

**Files:**
- Modify: `backend/app/main.py` (routes, near the Riset produk section)
- Modify: `backend/app/commission.py` (`match_for`)
- Modify: `web/src/i18n/errors.ts`, `web/src/lib/serverText.ts` (new codes)
- Test: `backend/tests/test_commission_api.py`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `match_for(item_ids: set[str], account_ids: set[str]) -> dict[str, dict]`. Each entry is `{product_id, name, videos, posted, helper_pct}`, where:
    - `product_id` comes from `product_links.item_id`, and `name` from `products`
    - `videos` = jobs with that product, `status='done'` and `account_id` in `account_ids`
    - `posted` = how many of those jobs have a `posts` row
    - `helper_pct` = `json_extract(link_stats.data,'$.commission_pct')` or None
  - **Routes:**
    - `GET /api/commission/sources` → `list_sources()`
    - `POST /api/commission/sources` with body `{name}` → `create_source`
    - `PATCH /api/commission/sources/{sid}` with body `{name}` → `rename_source`
    - `DELETE /api/commission/sources/{sid}` → `{"deleted": sid}`
    - `POST /api/commission/upload`: multipart `file` plus form `target`, which is one of:
      - `account:<A…>`
      - `source:<CS…>`
      - `new:<name>`
      - `peek`

      Returns `{source, new, updated, same, lines, first, last}`, where `source` is the source id or `"peek"`. Errors: a non-`.csv` file gets the existing `unsupported_file` code; a parse error gets 400 `commission_csv_bad`; an unknown account gets 404 `account_not_found` if that code exists (else add `commission_account_unknown`).
    - `GET /api/commission/summary?source=<id|all|peek>&since=&until=&shop_id=&l1=&l2=&status=&offer=&buyer=&pct_min=&pct_max=&channel=&mine=0|1` → the `summarize` dict plus:
      - `source: {id, name, account_id, matched: bool, first, last}`
      - `range: {since, until}`: the local strings used

      How it computes them:
      - `since`/`until` epoch → local strings.
      - The previous window is the same length right before `since`. It counts as covered when the source has ≥1 line on every local day of that window. No bounds → no prev.
      - `mine=1` is ignored when the source isn't matched.
      - A missing peek → 404 `commission_peek_gone`.

- [ ] **Step 1: Write the failing tests** with `TestClient(main.app)` and the fixture CSV:
  - `test_upload_to_account_then_summary_matches_products`:
    - Create an account and a product with a link `item_id="I1"`.
    - Insert a done job with that `product_id` and `account_id` (use `db.insert_job` as other tests do).
    - Upload with `target=account:<id>`; the response has `new == 8`.
    - The summary of that source has `source.matched` true, and the I1 product's `app.videos == 1`.
  - `test_reupload_is_idempotent`: a second upload gives `new == 0` and `same == 8`, and the summary tiles don't change.
  - `test_peek_is_not_saved`: upload with `target=peek`, then `GET /api/commission/sources` is empty. `summary?source=peek` works, has `source.matched == false`, and its products have `app is None`.
  - `test_other_source_is_not_matched_and_mine_is_ignored`: `target=new:Akun Live`; `summary?...&mine=1` still counts every line.
  - `test_bad_csv_is_400_with_code`: the body's `code == "commission_csv_bad"`.
  - `test_members_cannot_use_commission`: as an admin (copy the role-override pattern from `tests/test_access.py`), `GET /api/commission/sources` → 403.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** `match_for` and the routes. Read the upload with `await file.read()` or `file.file.read()` (≤ ~20 MB; no temp file). Add the new codes in both languages to `web/src/i18n/errors.ts`, and params in `serverText.ts`.
- [ ] **Step 4: Run** `uv run pytest -q` (whole backend) and `uv run ruff check app tests`. Expected: all pass, including `test_server_text.py::test_every_error_code_is_worded_in_the_dashboard`.
- [ ] **Step 5: Commit** with the message "Komisi: owner routes for sources, upload, summary with product matching".

### Task 5: Web lib and strings

**Files:**
- Create: `web/src/lib/commission.ts`, `web/src/lib/commission.test.ts`
- Create: `web/src/i18n/commission.ts`. Modify: `web/src/i18n/index.ts` (register `commission`), `web/src/i18n/shell.ts` (nav label `commission`: "Commission" / "Komisi").

**Interfaces:**
- Consumes: the summary JSON shape (Task 3/4).
- Produces (`web/src/lib/commission.ts`):
  - TypeScript types `CommissionSummary`, `CommissionSource`, `Tiles`, `ProductRow`, `StoreRow`, `ChannelRow`, `SeriesPoint` that mirror Task 3's dict exactly.
  - `type CommissionFilters = { source: string; range: Range | null; shop_id?: string; l1?: string; l2?: string; status?: string; offer?: string; buyer?: 'new' | 'existing'; pct?: [number, number]; channel?: 'live' | 'video' | 'social' | 'other'; mine?: boolean }`
  - `summaryUrl(f: CommissionFilters, matched: boolean): string`: `/api/commission/summary?...`. It omits empty values and sends `mine=1` only when `matched && f.mine`.
  - `rpShort(n: number, lang: 'en' | 'id'): string`:
    - id: `Rp30,5 jt`, `Rp161,8 rb`, `Rp1,2 M`, `Rp950`; a trailing `,0` is dropped (`Rp10 rb`)
    - en: `Rp30.5M`, `Rp161.8k`, `Rp1.2B`
  - `pctText(n: number, lang): string`: one decimal, `,` in id (`13,5%`), trailing `,0` dropped (`18%`).
  - `deltaPct(now: number, prev: number | null | undefined): number | null`: null when prev is null or 0.
  - `storeProducts(rows: ProductRow[], shopId: string): ProductRow[]`: that store's rows, commission desc.
  - `PCT_PRESETS: { key: string; range: [number, number] | null }[]` = all / 0% `[0,0]` / 1–9% `[1,9]` / 10–14% `[10,14]` / ≥15% `[15,100]`.
  - `targetValue(t: { kind: 'account'; id: string } | { kind: 'source'; id: string } | { kind: 'new'; name: string } | { kind: 'peek' }): string` → `account:<id>` | `source:<id>` | `new:<name>` | `peek`.

- [ ] **Step 1: Write the failing tests** in `commission.test.ts`:
  - `rpShort(30538180,'id') === 'Rp30,5 jt'`
  - `rpShort(10000,'id') === 'Rp10 rb'`
  - `rpShort(950,'id') === 'Rp950'`
  - `rpShort(30538180,'en') === 'Rp30.5M'`
  - `pctText(13.5,'id') === '13,5%'`, `pctText(18,'id') === '18%'`
  - `deltaPct(120, 100) === 20`, `deltaPct(1, 0) === null`, `deltaPct(1, null) === null`
  - `summaryUrl` with source `A`, no range, `mine` true and `matched` false → no `mine` param; with `matched` true → contains `mine=1`; with `pct` `[15,100]` → `pct_min=15&pct_max=100`; with range `{from: 1, to: 2}` → `since=1&until=2`
  - `storeProducts` filters by shop and sorts by commission desc
  - `targetValue({kind:'new', name:'Akun Live'}) === 'new:Akun Live'`
- [ ] **Step 2: Run them.** `cd web; node --test src/lib/commission.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the lib. Write `web/src/i18n/commission.ts` with every string the page needs (Tasks 6–8), taking the Indonesian wording from the mockup. `en` is the shape and `id` copies its keys.
- [ ] **Step 4: Run** `node --test src/lib/commission.test.ts` and `npx tsc -b`. Expected: PASS and no type errors.
- [ ] **Step 5: Commit** with the message "Komisi: web helpers, types and strings".

### Task 6: Page shell — route, nav, sources, upload, filters, tiles

**Files:**
- Create: `web/src/pages/Commission.tsx`, `web/src/components/commission/UploadDialog.tsx`, `web/src/components/commission/Tiles.tsx`
- Modify: `web/src/App.tsx`: add the route `/commission` and a NAV item `{ to: '/commission', k: 'commission', icon: <lucide "Coins"> }` after research. Exclude `/commission` from the phone bottom tabs, like `/research` is.
- Modify: `web/src/pages/Dashboard.tsx`: for the owner only, a small "Komisi" link card visible on phones (`md:hidden`) that opens `/commission`.

**Interfaces:**
- Consumes: `api`, `upload` from `web/src/lib/api.ts`; `useRangeChoice`/`DateRangePicker`/`LIST_PRESETS`/`listRange` (as in `web/src/pages/Jobs.tsx`); Task 5 lib; `useActiveAccount` from `web/src/lib/activeAccount`.
- Produces: `Commission` default export. Its page state is `CommissionFilters` (Task 5), held in the URL search params (so back/forward keep it, like the Jobs tab). The source defaults to the sidebar's active account source when one exists, else the first source.

- [ ] **Step 1: Build the page shell:**
  - **Header:** title, then a sub line "<source name> · data <first>–<last> · diupload <updated>".
  - **Source select:** the app-account sources, then "Semua akun video", the other sources, and the peek when present.
  - **"Upload laporan" button.**
  - **Empty state** when there are no sources and no peek.
  - **Source menu (⋯):** rename (a name field) and delete. Delete confirms first: "Hapus sumber X dan N baris? Tidak bisa dibatalkan."
- [ ] **Step 2: Build `UploadDialog`:**
  - Picks a file (also drag-drop onto the page) and shows its name and size.
  - Three choices: app account (select of `GET /api/accounts`), another source (select plus "+ Sumber baru…" with a name field), and "Lihat saja".
  - Posts with `upload()` and `target = targetValue(...)`.
  - A toast says "N baru · M diperbarui · K sama" (or "ditampilkan, tidak disimpan").
  - Then it switches the page to that source (or `peek`) and invalidates `['commission']` queries.
- [ ] **Step 3: Build the filter rows:**
  - **Date:** `DateRangePicker` with key `commission-range`, fallback `{preset: 'all'}`.
  - **Channel chips** from `summary.channels`. A channel with 0 orders is disabled; each chip shows its order count.
  - **Komisi % chips** from `PCT_PRESETS`. A tap on a % bar (Task 7) sets an exact `[p,p]`, shown as its own active chip.
  - **Selects:** store (`summary.filters.stores`), category, offer type, buyer.
  - **"Produk saya saja" chip:** only when `summary.source.matched`.
  - **Active filter chips** with ✕ each, plus "Hapus semua" when 2 or more are set.
  - Switching to an unmatched source clears `mine`.
- [ ] **Step 4: Build `Tiles`**, 8 tiles:
  - Komisi (highlighted), Penjualan, Rate efektif, Pesanan (sub: items sold), Pembeli baru, Batal (sub: lines · refund), Belum dibayar.
  - The 8th tile is "Dari produk saya" when matched, else a "Klik" tile reading "—" with the sub "tidak ada di file CSV".
  - Each tile shows `deltaPct` vs `prev` when `prev` exists, else "vs periode sebelumnya: belum ada data".
- [ ] **Step 5: Check it.**
  - Run `npx tsc -b` and `npm test`. Expected: pass.
  - Run `npm run build`. Expected: ok.
  - On the running dashboard (`http://localhost:8000/commission`, already serving `web/dist`), upload the fixture CSV as "Lihat saja" and confirm the tiles show numbers. Take one screenshot. **Do not upload to a real account source.**
- [ ] **Step 6: Commit** with the message "Komisi: page, upload dialog, filters and tiles".

### Task 7: Charts

**Files:**
- Create in `web/src/components/commission/`: `SeriesBars.tsx`, `Heatmap.tsx`, `PctBars.tsx`, `HBars.tsx`, `Split.tsx`
- Modify: `web/src/pages/Commission.tsx`, `web/src/index.css` (`--chart-sales`, light and dark)

**Interfaces:**
- Consumes: the summary (Task 4) and filter setters (Task 6).
- Produces:
  - `HBars({ rows: {key: string; name: string; value: number; label?: string; tip?: string; color?: string}[]; selected?: string; onPick?: (key: string) => void })`: horizontal bars with a name column, value label and tooltip. Task 8 reuses it.

- [ ] **Step 1: Build the charts.** Follow the style of `web/src/components/dashboard/DayBars.tsx` and the dataviz skill rules: one axis, a recessive grid, tooltips on hover and focus, 2px gaps, a table fallback via `aria-label`.
  1. **`SeriesBars`:** sales per hour/day with the Penjualan/Komisi/Pesanan switch; the peak value is labelled.
  2. **`Heatmap`:** day × hour orders, a single-hue `--chart-tiktok` ramp. Only when `heatmap` is set.
  3. **`PctBars`:** sales next to commission per integer %, both in Rp on one axis. Tapping sets `pct=[p,p]`; tapping again clears it.
  4. **"Toko teratas":** top 10 by commission plus "Lainnya (n toko)". A tap picks the store for the panel (Task 8); it does not filter the page.
  5. **"Per channel"**, Shopee vs XTRA `Split`, "Kategori & tipe penawaran" and "Klik → pesanan" delay. The channel card has a note listing the raw Platform values.
- [ ] **Step 2: Lay them out like the mockup:**
  - two columns (series + %), then (stores + store panel)
  - then 4 small cards, 2×2 below 1400px
  - a single column below 1100px
  - on phones the charts are at least 180px tall
- [ ] **Step 3: Check it.** Run `npx tsc -b && npm test && npm run build`, then check light and dark on the dashboard with the peek. Run the dataviz validator for `--chart-sales` together with the other chart tokens, in both modes. Expected: ALL CHECKS PASS.
- [ ] **Step 4: Commit** with the message "Komisi: charts (series, heatmap, % groups, stores, channels, split, delay)".

### Task 8: Tables, store panel, add to Products

**Files:**
- Create: `web/src/components/commission/StorePanel.tsx`, `web/src/components/commission/CommissionTables.tsx`
- Modify: `web/src/pages/Commission.tsx`

**Interfaces:**
- Consumes: `summary.products`, `summary.stores`, `storeProducts` (Task 5), `HBars` (Task 7); `POST /api/product-imports` with body `{urls: [string]}`.

- [ ] **Step 1: Build `StorePanel`**, beside "Toko teratas":
  - Title "Produk di <store>" and a sub line "<type> · n produk · komisi X dari penjualan Y (rate%)".
  - A table of that store's products:
    - name, plus L2 under it
    - Komisi %, with `pct_lo–pct_hi` under it when they differ
    - Terjual, Penjualan, Komisi, Batal
    - Di aplikasi, when matched
  - Shows the first 8 rows with "+ n produk lagi".
  - A "Filter halaman ke toko ini" toggle sets `shop_id`.
  - The default store is the filter's store, else the top store.
- [ ] **Step 2: Build `CommissionTables`** with Produk/Toko tabs, a search box and sortable headers (`web/src/components/SortHead.tsx` if it fits):
  - **Produk** columns: Produk (+store), Komisi % (+range), Terjual, Penjualan, Komisi, Rate efektif, Batal, and Di aplikasi when matched. Di aplikasi shows one of:
    - `✓ n video · m posted`, linked to `/products/<product_id>`
    - plus a warning tag "Akun 11%" when `helper_pct` rounds to a different value than `pct`
    - or a "+ Tambah ke Produk" button that posts `https://shopee.co.id/product/<shop_id>/<item_id>` to `/api/product-imports` and toasts.
  - **Toko** rows expand into that store's products with the same columns as the panel.
  - 25 rows, then "Tampilkan semua".
- [ ] **Step 3: Check it.** Run `npx tsc -b && npm test && npm run build`. Use the peek on the dashboard: pick a store and check the panel, expand a Toko row, sort a column, and search. **Don't press "Tambah ke Produk"** (it changes real data); check its request URL by reading the code.
- [ ] **Step 4: Commit** with the message "Komisi: product and store tables, store panel, add to Products".
