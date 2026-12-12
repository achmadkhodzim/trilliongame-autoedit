# Riset produk (product research page) and link tasks: design

Owner-only page in the dashboard PWA for deciding which seller links are worth pushing (more
videos, ads). The owner sets combined criteria (e.g. sold/month >= 2000 AND videos >= x) and
sees every matching link with its numbers in a sortable table.

## Intent

The owner asked: "make me a new page, called riset produk. in here i can check which potential
links to push, to ads and all. i can see by searching using criteria ... and this page is owner
only." Reading: build a short list of links that sell well and pay well but that we have not
used much yet. Success: in a few taps the owner gets that list and can open the link or its product.

## Goals

- Combined filters (empty = off): sold/month min, videos min and max (max 0 = never used),
  commission % min, commission Rp min, creators max, price min/max, rating min, active only (on by
  default), platform (all/Shopee/TikTok), text search (listing title, product name, seller,
  item id).
- One row per link: photo, listing title, product, seller, platform, sold/month and its trend,
  revenue/month, price, commission % and Rp, potential, creators, rating, ad mark, videos, last
  used, when the numbers were read. Sortable by every numeric column.
- Extras the owner picked:
  - **Belum digarap (untapped) + potensi (potential).** A quick button sets "videos max 0" and sorts
    by potential. Potential = commission Rp × sold/month (Rp/month), with commission Rp falling back
    to price × commission % when Rp is missing. No offer = no potential.
  - **Tanda data basi (stale mark).** Numbers read more than 7 days ago show greyed out with their
    age, plus a "fresh numbers only" filter.
  - **Tren naik/turun (trend).** Sold/month now against the previous reading: arrow, change in units
    and %. It starts filling from the next time the helper reads a link (see history below).
- The page remembers the last filters and sort on this device (localStorage). Named saved
  filters: not wanted.
- Owner only: refused by the API for every other role and hidden from them in the UI.
- Works on desktop (table) and phone at 375px (cards with the same numbers, a sort picker, and
  filters in a collapsible panel).

- **Task list (tugas).** Owner asked on review: "make a task list, i choose all the links, and my
  employee can see it". The owner ticks rows on the research page and makes them tasks; talents
  and uploaders see them.
  - One task = one link, with a **target number of videos** (owner sets it; default 3), an
    **account** (one account, or all accounts) and an optional short note.
  - **Progress counts itself:** distinct videos reported (upload report, `post_links`) with that
    link since the task was made, from that account (any account for an all-accounts task).
    Done when progress reaches the target. Nobody ticks it off.
  - **Who sees it:** talents (on Take saya / My takes: "record a video for this product") and
    uploaders (on the Dashboard: "use this link in the next videos"), only tasks of accounts they
    hold, plus all-accounts tasks. Admins don't see tasks (owner's pick). They follow the sidebar's
    active account like the rest of those pages. Members see open tasks only; a finished task
    drops off their list. The owner also sees open tasks on the Dashboard.
  - **Owner manages them** on the research page: a "Tugas" tab with every task (open, then done),
    its progress bar, edit target/note, delete. Making a task again for a link that already has an
    open task for the same account updates that task's target instead of adding a second one.

## Non-goals

- Saved named filters, sales per creator, charts of history, server-side filtering.
- Task notifications, task deadlines, assigning a task to one person, members ticking tasks off,
  admins seeing tasks.
- Fetching new numbers from this page: the Chrome helper's existing "Update data" run does that.
- TikTok numbers: TikTok links have none; they only match filters that don't need numbers.

## Approaches

1. **One owner-only endpoint returning every link, filtering and sorting in the browser (picked).**
   Instant filters, a small pure TS module to unit-test, a few hundred to a few thousand rows is
   light.
2. Filtering on the server with query params: a round trip per filter change and more code, no
   gain at this size.
3. Reusing `GET /api/products` with no new endpoint: least work, but admins and uploaders can call
   it, so the data would not be owner-only, and the trend needs server work anyway.

The owner talked outcomes and left the how to us; approach 1 is our call.

## Design

### Store (`store/afstore`)

- New table `link_stats_history(item_id, data, at)` (JSON of the merged numbers at that capture),
  index on `(item_id, at)`. Created by the schema script like the others.
- `save_item_stats` records a history row when the incoming stats carry `sold_month`: one row per
  item per day (local date of the capture); a later capture the same day replaces that row, an
  older capture than the latest row is ignored. On the first such write, when the item has
  stored numbers but no history yet, the old numbers are written first (at their old time), so the
  very next helper read already gives a trend.
- `previous_stats(c)`: for each item, its second-newest history row (the sales reading of the
  day before its latest sales reading) → `{item_id: (data, at)}`. Reads without sales (offer
  pages) don't move it. (Changed after review: it was relative to `link_stats.at`, which an
  offer-page read moves.)

