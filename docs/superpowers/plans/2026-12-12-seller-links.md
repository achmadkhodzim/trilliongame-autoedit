# Seller Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make seller links scale: a report link picker with suggested picks and search, a product link list as Cards or Table with each link's videos inline, and a Sellers view on the Products page.

**Architecture:** Mostly web work on top of `/api/products` (links with `posts`, `last_post`, `by_account`, `stats`, scoped by `?account=`). Two small read-only backend additions: `GET /api/sellers?account=` gives distinct posted videos per seller and per seller × product, and `/api/links/{lid}/videos` gains `?account=`. Pure helpers in `web/src/lib/` carry the rules and the tests; components stay thin.

**Tech Stack:** FastAPI + SQLite (`backend/app`, pytest, ruff); React 19 + TS + TanStack Query + Tailwind v4 + shadcn (`web/`, `node --test`, tsc, oxlint).

**Spec:** `docs/superpowers/specs/2026-12-12-seller-links-design.md`

## Global Constraints

- Build order: report picker (C), then product link list (F + G), then Sellers view (E). Each part ships on its own.
- No seller grouping inside one product's page. No charts.
- Counts follow the sidebar's active account wherever `/api/products?account=` already scopes them; the videos under a link follow it too.
- A seller's (and a seller × product's) "videos" are **distinct** posted videos, never a sum of link `posts`.
- Seller key: platform + `shop_id`, falling back to the seller name when `shop_id` is missing.
- Inactive links: their videos still count; the "links" total and "never used / has unused links" filters look at active links only.
- "Official" is a name check: "Official" in the seller name, case-insensitive.
- Videos under a link: the newest 8, never more; "See all n →" when there are more than 8.
- Lists never grow without bound: Sellers show 20 then "Show all n"; inside a seller, 10 products then "Show all".
- Bilingual: every new string in `en` and `id` of its namespace file under `web/src/i18n/`. No new colours or fonts; Shopee/TikTok use `shopee`/`tiktok` tokens (`text-on-shopee`/`text-on-tiktok` on filled). Text ≥ 11px; phone touch targets ≥ 44px (`min-h-11 md:min-h-…` / `size-11 md:size-…`).
- Never touch the owner's uncommitted work: `engine/`, `.claude/skills/`, `web/src/i18n/jobDetail.ts`, `web/src/components/ParagraphReview.tsx`, `web/src/lib/cutParts(.test).ts`, `web/src/lib/paragraph(.test).ts`. Stage files by path only.
- Commit messages end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Editing a saved report whose picked links are not among the suggestions: every picked link stays visible with its order number (Task 1 test `pickedFirst keeps picked links outside the suggestions`).
2. A platform with no link limit (`limit === null`) suggests 3; a product with no links of the platform shows no "Use these" button (Task 1 tests on `suggested`).
3. One video carrying two links of the same seller counts once for that seller and once for that seller × product (Task 3 test `test_one_video_with_two_links_of_a_seller_counts_once`).
4. A link with 12 videos shows 8 thumbnails and "See all 12 →"; that filter on the product's Videos section can be removed and the stage tabs count only that link's videos while it is on (Task 4 tests on `newestVideos` and `jobsOfLink`; Task 5 wires them).
5. A phone with "Table" saved still sees cards (Task 4 test on `effectiveLinkView`).

---

### Task 1: Report picker rules (pure)

**Files:**
- Create: `web/src/lib/linkPicker.ts`
- Test: `web/src/lib/linkPicker.test.ts`

