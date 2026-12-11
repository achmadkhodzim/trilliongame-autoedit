# Seller links: sellers view, link list rework, link picker that scales

Date: 2026-12-12. Follows `2026-12-12-workflow-ux-design.md` (parts 1 and 2 shipped; Dashboard and Employees still to come).

## Why

The owner dislikes three link screens:

- The product page's seller links table: 10 columns, every link weighted the same, reads like a spreadsheet. The new mini thumbnails in its Videos cell overlap the "used in n videos" text.
- The pop-up that opens from "used in n videos": it covers the page and has to be closed to get back.
- The report panel's link picker: every active link of the platform as a big row in one scrolling box. Fine at 7 links, painful at 30, unusable at 100+.

They also want to see their work by seller: a seller usually carries several of their products, and they want to see how many videos went out per seller.

Data today (live DB, 12 Dec): 49 products, 230 links, 64 sellers; 32 sellers carry more than one of the owner's products (HEURA Official Store: 18 products, 24 links, 21 posted videos). Most links on one product: 30 (24 sellers). Every link has `seller` and `shop_id`.

## Goals

- See sellers across all products: seller → its products → that seller's links for each product, with videos counted.
- A product's link list that compares links quickly, on PC and phone, with no pop-up for videos.
- Reporting a post stays one or two taps however many links a product has.

## Non-goals

- No seller grouping inside one product's page (owner said no).
- No charts here (the bar-chart option B was not picked).
- Almost no backend work: links come from `/api/products` (with `posts`, `last_post`, `by_account`, `stats`, already scoped to the active account) and `/api/links/{lid}/videos`. Two small read-only additions only (see "Counting", our call).

## Anti-goals

- A list that grows without bound on screen (100+ rows, or 40+ thumbnails under one link).
- A seller's or link's video count that disagrees with the count shown elsewhere for the same thing.

## Approaches considered (owner picked)

- Product page links: A grouped by seller (not wanted), F link cards, G slim table. **Owner picked F and G with a switch between them.**
- Sellers: E, a "Sellers" switch on the Products page (seller → products → links). **Picked.** B, bar charts per seller, not picked.
- Report picker: C suggested picks + search, D search-first compact list. **Picked C.**

Mockups: `.superpowers/brainstorm/1120-1797018620/content/seller-view.html`, `link-table.html`, `seller-links.html` (C).

## The design

### 1. Products page: Products | Sellers switch (E)

- A segmented switch at the top of the Products page: Products (today's page, unchanged) | Sellers. Remembered in localStorage like the Upload view.
- Sellers list: one row per seller (keyed by `shop_id`, falling back to the seller name): name, location when known, and totals: products, links, videos (sum of `posts` over its links), last used (latest `last_post`).
- Search box (seller name) and filter chips: Official only (seller name contains "Official", our call), Has unused links (a link with 0 posts). Sort: videos (default), links, products, last used, name.
- Open a seller → its products (photo, name linking to `/products/<id>`, and for this seller only: links, videos, last used). Open a product → that seller's links for it, as compact link rows (same row as the product page's slim table, without move/remove).
- Long lists: the first 20 sellers, then "Show all n"; inside a seller the first 10 products, then "show all".
- The sidebar account picker scopes what Products shows today; the Sellers view follows the same data, so counts are per active account wherever `/api/products?account=` already scopes them.

### 2. Product page: link list as Cards or Table (F + G)

- A Cards | Table switch above the list, remembered in localStorage. Phones always get cards.
- Table (G): 6 columns: link (photo, listing title, seller · price), commission, sold/mo, videos, last used, open arrow. Sortable as today. Clicking a row opens it underneath: commission amount, creators, total sold, rating, added date, per-platform and per-account counts, its videos, and the actions (open, update data, move, remove).
- Cards (F): one card per link. Line 1: photo, listing title, seller · location · price, open and ⋯ (actions). Line 2: commission, sold/mo, creators, rating, and a "n videos ▾" pill or "never used", plus last used. The pill opens the videos under the card.
- Filter chips stay (All / Shopee / TikTok) and gain "Never used". Update data, add link, move and remove keep working as now.
- Videos under a link (both views): the newest 8 thumbnails in one row, never more. Each opens `/jobs/<id>`; a video of another product carries a "video of X" label. When there are more than 8, "See all n →" scrolls to this product's Videos section and filters it to this link with a removable "Link: …" chip (the stage tabs then count only that link's videos).
- The `LinkVideosDialog` pop-up is removed from the product page. (The Upload page's uses, if any, are checked by the builder and left alone.)

### 3. Report panel: suggested picks + search (C)

- At the top: "Suggested", the links the platform's default order puts first (Shopee: most sold/month; TikTok: fewest videos), up to the platform's link limit (`limits[platform]`; 3 when the platform has no limit). One button, "Use these n", ticks them in that order; each can also be ticked alone.
- Under it: a search box (listing title, seller, item id) and filter chips: Official, Never used, Commission ≥ 10%.
- The full list is folded: "Show all n links, grouped by seller". Rows there are one line (small photo, title, seller, commission · sold/mo), not today's big rows.
- Everything else stays: picked order numbers, the limit counter, Copy links, other products' links via "Add from product", removed links still shown ticked.

### Counting (our calls, from the builder check)

- **A seller's "videos" are distinct videos**, not a sum of link counts: one video can carry several links of the same seller, so summing `posts` would overcount (HEURA Official: 24 links, 21 videos). The same goes for a product row inside a seller. This needs a small read-only endpoint, e.g. `GET /api/sellers?account=`, that returns per seller (and per seller × product) the distinct posted jobs and last report time, with the same account scope as `posts.link_stats`.
- Link rows keep the existing per-link `posts` (platform posts, scoped to the active account), as today.
- The videos under a link follow the active account too, so the thumbnails match the pill. If `/api/links/{lid}/videos` has no account filter yet, add one.
- Seller key: platform + `shop_id`, falling back to the seller name when `shop_id` is missing. Today every link has a `shop_id`, there are no TikTok links and no two shops share a name, so this only matters later.
- Inactive links: their videos still count (they really went out); the "links" total and the "never used / has unused links" filters look at active links only. There are no inactive links today.
- "Official" is a name check ("Official" in the seller name). Good enough for now; a better signal can replace it later.
- The "Link: …" filter on the product's Videos section uses the job ids from `/api/links/{lid}/videos`.

## Build order

1. Report panel picker (C): the one that breaks first as links grow.
2. Product page link list (F + G, inline videos, filter to link).
3. Sellers view (E).

Each part ships on its own. Where this goes against the Dashboard (part 3 of the earlier design) is the owner's call.

## Left to the builder

- Exact column widths, card spacing, icons; follow the existing Material 3 tokens, Shopee/TikTok colours, 44px phone targets, text ≥ 11px.
- Whether the Sellers view lives in `Products.tsx` or a new component file.
- How "Official" is detected beyond the name check, if a better signal shows up in the link data.
