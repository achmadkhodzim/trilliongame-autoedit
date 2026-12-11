# Workflow UX: counts, products ↔ videos, days, team

Date: 2026-12-12. Owner-approved choices from a mockup session (mockups in `.superpowers/brainstorm/1120-1797018620/content/`, not committed).

## Why

The owner's daily check is: new unedited takes → jobs → ready to upload → how many posted → how many left, and "what got done today, per product". Today the dashboard (`web/src/pages/Dashboard.tsx`), Upload, Products and the edit page (`JobDetail.tsx`) hold the data but don't connect it:

- Upload's status filter (not posted / Shopee only / TikTok only / both, the "A/B/C") is a dropdown with no counts.
- Product → video takes 3 clicks from a product page; video → product is mostly plain text (Upload rows, edit page header). The only "Open product" link is on the edit page's Cover tab.
- Videos per seller link hide in a pop-up.
- The dashboard has a "Needs you" card for review work but upload work is one tile ("Still to post").
- The edit page spreads product, account, status and posts over 5 tabs.
- The owner will hire employees (role `uploader`) and wants them to have a task list.

Success: the owner can answer each step of the daily check, for today or any past day, by product, without hunting; every product and video is one click from the other; an employee opens the app and knows what to do.

## Goals

1. Same stage counts everywhere. Every live count links to exactly those videos; a past day's numbers are opened through the by-product table, whose rows expand to exactly those videos (builder's-check call: Upload/Jobs date filters don't match event dates, so day tiles don't link out).
2. Any day (or range) can be looked at per product: what happened, and what was waiting.
3. Product ↔ video is always one click both ways.
4. Upload shows the A/B/C counts and can group by product.
5. Employees get a "Today" task list filled from their accounts, with a daily target the owner sets; the owner sees team progress per day.

## Non-goals

- No handing out individual videos to people (option B was rejected; may come later if two people share an account).
- No board/kanban view (option B on the dashboard was rejected).
- No new visual style or palette: this is structure and information, using the current tokens (Roboto Flex, navy primary, Shopee/TikTok colours in `index.css`).
- No change to the engine or the voice tool.

## Anti-goals (fail even if it works)

- Counts that disagree between Dashboard, Jobs, Upload and Product pages for the same filters.
- A dashboard so dense the morning check takes longer than today.
- Phone layouts that hide the counts or the product link below the fold.

## Approaches considered (owner picked)

| Area | Options shown | Picked |
|---|---|---|
| Dashboard | A pipeline strip of counts · B board with a column per stage · C table by product | **A + C**: live strip on top, by-product table for a chosen day below |
| By-product list | 1 table, tap a row to open its videos · 2 product cards with thumbnails always shown | **1 table** |
| Past days | only what happened · also what was waiting | **both** (rebuilt from existing timestamps, see below) |
| Upload | 1 count tabs, flat list · 2 count tabs + "By product" switch | **2** |
| Edit page context | 1 slim top bar · 2 card under the video | **1 top bar** |
| Employee tasks | A fills from their accounts + daily target · B owner hands out work | **A** |

## The design

### 1. Stages and counts (shared)

One stage model, defined once and used by every page (put it in one module, e.g. `web/src/lib/stages.ts`, with the same rules on the server if the server counts):

| Stage | Means |
|---|---|
| New takes | take on disk, no job yet, not skipped (`take_arrivals`) |
| Editing | job queued or running |
| Failed | job failed (shown as a note on the "To review" count, as today) |
| To review | job done, not ready |
| Ready to post | ready, no post on any platform |
| Shopee only / TikTok only | posted on one platform |
| Posted both | posted on both |

"Not OK" on TikTok (a `posts` row with `not_ok=1`) counts as handled for TikTok, the way Upload treats it today; keep that rule as it is in `uploadState`/`uploadStats`.

All counts respect the active account (sidebar picker) and the member's account scope, as lists do today.

A video counts under its own product (`jobs.product_id`) everywhere a stage or post count appears. The product page's per-link "used in n videos" is a different number (a post can carry another product's links) and keeps that label so the two never read as the same thing.

Takes have no product until a job exists, so "New takes" is an account-level count only: it appears in the dashboard strip, not on product pages or in the by-product table.

### 2. Dashboard

Top to bottom:

