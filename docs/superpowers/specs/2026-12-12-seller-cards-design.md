# Toko view: shop cards with money numbers

Short design. The owner picked option A of the mockup
`.superpowers/brainstorm/1120-1797018620/content/sellers-v3.html` (not committed). This replaces the
Sellers ("Toko") view built in the seller-links plan.

## Why

The owner called the first Toko view ugly and "not informative at all". It showed only counts: products,
links, posted videos and last used. They asked me to assume what they want. My assumption, which they
accepted by picking A: they open Toko to decide **which shop's links go in the next videos**. That
decision rests on these numbers:
- commission per sale
- how much the shop sells
- how many other creators push it
- price
- whether the shop is Official
- what they have and haven't used yet

## Goals

- **Four tiles at the top**, for the active account:
  - shops: total, used, never used
  - active links not used yet, and how many shops have them
  - highest commission per sale, and which shop pays it
  - best seller: sold per month, and which shop
- **"Peluang" strip**: up to 4 shops never posted (posted videos = 0) that have at least one active
  link, highest commission first. Each card shows:
  - name, product count, rating
  - commission Rp/sale and %
  - sold per month and creators
  - Clicking a card puts the shop name in the search box and opens that shop's card.
- **A card per shop:**
  - avatar letter, name, Official badge, city, rating, product and link counts
  - six number boxes:
    1. commission (up to Rp, % range)
    2. sold per month
    3. other creators
    4. price range
    5. your videos and last posted date
    6. unused links "x / y" with a bar
- **Opened shop: a product table**, one row per product of that shop, best commission first. Columns:
  - product photo and name
  - best commission Rp and %
  - sold per month
  - creators
  - price
  - your videos and last date
  - unused "x dari y"
  - a "Buka" button that opens the product page
  - A "belum pernah" (never used) tag shows on products with 0 posted videos.
- **Filters:** search (shop name, or the name of any of its products), plus chips Official, Belum pernah
  dipakai (never used) and Ada link belum dipakai (has unused links).
- **Sort:** Komisi tertinggi (default), Paling laris, Diposting terbanyak, Link belum dipakai terbanyak,
  Terakhir dipakai, Nama A-Z.
- **Phone (375px):** the number boxes wrap 3 × 2. The opened shop shows one small card per product
  instead of the table. No sideways scroll. Touch targets ≥ 44px.
- Every string in `en` and `id`.

## Numbers (all from data the app already has, no server change)

The money numbers use a seller's **active** links only. Posted videos still come from `/api/sellers`, so
inactive links' videos count, as before.

| Number | Rule |
|---|---|
| Commission Rp/sale | max `stats.commission`; links with `stats.no_offer` give no commission |
| Commission % | min–max `stats.commission_pct`, same `no_offer` rule; one value when min = max |
| Sold per month | sum `stats.sold_month` |
| Other creators | max `stats.creators` (the busiest link), so one creator is not counted twice |
| Price | min–max `stats.price` |
| Rating | average `stats.rating` weighted by `sold_month` (weight 1 when it is missing) |
| Unused links | active links with `posts` 0, out of active links |
| Your videos / last | `/api/sellers` counts (unchanged) |
| Product row "best link" | the shop's active link for that product with the highest commission; tie → higher `sold_month` |
| Product row sold per month | sum over that product's active links of the shop |

A value with no data shows "–", never 0. While `/api/sellers` is loading or has failed:
- the "used / never used" numbers, the Peluang strip and the Belum pernah dipakai chip wait (show "…",
  or "–" with the existing note);
- the sorts that need counts fall back to name, as today.

Compact numbers: `fmtNumber(n, { notation: 'compact', maximumFractionDigits: 1 })`, e.g. "94,9 rb".
Rupiah uses the existing `rp()` from `lib/productTable.ts`.

## Non-goals

- New data from Shopee.
- Per-account money numbers (commission is the shop's, not the account's).
- Charts.
- Saving the sort choice.
- The product page and the report picker stay as they are.

## Anti-goals

- A "0" that really means "no data" or "still loading".
- Summing creators.
- Showing a no-offer link's old commission.

## Approaches considered

- **A, shop cards (picked):** number boxes per shop, opening to a product table. It reads well on a
  phone and puts the money first.
- **B, one dense table:** faster to scan 64 shops, but it needs a phone fallback anyway, and it hides
  the per-product view.
- **Keep the old rows and only add columns:** rejected. It's the same "counts only" feeling, and it is
  too wide for a phone.

## Left to the builder

- The exact Tailwind classes, matching the app's existing cards and chips. No new colours: commission
  uses the existing success/green token, unused counts the existing warn token, Official the existing
  badge style.
- The avatar colour comes from a hash of the shop key, picked from existing chart/accent tokens.
- The pure functions go in `web/src/lib/sellers.ts` and get node tests. The view stays in
  `web/src/components/products/SellersView.tsx`.