**Interfaces:**
- Consumes: `ProductLink` from `web/src/lib/api.ts`; `sortLinks`, `defaultLinkSort` from `web/src/lib/links.ts`.
- Produces:
  - `isOfficial(seller: string | null | undefined): boolean`
  - `sellerKey(l: Pick<ProductLink, 'platform' | 'shop_id' | 'seller'>): string` — `` `${platform}:${shop_id}` `` when `shop_id`, else `` `${platform}:name:${seller.trim().toLowerCase()}` ``, else `` `${platform}:none` ``.
  - `SUGGEST_FALLBACK = 3`
  - `suggested(links: ProductLink[], platform: 'shopee' | 'tiktok', limit: number | null): ProductLink[]` — active links of that platform in `defaultLinkSort(platform)` order, first `limit ?? SUGGEST_FALLBACK`.
  - `type PickChip = 'official' | 'never' | 'commission10'`
  - `matchLinks(links: ProductLink[], query: string, chips: PickChip[]): ProductLink[]` — query matches `item_title`, `seller`, `item_id` (case-insensitive, trimmed; empty matches all); chips AND together: `official` → `isOfficial(seller)`, `never` → `(posts ?? 0) === 0`, `commission10` → `(stats?.commission_pct ?? 0) >= 10`. Order kept.
  - `groupBySeller(links: ProductLink[]): { key: string; seller: string; links: ProductLink[] }[]` — groups by `sellerKey`, groups in order of their first link, `seller` = first non-empty seller name or `''`.
  - `pickedFirst(base: ProductLink[], picked: string[], all: ProductLink[]): ProductLink[]` — `base`, then picked links found in `all` that are not in `base`, in picked order.

- [ ] **Step 1: Write the failing tests** in `linkPicker.test.ts` (`node:test` + `node:assert/strict`, import `./linkPicker.ts`), with a `link(over)` factory giving `{ id, product_id: 'P1', platform: 'shopee', url, seller: null, item_id: null, shop_id: null, active: true, created: 1, posts: 0 }`:
  - `suggested takes the limit in sold/month order`: 5 Shopee links with `stats.sold_month` 10, 50, 30, 0, 40 and limit 3 → ids of 50, 40, 30.
  - `suggested falls back to 3 with no limit` → length 3 from 5 links, `limit = null`.
  - `suggested skips inactive and other-platform links`; `suggested is empty with no links` → `[]`.
  - `suggested on TikTok uses fewest videos`: posts 4, 0, 2 → 0, 2, 4.
  - `isOfficial`: `'HEURA Official Store'` true, `'heura official'` true, `'Toko Heura'` false, `null` false.
  - `sellerKey`: `{shopee, shop_id:'77'}` → `'shopee:77'`; `{shopee, seller:' Toko A '}` → `'shopee:name:toko a'`; neither → `'shopee:none'`.
  - `matchLinks by title, seller and item id`: query `'lychee'` hits `item_title: 'HEURA Blushed Lychee'`; `'official'` hits seller; `'2299'` hits `item_id: '2299'`; `''` returns all.
  - `matchLinks chips combine`: `['official','never']` keeps only an official seller link with 0 posts; `['commission10']` keeps `commission_pct` 10 and 17, drops 9.5 and missing.
  - `groupBySeller keeps first-seen order`: links of shops 1, 2, 1 → 2 groups, first has 2 links.
  - `pickedFirst keeps picked links outside the suggestions`: base [A, B], picked ['C', 'A'], all [A, B, C] → [A, B, C].