### API (`backend/app`)

- `GET /api/research/links?account=` (owner only: no row in `access.RULES`, which makes a route
  owner-only). Returns one flat row per link: link fields, `product_id`, `product_name`, `image`,
  `item_title`, `stats`, `stats_at`, `prev_sold_month`, `prev_at`, `videos`, `posts`, `last_post`.
  Video counts follow the account like `GET /api/products` (`posts.link_stats(scope, account)`).
  Each row also carries `task` (the open task of that link for the asked account, if any) so the
  table can mark it.
- Tasks: new table `link_tasks(id, link_id, account_id NULL = all accounts, target, note,
  created, created_by, closed_at NULL)` in the app db (`db.py` schema). `backend/app/tasks.py`
  holds the logic; progress = `COUNT(DISTINCT posts.job_id)` over `post_links` for the link with
  `reported_at >= created` and the task's account (any for NULL).
  - `GET /api/tasks?account=&done=` (owner, uploader, talent): tasks the caller's scope sees
    (account held, or NULL), narrowed by `account` like other lists; members get open ones only,
    the owner gets done ones too with `done=1`. Each row: task fields, `progress`, `done`, link
    (url, platform, item_title, seller, image), product (id, name, has_photo).
  - `POST /api/tasks` (owner only) `{link_ids, target, account_id|null, note}` → the tasks
    (new, or the open ones updated).
  - `PATCH /api/tasks/{tid}` (owner only) `{target?, note?}`; `DELETE /api/tasks/{tid}` (owner
    only).
  - A link deleted later: its tasks stay listed as "link removed" for the owner and are hidden
    from members. A turned-off link can't get a task, and its open tasks are hidden from members
    (it can't go on new reports) and marked "link off" for the owner. Only picked links that the
    filters still show, and that are on, become tasks. `link_id` is plain text (no foreign key); the task keeps a snapshot of the
    listing title and product name taken when it was made, for that case.

### Calls made after the builder check (ours, not the owner's)

- **A video** = one job (`COUNT(DISTINCT job_id)`): one video posted to Shopee and TikTok counts
  once. Reports marked "not fit to post" (`not_ok`) don't count.
- **Report edits:** editing a report keeps its `reported_at` (only `updated_at` moves), so an old
  video never starts counting. Removing the link from a report lowers progress.
- **Done is latched:** the first time progress reaches the target, `closed_at` is set (when tasks
  are read); a done task stays done if progress later drops. Raising the target of a done task
  reopens it (`closed_at` cleared).
- **Accounts:** links aren't tied to accounts, only reports are. "Semua akun" and one account are
  separate tasks: making an all-accounts task doesn't touch a one-account task for the same link.
  On the research page, `account=` narrows the video counts (as on Products) and `task` is the open
  task for that account, else the all-accounts one.
- **Talents** see photo, product name, listing title and seller, no copy-link button; uploaders and
  the owner also get the link to copy. Talent and uploader rules in `access.RULES`: `GET /api/tasks`
  for "UT" (owner always passes).
- **Trend noise:** history keeps at most one row per item per day (a later read the same day
  replaces that day's row). The previous reading is the newest row from an earlier day.

### Web (`web/`)

- `src/lib/research.ts` (pure, Node-tested): filter type and defaults, `matchesFilter`,
  `potential`, `trend`, `isStale`, sort keys, the "Belum digarap" preset, localStorage load/save.
- `src/pages/Research.tsx` at `/research`; filter panel, table on desktop, cards on phone; each
  row links to the product page and opens the Shopee link in a new tab.
- `roles.ts`: `/research: ['owner']`. Nav: sidebar item "Riset produk" for the owner; not a phone
  tab (the owner's bar already holds nine), reached on phones from an owner-only button on the
  Products page header.
- Research page: a checkbox per row (and "tick all shown"), a sticky bar "N dipilih → Jadikan
  tugas" opening a dialog (target, account incl. "Semua akun", note). Two tabs: "Riset" and
  "Tugas" (the owner's task list).
- `src/components/tasks/TaskList.tsx`: the members' compact task card list (photo, product,
  listing title/seller, account, note, progress "2/5 video"), on the Dashboard for owner and
  uploader and on Take saya for talents; hidden when empty. Uploaders get a copy-link button.
- `src/i18n/research.ts` and `src/i18n/tasks.ts` (en + id).

## Constraints

- Backend change needs a dashboard restart: ask the owner first, only when no jobs run and the
  helper is not mid "Update data".
- Don't touch the owner's uncommitted files (engine/, skills, ParagraphReview, jobDetail i18n,
  cutParts, paragraph).

## Left to the builder

Exact column order and widths, icon, the phone card layout, number formatting (reuse
`fmtNumber`; "2,1rb" style where the Products page already does it).
