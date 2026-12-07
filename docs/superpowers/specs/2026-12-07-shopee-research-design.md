# Shopee product research in the helper extension

Date: 2026-12-07. Status: approved by the user on 2026-12-07.

## Why

The owner picks which Shopee items (seller links) to promote in affiliate videos. Shopee's
search page hides the real numbers ("1RB+ Terjual/Bln") although its own API sends exact
counts, and the commission numbers are only on the affiliate portal, one product at a time.
Today the upload report's seller-link list shows a bare "Item 27940212585", which gives no
basis to choose links even though each video may carry only a limited number of them.

The goal: see the exact numbers right on Shopee's search cards, collect the interesting
items with their commission, save them to the app's products, and see the numbers again
where links are chosen (upload report, Products page).

## Goals

1. On `shopee.co.id/search`, every product card shows exact stats read from the
   `search_items` answer the page loads anyway.
2. A collapsible table panel on the Shopee page lists the items the user put in it (Pilih on a
   card, or Ambil semua), with tick boxes. (User decided 2026-12-07: not every item seen; the
   others only feed their cards.)
3. Ticked items, on "Baca komisi" (or every item on the current results page, with "Get all"), get their
   affiliate offer page opened one at a time to read creators and commission.
4. Collected data stays in the browser; each item is removed 3 days after its data was
   collected. Only a **Save** the user
   presses sends ticked items to the app. Per new item the user picks "new
   product" or an existing product (search). Items already in the app get their numbers
   updated.
5. The upload report's seller-link rows and the Products page's link rows show seller name
   and the numbers; the report's sort gains "highest commission" and "most sold/month".

## Non-goals

- "Peluang Seller" score and "Tren Produk" (sales history over time). Only the latest
  numbers and when they were captured are kept.
- Creating affiliate short links. "Link Affiliate" just opens the offer page.
- Any data source other than what the user's own logged-in Chrome loads.

## Anti-goals (a failure even if it works)

- Making Shopee requests of our own, hiding automation, spoofing, solving captchas, rotating
  accounts, or crawling fast. The extension only reads answers the pages load anyway, opens
  at most one Shopee tab at a time at a human pace, and stops on login/verify pages, as the
  helper does today.
- Breaking Shopee's page (hooks must never throw into the page).
- Two queues opening Shopee tabs at the same time.

## Constraints

- Lives in the existing helper (`extension/`, MV3). Card stats, table and offer reading work
  without the app running and without an extension key; only Save needs the app and key.
- Browser storage (`chrome.storage.local`) holds collected rows until saved or cleared.
- Raw samples of both responses and one search results list are in `extension/samples/`
  (gitignored; never commit them, they hold session ids).
- Backend changes follow the app's patterns: FastAPI in `backend/app/main.py`, access rules in
  `backend/app/access.py`, product storage in `store/afstore` (shared with the engine).
- Dashboard: React, i18n in `web/src/i18n/*.ts` (en + id), existing Material 3 look.

## Data sources (verified against the samples)

**Search** — `https://shopee.co.id/api/v4/search/search_items?...` (any page/offset), one
entry per product in `items[]` (59 in the sample):

| Column | Field |
|---|---|
| Name | `item_card_displayed_asset.name` |
| Shop id / item id | `shopid` / `itemid` (also under `item_data`) |
| Seller | `item_data.shop_data.shop_name` |
| Total sold | `item_data.item_card_display_sold_count.historical_sold_count` |
| Sold / month | `item_data.item_card_display_sold_count.monthly_sold_count` |
| Price | `item_data.item_card_display_price.price` ÷ 100000 (the current selling price) |
| Revenue / month | sold per month × price (computed) |
| Likes | `item_data.liked_count` |
| Location | `item_card_displayed_asset.shop_location` |
| Listed | `item_data.ctime` (unix seconds) → "3 tahun · 28 Jan 2023" |
| Rating | `item_data.item_rating.rating_star` |
| Ad | `adsid` not null |
| Photo | image id from the item (for the card in the table and the saved product) |

Use the exact counts, never the `*_text` fields (the sample shows 308,539 vs "1RB+").

**Offer page** — the extension opens
`https://affiliate.shopee.co.id/offer/product_offer/<item_id>`; the page itself requests
`https://affiliate.shopee.co.id/api/v3/offer/product?item_id=<item_id>`. Under `data`:

| Column | Field |
|---|---|
| Creators (dipromosikan) | `affiliate_promoted_last_7days` (string → number) |
| Commission Rp | `commission` ("Rp47.464" → 47464) |
| Commission % | `commission_rate.max_commission_rate` ("17%" → 17) |
| Seller (fallback) | `batch_item_for_item_card_full.shop_name` |

Cross-check from the sample: Rp279.199 × 17% = Rp47.464.

## Approaches considered

1. **Add to the current helper (chosen).** Reuses the response hook, the one-tab-at-a-time
   queue and the login/check stop; one extension to install; one queue so two tools never
   open Shopee tabs together.
2. Separate extension: shareable without the app, but duplicates the queue and lets two
   extensions open Shopee tabs at once.
3. Everything in the app (table in the dashboard): history, but browsing Shopee would need
   the app running, and the user mainly looks at the numbers while on Shopee.

The user picked 1, with a Save button into the app's Products.

## Design

### Extension

- **Hooks.** Extend `page-hook.js` (MAIN world, already patches `fetch`/XHR and never throws)
  to also pass on `search_items` answers. Add `affiliate.shopee.co.id` to the content-script
  matches and host permissions, and pass on `/api/v3/offer/product` answers there. Read from
  the answer first; the offer page falls back to page text only if no answer was seen (as
  the product page falls back to `og:` tags today).