- [ ] **Step 2: Run** `cd web; node --test src/lib/linkPicker.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the Produces list in `web/src/lib/linkPicker.ts`.
- [ ] **Step 4: Run** the same command — Expected: all pass. Then `npm test` — Expected: 0 fail.
- [ ] **Step 5: Commit** `git add web/src/lib/linkPicker.ts web/src/lib/linkPicker.test.ts` — "Link picker rules: suggested picks, search, chips, seller groups".

### Task 2: Report panel picker (C)

**Files:**
- Create: `web/src/components/upload/LinkPicker.tsx`
- Modify: `web/src/components/upload/ReportPanel.tsx` (the seller-links column, today lines ~124-200: the sort select, the `blocks` list and `LinkRow`)
- Modify: `web/src/i18n/upload.ts` (en + id)

**Interfaces:**
- Consumes: Task 1 (`suggested`, `matchLinks`, `groupBySeller`, `pickedFirst`, `PickChip`).
- Produces: `LinkPicker({ product, others, platform, picked, limit, busy, onToggle, onUseSuggested, onHideOther })` where `product: Product | undefined`, `others: Product[]` (the blocks after the video's own product), `onToggle(id: string, on: boolean)`, `onUseSuggested(ids: string[])`, `onHideOther(pid: string)`.

Behaviour (spec §3):
- **Suggested** (own product): `pickedFirst(suggested(ownLinks, platform, limit), picked, ownLinks)` as full-size rows (today's `LinkRow` look, order box with picked number). Button "Use these n" (`n` = suggestions count) sets `picked` to the suggestion ids in order, replacing other own-product picks but keeping picks from other products and carried/removed ones; hidden when there are no suggestions or they are already exactly the picks.
- **Search** box (placeholder "Search title, seller or item id") and three toggle chips: Official, Never used, Commission ≥ 10%. While the query is non-empty or a chip is on, show the `matchLinks` hits of the own product as one-line rows (max 20, then "n more, narrow the search"); with no hits, a "No links match" line.
- **Folded full list**: a disclosure "Show all n links, grouped by seller" (closed by default) listing `groupBySeller` of the own product's active links (plus picked inactive ones) as one-line rows under a seller heading (`seller · n links`).
- One-line row: checkbox + order box, small photo (`LinkPhoto` from `components/products/ProductLinks.tsx`), listing title (`linkName`), seller, `commission% · sold/mo` when known; whole row a `label`, `min-h-11 md:min-h-9`. Ticking respects `limit` like today (`disabled` when full and not picked).
- Other products' blocks (`others`): keep `ProductHead` + their links as one-line rows (they are few).
- Keep unchanged: the picked counter and limit text, Copy links, the order hint, "Add from product" search, removed-but-picked links (`missingPicked`) shown ticked. Remove the sort `<select>` (our call: Suggested already uses the platform's default order and the search covers the rest; the spec's "everything else stays" list does not name it).
- Strings (en / id): `suggested` "Suggested" / "Saran"; `useThese(n)` "Use these {n}" / "Pakai {n} ini"; `searchLinks` "Search title, seller or item id" / "Cari judul, toko, atau item id"; `chipOfficial` "Official" / "Official"; `chipNever` "Never used" / "Belum dipakai"; `chipCommission` "Commission ≥ 10%" / "Komisi ≥ 10%"; `noMatch` "No links match" / "Tidak ada link yang cocok"; `moreMatches(n)` "{n} more, narrow the search" / "{n} lagi, persempit pencarian"; `showAllLinks(n)` "Show all {n} links, grouped by seller" / "Lihat semua {n} link, per toko"; `sellerLinks(n)` "{n} links" / "{n} link".

- [ ] **Step 1:** Build `LinkPicker.tsx` and replace the list in `ReportPanel.tsx` with it (`onUseSuggested` replaces own-product picks as above).
- [ ] **Step 2: Verify** `cd web; npx tsc -p tsconfig.app.json --noEmit; npm test; npm run lint` — Expected: tsc clean, 0 fail, no new lint warnings in touched files.
- [ ] **Step 3: Commit** the three files — "Report panel: suggested links, search and chips, full list folded by seller".

### Task 3: Server: `GET /api/sellers` and link videos by account

**Files:**
- Create: `backend/app/sellers.py`
- Modify: `backend/app/posts.py` (`videos_for_link` gains `account`), `backend/app/main.py` (route + `link_videos` passes `account`), `backend/app/access.py` (role rule for `GET /api/sellers`, same roles as `GET /api/products`)
- Test: `backend/tests/test_sellers.py`, `backend/tests/test_posts.py` (one test)

**Interfaces:**
- Produces:
  - `sellers.seller_key(platform: str, shop_id: str | None, seller: str | None) -> str` — same rule as the web `sellerKey` (Task 1).
  - `sellers.seller_videos(s: Scope | None, account: str | None) -> dict[str, dict]` → `{key: {"videos": int, "last_post": float | None, "products": {product_id: {"videos": int, "last_post": float | None}}}}`. Distinct `posts.job_id` per key and per key × the **link's** product; scope and `account` filtered exactly like `posts.link_stats` (`sees_account`, `"none"` = no account, `None`/`""`/`"all"` = all). Link → platform/shop_id/seller/product comes from the product store (`prod.list_products()` links), posts from `db.conn()`.
  - `GET /api/sellers?account=` → `{"sellers": <seller_videos result>}`.
  - `posts.videos_for_link(link_id, s=None, account=None)`; `GET /api/links/{lid}/videos?account=` filters the same way.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_sellers.py`, reusing the `uploader`, `owner`, `ready_job` and `L` fixtures' pattern from `tests/test_posts.py` (copy the fixtures or move them to `conftest.py` if both files need them; give L1/L2 `shop_id='S1', seller='HEURA Official Store'`, L9 `shop_id='S2'` via `add_link(..., shop_id=, seller=)`):
  - `test_one_video_with_two_links_of_a_seller_counts_once`: report r1 on Shopee with [L1, L2] → `sellers["shopee:S1"]["videos"] == 1` and `["products"][P]["videos"] == 1`.
  - `test_seller_counts_videos_across_products`: a second done+ready job r2 (another product) reported with [L9] and r1 with [L1] → `shopee:S1` 1 video, `shopee:S2` 1 video, `last_post` set.
  - `test_sellers_follow_the_account_filter`: r1 on account A → `?account=<other id>` gives `{}` for S1; `?account=all` gives 1.
  - `test_sellers_follow_the_member_scope`: as in `test_link_videos_follow_the_accounts_a_member_sees`, after `scope.set_accounts(uid, [])` the uploader gets `{"sellers": {}}`.
  - `test_seller_key_falls_back_to_the_name`: `seller_key('shopee', None, ' Toko A ') == 'shopee:name:toko a'`, `seller_key('shopee', None, None) == 'shopee:none'`.
  - In `test_posts.py`: `test_link_videos_take_an_account_filter`: after a report on account A, `/api/links/{L1}/videos?account=<A id>` has 1 row and `?account=none` has 0.
