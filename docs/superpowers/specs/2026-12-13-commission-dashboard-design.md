# Komisi page: our own Shopee affiliate dashboard

## Why

Shopee's affiliate dashboard ("Laporan Performa", "Performa Produk" in the app) runs a day or more
behind. The order report CSV that the owner downloads from affiliate.shopee.co.id is out much sooner.
The owner wants:
- everything Shopee's dashboard shows, built from that CSV, with better charts;
- more filters and views than Shopee's dashboard has (the commission % view in particular);
- for the Shopee account that the Chrome helper scrapes with (the "video account"), every order
  matched against the app's saved products and videos.

The owner also sometimes drops in a CSV from another account (e.g. the live-only account) just to look
at it. Those files get no matching.

Owner's words: "everything from the screenshot is to copy to our dashboard, but not the visual, we can
make better ones". They chose to build it in this app, not as a separate site.

## The input

`AffiliateCommissionReport_<yyyymmddhhmm>.csv` from affiliate.shopee.co.id, downloaded by hand:
- UTF-8 with a BOM, 48 columns with Indonesian headers. Some headers contain Shopee's own typos;
  match them exactly: `Tipe toko.`, `Nama Barange`, `Kampanye Partnerr`, `Status Pemebelian`.
- One row per order line (order × item × variant). The sample has 8,956 rows, 7,686 orders, all
  ordered on 12 Dec, and is 4.8 MB.
- **Unique key: (`ID Pemesanan`, `ID Barang`, `ID Model`).** No duplicates in the sample.
- Times are local (WIB) strings `YYYY-MM-DD HH:MM:SS`.
  - `Waktu Terselesaikan` is empty or `--`.
  - `Waktu Klik` can be days before the order. 29 rows have no click time.
- Money columns are plain numbers, some with decimals. Percent columns look like `18.00%`.
- `Status Pesanan`:
  - `Tertunda`: pending; commission still being confirmed.
  - `Belum Dibayar`: buyer hasn't paid; commission 0.
  - `Dibatalkan`: cancelled; quantity 0.
  - Later exports may also say completed (the "selesai" family); treat any status that isn't one of
    the three above as completed and keep the raw text.
- `Catatan Produk` says why, e.g. "Pesanan tidak memenuhi S&K".
- Commission %: `Persentase Komisi Shopee pada Produk` + `Persentase Komisi XTRA pada Produk` = the
  product's rate.
- `Total Komisi per Produk(Rp)` is the line's commission and `Komisi Bersih Affiliate (Rp)` is after
  MCN fees. The sample has no MCN, so the two are equal.
- Columns we use: `Nama Toko`, `ID Shop`, `Tipe toko.`, `ID Barang`, `Nama Barange`, `ID Model`,
  `L1/L2/L3 Kategori Global`, `Harga(Rp)`, `Jumlah`, `Tipe Penawaran`, `Nilai Pembelian(Rp)`,
  `Jumlah Pengembalian Dana(Rp)`, `Status Pemebelian` (`Baru` = new buyer, `Ada` = existing),
  `Platform`.
- `Platform` is the sales channel. In the sample it is `Shopeelive-Shopee` on every line (it's the
  live account).
- Columns that are always empty for this owner today: `Tag_link1..5` (Sub IDs) and `Content Type`.

**What the CSV cannot give.** Say these plainly on the page; don't make them up:
- **Clicks.** Shopee's "Klik 9,8RB" counts every click. The CSV only has the click time of orders
  that converted. There is no Klik tile.
- **Buyers.** There is no buyer id, so there is no "Pembeli" count. We show orders and new buyers
  (`Baru`) instead.

## Goals

1. **Upload a CSV** on the Komisi page (drag-drop or pick a file) and choose where it goes:
   - **One of the app's accounts** (Accounts page; today only "Akun UTAMA"). These are the video
     accounts. The lines are saved and matched with that account's products, videos and helper
     readings (see 7 and 10). There will be more than one video account later. Each has its own
     Shopee affiliate account and its own invite-based commission rates.
   - **Another saved source**, by name, e.g. "Akun Live". The lines are saved, with no matching.
   - **Just look**: the page shows the file, nothing is saved. A peek stays available until the
     backend restarts or for 2 hours, so filters keep working while the owner looks.
2. **Saving is idempotent.** Re-uploading an overlapping or newer export upserts on
   (source, order id, item id, model id): status, quantity, money, commission and note take the
   newer file's values. Nothing is counted twice. After the upload, show "N new lines, M updated,
   K unchanged".