- **Cards.** A content script on search pages decorates each card (`li[data-sqe="item"]`) once
  its product link (`-i.<shopid>.<itemid>`) appears. Cards render lazily while scrolling, so
  watch the list with a MutationObserver. Match by item id, not by position or class names.
  The overlay shows: Ad tag, total sold, sold/month, revenue/month, likes, creators*,
  commission Rp*, commission %*, location, listed date, a tick box and "Link Affiliate"
  (opens the offer page in a new tab). *Empty until the offer page was read.
  Look (user decided, 2026-12-07): the shop name on top, then one line per number (icon, label
  left, value right), in the old tgtools collector's orange palette and the helper's Roboto
  Flex; the panel and save dialog use the same palette.
- **Table panel.** A collapsible panel on Shopee pages listing every item collected (newest
  search first), with tick boxes, "Get all" (tick all + read offers), "Save", "Clear".
  Items from further result pages and new searches are added to the same list (deduped by
  item id; later numbers replace earlier ones).
- **Storage** (user decided). Collected rows live **only in the browser**
  (`chrome.storage.local`), keyed by item id, with `seen_at` and `offer_at` timestamps.
  Nothing reaches the app unless the user presses Save. **Each item has its own 3-day
  timer** (user decided), counted from when that item's data was collected (its offer page
  opened, or, for an item never opened, when it was seen on a search page). When an item's
  timer runs out, only that item is removed; other items stay. Collecting it again restarts
  its timer. The check runs on the helper's existing alarm and when the panel opens. "Clear"
  is a separate manual button that removes all rows. Saving does not remove a row; it just
  marks it "saved" until its timer runs out.
- **Offer queue.** Ticking only marks an item (user decided, 2026-12-07, after trying it: a
  tick that opened a tab at once was unwanted). The panel's "Baca komisi (N)" queues the offer
  pages of the ticked items, skipping those read in the last 24 hours. The background opens one page at a
  time (same tab handling, timeout and verify/login stop as today; add the affiliate
  portal's login path to the stop check), reads the answer, closes the tab. Pace: the
  existing "Open all now" gap of a few seconds between pages. The existing app-driven
  name/photo queue and this offer queue share one slot: never two Shopee tabs at once;
  user-ticked offer pages go first.
  - *Tab (call made in design):* offer pages open in one **visible** tab that is reused, like
    "Open all now", because the user started the run and can watch or stop it. Closing the tab
    stops the run.
  - *State (call made in design):* one shared state for both queues: one badge, one Resume. A
    login/check page pauses both. Resume and the offer queue must work with the app offline;
    the status report to the app stays best-effort, as today.
  - *Login vs no offer (call made in design):* a redirect away from `/offer/product_offer/` on
    the affiliate portal (e.g. a login page) is treated as a check: stop and wait for the user.
    An offer answer with a non-zero `code`, or no `data`, marks the row "no affiliate offer"
    and the run goes on. The builder captures the real logged-out and no-offer cases once
    and adjusts the patterns.
- **Get all** (user decided): goes only through the items shown on the current results page
  (the page's own `search_items` answer, up to 60), never the whole table. It skips items
  whose offer was read in the last 24 hours (call made in design). The panel shows progress
  ("12 / 59") and a Stop button.

### App

- **Storage.** Per Shopee item (= one product link), keep the latest stats: total sold,
  sold/month, price, revenue/month, likes, location, listed time, rating, creators,
  commission Rp, commission %, plus `stats_at` (when captured). Seller name goes in the
  existing `product_links.seller`, **only when it is empty** (call made in design: a seller
  typed on the Products page wins, as names and photos do in `fill_from_page`). Shape (columns vs a `link_stats` table) is the builder's
  call; it lives in `store/afstore/schema.sql` with a migration for existing databases.
- **Save endpoint.** A new extension endpoint (needs the extension key, owner/admin, listed
  in `access.py`) takes a list of items, each with its numbers and a target: existing
  product id, or "new". Items whose item id is already a link: update numbers and seller.
  New items on an existing product: add a link (`https://shopee.co.id/product/<shop>/<item>`).
  New items as new products: same path as `fill_from_page` today (name via LLM, photo
  download, cover title), which is slow, so run them in the background like product imports
  and report progress.
- **Save panel.** In the extension, Save first asks the app which ticked items are already
  links; for the rest each row offers "New product" or "Existing product" with a search box
  (`GET /api/products/search`).

### Dashboard

- **Upload report** (`web/src/components/upload/ReportPanel.tsx`): each seller-link row shows
  seller · location, then `17% · Rp47.464/sale · 2.000 terjual/bln · 409 creator`, then
  "data from 12 Dec". Creators read as competition (a warning sign, not a plus). Sort gains
  "highest commission" and "most sold/month" (`web/src/lib/links.ts`).
- **Products page** (`web/src/components/products/ProductLinks.tsx`): the same numbers on each
  link, plus total sold, revenue/month, likes and listed date.
- Links without stats look as they do today.

## Left to the builder

- Exact storage shape and migration; endpoint names and payload.
- Panel and card overlay styling (must stay readable on Shopee's page and not cover its
  buttons).
- How the save panel shows background progress for new products.
- Tests: pure parsers for both responses (fed from the samples, which stay local), store and
  endpoint tests in the backend, sort/format tests in web.