- [ ] **Step 2: Run** `cd backend; uv run pytest tests/test_sellers.py tests/test_posts.py -q` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** the Produces list.
- [ ] **Step 4: Run** `uv run pytest -q; uv run ruff check app tests` — Expected: all pass, ruff clean (an existing guard test may require the access rule).
- [ ] **Step 5: Commit** the touched files — "Sellers endpoint: distinct videos per seller and per seller x product; link videos by account".

### Task 4: Product link list rules (pure)

**Files:**
- Create: `web/src/lib/linkList.ts`
- Test: `web/src/lib/linkList.test.ts`

**Interfaces:**
- Consumes: `LinkVideo`, `ProductLink` from `web/src/lib/api.ts`.
- Produces:
  - `type LinkView = 'cards' | 'table'`; `savedLinkView(): LinkView` (default `'cards'`, key `products.linkView`, try/catch like `uploadGroups.savedView`); `saveLinkView(v: LinkView): void`.
  - `effectiveLinkView(saved: LinkView, isPhone: boolean): LinkView` — phones always `'cards'`.
  - `VIDEOS_INLINE = 8`
  - `newestVideos(videos: LinkVideo[]): { shown: LinkVideo[]; total: number }` — one entry per `job_id` (first = newest, since the server sends newest first), `shown` = first 8, `total` = distinct count.
  - `jobsOfLink(videos: LinkVideo[]): Set<string>` — the distinct `job_id`s.
  - `type LinkFilterChip = 'all' | 'shopee' | 'tiktok' | 'never'`; `filterLinkList(links: ProductLink[], chip: LinkFilterChip): ProductLink[]` — `never` = active links with `(posts ?? 0) === 0`.