3. **Filters**, which every number, chart and table follows:
   - **Date range** of order time: the app's DateRangePicker with Kemarin / 7 hari / 30 hari /
     custom.
   - **Source**: one app account, all app accounts together, another saved source, or the peek.
     It starts on the sidebar's active account.
   - **Channel**, from the `Platform` column, like the Semua / Shopee Video / Media Sosial tabs on
     Shopee's own report. The raw value is kept and grouped as:
     - Shopee Live (contains "live")
     - Shopee Video (contains "video")
     - Media Sosial (Facebook, Instagram, TikTok, YouTube, WhatsApp, Telegram and the like)
     - Lainnya

     The groups show their order counts, and empty ones are greyed out. The sample only has
     `Shopeelive-Shopee`. The exact strings of the other channels are unknown until a video-account
     file comes in, so the grouping must be easy to extend, and an unknown value shows under its raw
     name rather than vanishing. `Content Type` is stored too; it is empty in the sample.
   - **Store**, **category** (L1, then L2), **status** and **offer type**.
   - **Buyer**: new or existing.
   - **Commission %** range.
   - **"In my products"**, only on sources that are matched.
4. **Number tiles:**
   - orders
   - items sold
   - sales (Rp)
   - commission (Rp)
   - effective rate (commission ÷ sales)
   - new buyers
   - cancel rate
   - unpaid (orders and Rp)

   Each tile shows the change vs the previous period of equal length when the source has data for
   it. Definitions:
   - Sales and commission count pending + completed lines; unpaid and cancelled are separate.
   - The cancel rate is cancelled lines ÷ all lines.