1. **Right now** strip (live, ignores the date): New takes · Editing · To review (with failed count) · Ready to post · Posted one platform only (Shopee only n, TikTok only n). Each number links to the filtered list (takes queue, Jobs tab, Upload tab).
2. **On a day** header: `‹ Thu 10 Dec ›` stepper, chips Today / This week / Pick dates (reuse `DateRangePicker` presets).
3. Day tiles: Edited (with "n marked ready"), Posted Shopee, Posted TikTok, and a 14-day bar chart ending at the chosen day; clicking a bar selects that day.
4. **Waiting at end of that day** (only when the chosen day is not today): the same stage counts as the strip, rebuilt for that moment.
5. **By product** table for the chosen day/range: product (photo + name, links to product), Edited, Shopee, TikTok, Still to post (now, and "then" when looking back). Sortable. Tapping a row opens its videos underneath as thumbnails with V-id and post state; each opens the edit page.
6. **Team** table (owner only, when any uploader exists): see section 6.
7. Existing parts stay where they still help (TakeQueue, Running/queue, ResourceMonitor for the owner, recently finished). Keep "Needs you" lists for failed and missing-link jobs below the strip.

Rebuilding a past day uses existing timestamps: `take_arrivals.first_seen/skipped`, `jobs.created/finished/ready`, `posts.reported_at`. Known gap, accepted: a re-run overwrites `finished`, and deleted jobs vanish, so old days can shift slightly. Show no warning; mention it in the code comment.

### 3. Upload page

- Replace the status `Select` with tabs: Not posted · Shopee only · TikTok only · Posted both · All, each with its count. Counts follow search, account, product and date filters.
- Add a List / By product switch (remembered in localStorage like the sort). By product: a header row per product with photo, linked name, and "n not posted · n on Shopee · n on TikTok"; its videos under it, sorted as chosen. Mobile cards group the same way.
- The product name in every row/card links to the product page.

### 4. Product page (`ProductDetail.tsx`)

- Hero: add counts next to the existing KPIs: videos, on Shopee, on TikTok, still to post.
- Move the videos section to right under the hero, full width, with tabs and counts: Editing · To review · Ready, not posted · Posted · All. Thumbnails open the edit page directly (no VideoPanel dialog step).
- Links table: the "Videos" column shows up to 4 mini thumbnails and "n videos"; clicking opens the existing list (keep `LinkVideosDialog` for the full list).
- `ProductVideosDialog` tabs get counts too.

### 5. Edit page (`JobDetail.tsx`)

- A slim bar above the tabs, always visible, on every tab: `‹ V0101 ›` (previous/next video in the current review queue), product chip (photo + name → product page), account, stage badge, Shopee/TikTok post state (filled = posted), "n more to review". Wraps to two lines on phones.
- The Overview tab becomes "Details" (status steps, timings, log, transcript); its product, account and posts parts move into the bar. Changing the product ("Wrong product?") opens from the product chip.

### 6. Employees: "Today" and targets

- Uploader home (`/` for role `uploader`) becomes **Today**: name, their accounts, a progress bar "Posted today n / target" split Shopee/TikTok, then two task rows with counts and a Start button:
  - Review n → goes through to-review videos one by one (the existing review flow with "Ready & next").
  - Post n (Shopee n, TikTok n left) → goes through ready videos on the Upload flow, one by one.
  When a queue is empty, say so and show the next one. (Builder's-check call: the mockup's "Fix" row is dropped. Not-OK reports have no "rechecked" state, so the count would only grow; add it later with that state if needed.)
- Owner sets a daily post target per member on the Members page (number, empty = no target). Store it on the user.
- The target and every "posted" number in Today and Team count **platform posts** (owner's decision): a video posted on Shopee and TikTok counts 2. A TikTok "not OK" report does not count as a post (as `uploadStats` does today).
- Owner dashboard **Team** table for the chosen day: who, reviewed, posted Shopee, posted TikTok, target progress, last active. "Posted" counts `posts.reported_by`. "Reviewed" needs a new `jobs.ready_by` (user id set when marking ready; old rows stay empty and count for nobody). "Last active" = latest of their sessions/posts/ready marks.

### Labels

Bilingual as today (EN/ID via `i18n`). Stage names in Indonesian are the builder's call, matching existing Upload/Jobs wording where a term already exists.

## Build order

Ship in four parts, each usable alone:

1. Shared stages + Upload tabs with counts + By product switch + product links in rows.
2. Product page and edit-page top bar.
3. Dashboard: right-now strip, day stepper, by-product table, past-day backlog.
4. Employees: `ready_by`, targets on Members, Today page, Team table.

## Left to the builder

- Whether counts are computed in the browser from the existing lists or by a new server endpoint (lists may get large; a server endpoint is fine if it keeps one set of rules).
- Exact component split, chart component reuse (`DayBars`), and sort defaults.
- Indonesian wording, empty states, loading states.
- Mockup fidelity: mockups are wireframes; follow the existing design tokens and spacing, at least 11px for any text.