- [ ] **Step 1: Write the failing tests** (`node:test`): `effectiveLinkView('table', true) === 'cards'`, `('table', false) === 'table'`; `savedLinkView()` is `'cards'` with no storage; `newestVideos` of 12 videos where job j3 appears twice (two platforms) → `total === 11`, `shown.length === 8`, first shown is the first input; `jobsOfLink` size 11; `filterLinkList` with `'never'` drops a link with `posts: 2` and an inactive link with `posts: 0`, keeps an active one with `posts: 0`.
- [ ] **Step 2: Run** `cd web; node --test src/lib/linkList.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it, then `npm test` — Expected: pass, 0 fail.
- [ ] **Step 5: Commit** — "Link list rules: view switch, newest 8 videos, never-used filter".

### Task 5: Product page: videos under a link, filter the Videos section to a link

**Files:**
- Create: `web/src/components/products/LinkVideos.tsx`
- Modify: `web/src/components/products/ProductLinks.tsx` (replace `LinkVideosCell` + dialog), `web/src/pages/ProductDetail.tsx` (`Videos` takes a link filter), `web/src/i18n/products.ts`
- Delete: `web/src/components/products/LinkVideosDialog.tsx` (only ProductLinks imports it today; check again before deleting)

**Interfaces:**
- Consumes: Task 4 (`newestVideos`, `jobsOfLink`, `VIDEOS_INLINE`); Task 3 (`?account=` on link videos); `useActiveAccount`, `accountParam` from `web/src/lib/activeAccount.ts`.
- Produces:
  - `useLinkVideos(linkId: string, enabled: boolean)` in `LinkVideos.tsx` — query key `['link-videos', linkId, account]`, url `/api/links/{id}/videos` plus `?account=` when `accountParam(active)` is set.
  - `LinkVideos({ link, productId, onSeeAll }: { link: ProductLink; productId: string; onSeeAll: (f: LinkFilter) => void })` — one row of up to 8 9:16 thumbnails (newest first) each linking to `/jobs/<id>` (when the role can open job pages, as `LinkVideosDialog` checks with `canOpen`), a "video of X" label when `product_id !== productId`, and "See all n →" when `total > 8`.
  - `interface LinkFilter { linkId: string; label: string; jobIds: Set<string> }` exported from `LinkVideos.tsx`.
  - `Videos({ productId, linkFilter, onClearLink })` in `ProductDetail.tsx`: with a filter, jobs are first narrowed to `linkFilter.jobIds` (stage counts and tabs use the narrowed list) and a removable chip "Link: {label} ✕" sits above the tabs; `onSeeAll` in ProductDetail sets the filter and scrolls the Videos section into view (`id="videos"`).
- Strings (en / id): `seeAllVideos(n)` "See all {n} →" / "Lihat semua {n} →"; `videoOfProduct(name)` "video of {name}" / "video {name}"; `linkChip(label)` "Link: {label}" / "Link: {label}"; `clearLinkFilter` "Show all videos" / "Tampilkan semua video"; `neverUsed` "never used" / "belum dipakai" (reuse an existing string if one fits).

- [ ] **Step 1:** Build `LinkVideos.tsx`; in `ProductLinks.tsx` the Videos cell becomes a "n videos ▾ / never used" toggle that opens `LinkVideos` under the row (table: an extra row spanning all columns), and the dialog import goes.
- [ ] **Step 2:** Lift the filter state to `ProductDetail` and pass `onSeeAll` down through `ProductLinks` (new prop `onSeeAll?: (f: LinkFilter) => void`).
- [ ] **Step 3:** Delete `LinkVideosDialog.tsx` after `grep -rn LinkVideosDialog web/src` shows no other user.
- [ ] **Step 4: Verify** tsc, `npm test`, `npm run lint` — Expected: clean, 0 fail, no new warnings.
- [ ] **Step 5: Commit** — "Product page: a link's newest 8 videos inline, See all filters the Videos section".

### Task 6: Product page: Cards | Table switch and the slim table (F + G)

**Files:**
- Create: `web/src/components/products/LinkSummary.tsx`
- Create: `web/src/lib/useIsMd.ts`
- Modify: `web/src/components/products/ProductLinks.tsx`, `web/src/lib/linkTable.ts`, `web/src/lib/linkTable.test.ts`, `web/src/i18n/products.ts`

**Interfaces:**
- Consumes: Task 4 (`savedLinkView`, `saveLinkView`, `effectiveLinkView`, `filterLinkList`, `LinkFilterChip`); Task 5 (`LinkVideos`, `LinkFilter`); `Segmented` from `web/src/components/Segmented.tsx`.
- Produces:
  - `LinkSummary({ link, product })` — photo (`LinkPhoto`), listing title (`linkName`), `seller · price`, commission, sold/mo, videos (`videoCount`), last used. Used by table rows and by Task 8. No move/remove actions.
  - `SLIM_COLS: LinkCol[] = ['shop', 'commission', 'sold_month', 'videos', 'last_used']` in `linkTable.ts` (the open arrow is a 6th, unsorted column).

Behaviour (spec §2):
- A `Segmented` Cards | Table above the list (md and up only), saved with `saveLinkView`; the shown view is `effectiveLinkView(saved, !useIsMd())`. `useIsMd(): boolean` is new (no such hook exists yet): `matchMedia('(min-width: 768px)')` with a change listener, `false` when `window` is missing.
- Chips: All / Shopee / TikTok / Never used (`filterLinkList`).
- **Table:** the 5 `SLIM_COLS` sortable as today (`sortLinkRows`, `nextLinkSort`) + an open arrow. Clicking a row opens it underneath: commission amount, creators, total sold, rating, added date, per-platform and per-account counts (`accountUseText`), `LinkVideos`, and the actions (open link, update data, move, remove) that the row has today. One row open at a time.
- **Cards:** one card per link. Line 1: photo, listing title, `seller · location · price`, open-link button and a ⋯ menu (update data, move, remove). Line 2: commission, sold/mo, creators, rating, and the "n videos ▾" / "never used" toggle plus last used; the toggle opens `LinkVideos` under the card.
- Update data, add link, move and remove keep working as now. Touch targets 44px on phones.
- Strings (en / id): `viewCards` "Cards" / "Kartu"; `viewTable` "Table" / "Tabel"; `viewLabel` "Show links as" / "Tampilkan link sebagai"; `chipNever` "Never used" / "Belum dipakai".

- [ ] **Step 1: Write the failing test** in `web/src/lib/linkTable.test.ts`: `SLIM_COLS` equals `['shop','commission','sold_month','videos','last_used']`; `sortLinkRows` by `videos` desc still orders by `posts`.
- [ ] **Step 2: Run** `cd web; node --test src/lib/linkTable.test.ts` — Expected: FAIL (no `SLIM_COLS`).
- [ ] **Step 3: Implement** `SLIM_COLS`, `LinkSummary.tsx`, and the switch, table and cards in `ProductLinks.tsx`.
- [ ] **Step 4: Verify** tsc, `npm test`, `npm run lint` — Expected: clean, 0 fail, no new warnings.
- [ ] **Step 5: Commit** — "Product page: links as Cards or a 6-column table, rows open to details and videos".

### Task 7: Sellers rules (pure) and data hook

**Files:**
- Create: `web/src/lib/sellers.ts`
- Test: `web/src/lib/sellers.test.ts`

**Interfaces:**
- Consumes: Task 1 (`sellerKey`, `isOfficial`); Task 3 response shape; `Product`, `ProductLink`.
- Produces:
  - `type SellerCounts = Record<string, { videos: number; last_post: number | null; products: Record<string, { videos: number; last_post: number | null }> }>`
  - `interface SellerProduct { product: Product; links: ProductLink[]; activeLinks: number; videos: number; lastPost: number | null }`
  - `interface SellerRow { key: string; name: string; location: string | null; products: SellerProduct[]; links: number; videos: number; lastPost: number | null; official: boolean; hasUnused: boolean }`
  - `sellerRows(products: Product[], counts: SellerCounts): SellerRow[]` — group every link by `sellerKey`; `name` = first non-empty seller name (else the key's shop id); `location` = first `stats.location`; `links` and `hasUnused` count active links only; `videos`/`lastPost` from `counts[key]` (0 / null when missing), per product from `counts[key].products[pid]`; a product appears under a seller when it has any link (active or not) of that seller.
  - `type SellerSort = 'videos' | 'links' | 'products' | 'last_used' | 'name'` (default `'videos'`); `type SellerChip = 'official' | 'unused'`
  - `filterSellers(rows: SellerRow[], query: string, chips: SellerChip[]): SellerRow[]`; `sortSellers(rows: SellerRow[], by: SellerSort): SellerRow[]` — numbers descending, `name` ascending (locale `id`), ties by name.
  - `SELLERS_SHOWN = 20`, `PRODUCTS_SHOWN = 10`
  - `useSellerCounts()` — `useQuery` key `['sellers', account]`, url `/api/sellers` with `?account=` from `accountParam(active)`, returns `data?.sellers ?? {}`.

- [ ] **Step 1: Write the failing tests:**
  - `sellerRows groups one shop across products`: products P1 (links a, b of shop S1) and P2 (link c of S1, link d of S2), counts `{ 'shopee:S1': { videos: 3, last_post: 50, products: { P1: { videos: 2, last_post: 50 }, P2: { videos: 1, last_post: 10 } } } }` → S1 row: 2 products, 3 links, 3 videos, lastPost 50; P1 product videos 2; S2 row videos 0, lastPost null.
  - `inactive links count for videos but not links`: S1 with one inactive link → `links` excludes it, `hasUnused` ignores it.
  - `filterSellers official and unused`, `filterSellers query matches the name case-insensitively`.
  - `sortSellers by videos then name`, `sortSellers by name ascending`.
- [ ] **Step 2: Run** `cd web; node --test src/lib/sellers.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and `npm test` — Expected: pass, 0 fail.
- [ ] **Step 5: Commit** — "Sellers rules: rows per shop, filters, sorts, counts hook".

