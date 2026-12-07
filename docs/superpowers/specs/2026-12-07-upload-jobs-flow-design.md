# Upload and Jobs flow: search, dates, reporting from the video, product video pop-up

Date: 2026-12-07. Status: approved by the owner.

## Why

The owner and the uploader employee post finished videos to Shopee and TikTok. Today:

- The Upload page (the uploader's task list) has no search and no date filter, so finding one
  video in a long list is slow.
- Reporting a post (video link + seller links) only happens on the Upload page. After reviewing
  a video and marking it ready on its own page, you have to go to Upload and find it again.
- On a product's page, the "N videos" button and each video row jump to the Jobs page or the
  video page, so you lose the product you were looking at.
- The Jobs page shows counts on only some filter tabs ("Done" and "Needs attention" have none),
  and has no date filter.

## Goals

1. **Upload page:** a search box and a date picker.
2. **Video page:** once a video is marked ready, it can be downloaded and reported to Shopee /
   TikTok right there, with the same report pop-up the Upload page uses.
3. **Product page:** videos open in a pop-up; you stay on the product.
4. **Jobs page:** a count on every filter tab, a search box, and a date picker that also works
   for days older than the newest 200 edits.

## Non-goals

- The Upload page stays its own page and stays the uploader's task list. It is **not** merged
  into Jobs (the owner ruled this out).
- No change to what the report pop-up (`ReportPanel`) does: same fields, same seller-link
  picking, same limits.
- No new roles or permission changes beyond what these screens need.
- No Telegram or engine changes.

## Anti-goals (would be a failure even if it works)

- The uploader opens Upload and an older unposted video is hidden because a date filter
  defaulted to "last 7 days". The task list must show every unposted video by default.
- A date range on Jobs shows an older day as empty because the list only loaded the newest 200.
- Reporting from the video page behaves differently from reporting on the Upload page (two
  report flows to keep in sync).

## Approaches considered

- **A. Keep Upload, add reporting to the video page, product videos in a pop-up (picked).**
  Each listed problem gets fixed where it lives; nobody's routine moves.
- B. Merge Upload into Jobs as "Ready"/"Posted" tabs. Rejected by the owner: the uploader
  needs Upload as their own task list, and Jobs would get crowded.
- C. One video pop-up used everywhere (Jobs, Upload, Products), the full video page only for
  deep edits. Biggest change; duplicates or splits the video page's tabs.

## Design

### 1. Shared pieces

- **Date picker:** reuse `components/DateRangePicker.tsx` and `lib/dateRange.ts` (presets
  today / yesterday / 7d / 30d / month / custom). Add an **"All time"** preset. Upload and Jobs
  default to "All time"; each page remembers its own choice in this browser
  (`useRangeChoice('upload-range')`, `useRangeChoice('jobs-range')`). The Dashboard keeps its
  current default.
- **Search box:** one text input, case-insensitive, matches any of: video title / file name,
  video ID (V0042), product name, cover title, account name. On Upload it filters the list
  already loaded in the browser (Upload loads every ready/posted video). On Jobs it goes to the
  server (see section 5) so older edits are found too. Cleared with an × button. Not remembered across visits
  (my call: a stale search silently hiding videos is worse than retyping).
- **Report buttons:** the Shopee / TikTok buttons on the Upload page (`ReportButtons`: outline
  when not posted, solid with a tick once posted) move into a shared component so the Upload
  page, the video page and the product pop-up all use the same buttons and the same
  `ReportPanel`.

### 2. Upload page (`pages/Upload.tsx`)

- Filter row: search box (grows to fill), account select, status select (unchanged, default
  "Ready" = not posted yet), date picker.
- The date picker filters by **the day the video was marked ready** (`ready_at`), my call: it is
  the day the video joined the uploader's list. Videos with no `ready_at` are kept only under
  "All time".
- Everything else on the page stays: sortable columns, row flash after a report, download.
- Empty result with a search or date active says so ("No videos match") instead of the
  "nothing to upload" empty state.

### 3. Video page (`pages/JobDetail.tsx`, `ReviewBar`)

- The review box gets a second button. **"Ready → next"** stays exactly as today: mark
  ready, jump to the next video to review. The new **"Ready, post now"** marks the video ready
  and stays on it, so the report buttons below appear at once. (Owner's decision: the review
  routine is unchanged; posting right away is opt-in.) When there is no next video, the
  single "Mark ready" button already stays, so it behaves like "Ready, post now".
- When the video is marked ready, the "Ready to upload" box (with Undo and "Next to review")
  also shows the two report buttons. Pressing one opens `ReportPanel` for this video.
- Shown to the roles that may report today (owner, uploader). The video needs an account, as
  on Upload; with none, the box shows the existing "needs an account" notice instead of the
  buttons.
- After a report is saved, the button turns solid, and the job and upload lists refresh.
- Skip and Undo work as today.

### 4. Product page (`pages/ProductDetail.tsx`)

- **Video rows** in the Videos section open a **video pop-up** instead of navigating.
- The **"N videos" button** and the **"See all N" link** open a pop-up listing this product's
  videos (thumbnail, title, video ID, account, date, status), using the same rows, with a
  Done / All toggle at the top. "N videos" (which counts finished videos) opens it on Done;
  "See all N" opens it on All, so each button's number matches what you see (my call). My
  reading of "videos page on the product page should be a modal".
- **Video pop-up** contents: the player, title + video ID, status badge, account, Download,
  Mark ready / Undo, and once ready the report buttons; plus an "Open full page" link to
  `/jobs/:id` for cuts, cover, timeline and the rest. Opened from the list pop-up, it steps
  in with a back arrow to the list.
- Admin is read-only on jobs and cannot call the video/download/ready/report routes: for admin
  the pop-up shows the thumbnail, title, status and account only, without actions or player.

### 5. Jobs page (`pages/Jobs.tsx`) and `GET /api/jobs`

- **Counts on every tab** (All, In progress, To review, Ready to upload, Done, Needs attention),
  computed over the jobs left after the account, search and date filters.
- **Search box** next to the existing Product chip (both can be used together). Typing sends
  `q` to the server (debounced); with `q` the server searches every edit, not only the newest
  200, so an old "V0012" is found under "All time" too (my call; otherwise search would hit
  the same 200 cap as the anti-goal). The server matches the cover title through the product's
  cover title (every video of a product shares it).
- **Date picker** filters by the day the edit was **created**.
- **Server:** `GET /api/jobs` gains optional `since` and `until` (unix seconds, the browser
  turns the chosen days into local-midnight bounds). With a range, it returns every edit
  created in it, not capped at 200. Without one ("All time"), behaviour is unchanged (newest
  200, or every edit of one product). Talent's own-takes restriction still applies. Same
  `?product=` support. The 200-cap note in the page subtitle is unchanged.
- The `['jobs']` query key includes the range and `q` so each caches on its own; polling while
  jobs run is unchanged.

## Constraints

- Web: React + Vite + TanStack Query + Radix/shadcn, Tailwind, i18n strings in English and
  Indonesian (`src/i18n/*.ts`). Every new label needs both.
- Backend: FastAPI in `backend/app/main.py`; role rules in `backend/app/access.py` (no new
  routes are needed; `GET /api/jobs` only gains query params).
- Phones: Upload and Jobs are used on phones (44px tap targets, bottom nav). The filter row
  wraps; the search box takes a full row on narrow screens.
- Tests: `npm test` (web, Vitest), `uv run pytest -q` (backend). Pure filter/search/range logic
  goes in `src/lib/` with unit tests, like `uploadSort.ts` and `dateRange.ts`.

## Left to the builder

- Exact component names and file split (e.g. `components/VideoQuickView.tsx`,
  `components/upload/ReportButtons.tsx`, `lib/videoSearch.ts`).
- How `ReportPanel` gets an `UploadVideo`-shaped object and the link limits on the video page
  and in the pop-up (it takes `UploadVideo` and `limit` today; `Job` lacks `posts`). Either
  widen its props or fetch `GET /api/jobs/{jid}/posts` and the limits.
- Where the "All time" preset sits in the preset menu and its wording.