5. **Charts.** All hand-built SVG in the style of `DayBars`, following the dataviz skill: one axis,
   recessive grid, tooltips on hover and tap, a table fallback.
   - **Sales over time**: per hour when the range is one day (like Shopee's Grafik Penjualan), per
     day otherwise. A switch picks sales / commission / orders.
   - **Day × hour heatmap** of orders, when the range is 2 days or more.
   - **Commission % groups**: for each rate (0%, 1–5%, 6%, 8–12%, 15–17%, 18%, 19%+; groups follow
     the data), show sales next to commission, with item and store counts. Tapping a group sets the
     % filter.
   - **Per channel**: commission, sales and orders per channel group. Tapping a channel filters to it.
   - **Shopee vs XTRA**: how much of the commission came from Shopee's % and how much from XTRA/seller
     %.
   - **By store**: top 10 by commission plus "lainnya", replacing Shopee's logo grid with ranks and
     numbers. Picking a store shows **its products** in a panel beside it:
     - rate % (a range when variants or promos differ)
     - sold, sales, commission, cancel %
     - the app match
     A button filters the whole page to that store. The owner dropped the product map and asked for
     products by store instead.
   - **By category** (L1, drill into L2) and **by offer type**.
   - **Click → order delay**: how many orders came within 1 min, 5 min, 15 min, 1 h, 1 day, longer.
6. **Tables**, sortable, with search:
   - **Products**: name, store, rate %, sold, sales, commission, effective rate, cancel %. On matched
     sources there is also an app-product column (see 7).
   - **Stores**: rank, name, type (Mall/Preferred), products, sold, sales, commission, rate. A store
     row expands into its products, in the same columns as the store panel.
   - A product's rate is the rate most of its sales came at. When its lines differ, the range shows
     under it.
7. **Matching**, on app-account sources only:
   - **How it matches.** Match `ID Barang` against `product_links.item_id`, then take the product.
   - **The products table** shows for each product:
     - the app product's name, linked to its page
     - its done videos and posted videos **made for that account** (jobs with that `account_id`)
     - **report rate vs helper rate**: the % in the CSV next to the % the Chrome helper last read
       for the same item *while logged in as that account* (see 10). A difference gets a mark, e.g.
       "18% here, helper saw 11%". Rates are invite-based and differ per account.
   - **Not in Products yet.** A product with no match gets a "Tambah ke Produk" button. It adds
     `https://shopee.co.id/product/<ID Shop>/<ID Barang>` through the existing add-links flow
     (`imports.py`).
   - **The "In my products" filter** and a tile: "from your products: Rp X of Rp Y commission".
8. **Who and where:**
   - The page is `/commission`, called "Komisi" ("Commission" in English).
   - It is **owner only**, on the server and in the app.
   - Desktop: a sidebar item.
   - Phones: a "Komisi" card on the Dashboard links to it, because the bottom bar is full. *My call.*
9. **Both languages**, `en` and `id`, like every page.
10. **The helper records which Shopee account it read each commission with.** The owner asked for this:
    the scraped commission differs per account because some rates come by invite.
    - **The account in the browser.** The helper learns which app account its browser is logged
      into on Shopee:
      - It reads the logged-in Shopee username from an answer the Shopee or affiliate page itself
        loads, and matches it to `accounts.shopee_username`.
      - If it can't find one, it uses an account picked in the helper's settings.
      - If neither is known, it doesn't send commission readings and says why in its popup.
    - **Readings saved per item and account.** Commission readings (`commission`, `commission_pct`,
      `no_offer`) are stored per (item, account), not per item as in `link_stats` today. Public
      numbers (sold, price, rating, creators) stay per item; they are the same whoever looks.
    - **Old readings go to Akun UTAMA.** The 366 readings saved so far all came from it, the only
      account today.
    - **Where commission shows.** Research, Products and Toko show the commission of the sidebar's
      active account. When that account has no reading for an item but another account does, they
      show the other one, labelled with its account name. A new account's numbers never silently
      pass as another's.
    - **Asking the helper.** "Ask the helper for commission" (the offers queue) asks for the active
      account. The helper only answers when its browser is logged into that account.

## Non-goals (for now)

- **Downloading the CSV automatically** through the Chrome helper. It could come later, since the
  helper already runs on Shopee pages.
- **Sub ID per video.** That means writing V0175 into `Tag_link1` of each video's affiliate link so
  orders can be credited to a video and account. It is a separate step after this page. The page
  already reads and stores `Tag_link1..5` so it can use them then.
- **Click counts, buyer counts, payouts and withdrawals.** The CSV doesn't have them.
- **Reading other Shopee exports** (click report, video report).

## Anti-goals

- A peek must never end up in saved data. A file saved into one source must never show up in another.
- An order counted twice after uploading overlapping files.
- Matching shown on a source that isn't an app account. Item ids can match by chance, and the owner
  said only video accounts should be matched.
- One account's commission rate shown as another account's.
- Made-up numbers for things the CSV doesn't have (clicks, buyers).

## Approaches

The owner picked where it lives:
1. **A page in this app** (chosen). Matching needs the saved products, links and videos, which live in
   this database. Login, roles, the date picker and the chart style already exist. The Chrome helper
   could fetch the CSV later.
2. **A separate site.** It would have its own login and would have to copy or call into this app's
   products for matching. It would only be worth it to share the dashboard with people who must not
   see the video side, and roles already cover that.

How the work is split (*my call*):
- **The backend parses and stores.** A new module `backend/app/commission.py` parses the CSV and
  upserts into two new tables:
  - `commission_sources` (id, name, account_id: the app account, or null for other sources, created)
  - `link_offers` (item_id, account_id, commission, commission_pct, no_offer, at), replacing the
    commission keys of `link_stats` (goal 10)
  - `commission_lines`: typed columns for everything in "Columns we use", the 5 tag columns, the
    raw status/note text, `imported_at`, `updated_at`, and the whole row as JSON, so new uses don't
    need a re-upload.
- **One summary endpoint.** It takes the filters and returns everything the page draws: tiles,
  series, groups, top lists, tables.
  - Aggregation runs in SQLite (saved sources) or in Python over the peek's in-memory rows (peek).
  - One endpoint keeps the page to one request per filter change.
  - A month of data is about 300k lines, which SQLite handles with indexes on
    (source_id, order_time), store and item.
- **The web page** `web/src/pages/Commission.tsx`, with chart pieces in
  `web/src/components/commission/`. It uses SVG, like the Dashboard, and adds no chart library.

## Settled after the builder check (my calls unless the data says so)

- **Video and posted counts are per app product.** Count the product's jobs with status done, and how
  many of those have a row in `posts`. Two links of one product both point to the same counts.
- **One source per app account, matched per account.** "All app accounts" adds up their lines. Each line
  matches against its own account's videos and helper rates, so nothing is counted twice. This replaces
  the earlier "one matched source" call: the owner said there will be several video accounts.
- **Change vs the previous period** shows only when the source has lines on every day of that
  previous window. Otherwise the tile shows no change rather than a misleading one.
- **Times are WIB, stored as given.** Keep the CSV's local time as text `YYYY-MM-DD HH:MM:SS` (it sorts
  and buckets by prefix). The PC runs in WIB, so the date picker's local days map straight onto it.
- **"Pesanan tidak memenuhi S&K" lines are already cancelled**: all 19 are `Dibatalkan`. Pending lines
  count at the commission the CSV shows.
- **Refunds:** in the sample, every line with `Jumlah Pengembalian Dana(Rp)` is cancelled (185 of
  191) and its sales value is 0. So sales need no refund netting. The refund total is shown as a
  small figure beside the cancel rate.
- **Peeks: one per user.** A new peek replaces that user's previous one. It lasts 2 hours or until the
  backend restarts.
- **Re-upload never deletes.** Lines missing from a newer export stay. A line counts as "updated" when
  any stored field from the CSV changed. The import and update timestamps don't count.

## Left to the builder

- Exact endpoint names, payload shapes and table column names.
- How the upload shows progress (the file is a few MB; parsing takes about a second).
- The exact % group edges, as long as 0% stays its own group and each group shows its range.
- How a source is renamed or deleted (owner only; deleting asks first and removes its lines).
- Empty states: no sources yet ("upload your first report") and a filter with no lines.