### Task 8: Products page: Products | Sellers switch (E)

**Files:**
- Create: `web/src/components/products/SellersView.tsx`
- Modify: `web/src/pages/Products.tsx`, `web/src/i18n/products.ts`

**Interfaces:**
- Consumes: Task 7 (all of it); Task 6 (`LinkSummary`); `useProducts` (already scoped to the active account); `Segmented`.
- Produces: `SellersView({ products }: { products: Product[] })`.

Behaviour (spec §1):
- A `Segmented` Products | Sellers at the top of the Products page, saved in localStorage key `products.view` (default Products). Products view unchanged.
- Sellers view: search box (seller name), chips Official only / Has unused links, a sort select (videos default, links, products, last used, name). One row per seller: name, location when known, products, links, videos, last used. Phones: the same as stacked cards (name line, numbers line).
- Open a seller → its products: photo, name linking to `/products/<id>`, and for this seller only: links, videos, last used. Open a product → that seller's links for it as `LinkSummary` rows.
- First `SELLERS_SHOWN` sellers then "Show all n"; inside a seller the first `PRODUCTS_SHOWN` products then "Show all n". Empty search → "No sellers match".
- Strings (en / id): `viewProducts` "Products" / "Produk"; `viewSellers` "Sellers" / "Toko"; `sellersSearch` "Search seller" / "Cari toko"; `chipOfficial` "Official only" / "Hanya Official"; `chipUnused` "Has unused links" / "Ada link belum dipakai"; `sellerSort` labels for the five sorts; `sellerCols` products / links / videos / last used; `showAllN(n)` "Show all {n}" / "Lihat semua {n}"; `noSellers` "No sellers match" / "Tidak ada toko yang cocok".

- [ ] **Step 1:** Build `SellersView.tsx` and the switch in `Products.tsx`.
- [ ] **Step 2: Verify** tsc, `npm test`, `npm run lint` — Expected: clean, 0 fail, no new warnings.
- [ ] **Step 3: Commit** — "Products page: Sellers view, seller to products to links, distinct video counts".

## After the tasks

- `npm run build` (the dashboard serves `web/dist`). Task 3 adds a route: the dashboard needs a restart — ask the owner, after checking no job runs or is queued and no Chrome helper Update data run is in progress.
