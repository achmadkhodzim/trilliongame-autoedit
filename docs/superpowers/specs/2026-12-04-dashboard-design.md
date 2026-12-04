# Dashboard (home page) — design

## Intent

One page to open first: what is waiting for the user, what the machine is doing, and how the
editing is going. It replaces the separate Activity page. Built only from data the app already
has (jobs, the input folder, products); upload/posting features come later and will add cards.

Goals
- Show new raw takes that are not edited yet, and say when new ones arrive (the "new file" notice).
- Show what needs the user: edits waiting for a product link, failed edits.
- Show what is running now, the queue, and the machine load (moved from Activity).
- Show simple production stats and charts.

Non-goals
- No views/sales/posting data (not available yet).
- No OS/push notifications (in-app only for now).
- Jobs page stays the full list; no stats there.

Anti-goals
- A page of pretty charts that does not tell the user what to do next. "Needs you" comes first.

## Approaches (user picked A)

- **A. Dashboard is the home page; Activity's live parts move onto it; Jobs stays the list.** Picked.
- B. Activity merges into Jobs; Dashboard is a separate stats-only page. Two pages to check.
- C. Everything on Jobs. Too long; pushes the list down.

## Design

Routes and menu
- `/` = Dashboard. Jobs list moves to `/jobs` (job detail stays `/jobs/:id`). `/activity` redirects to `/`.
- Menu: Dashboard, Jobs, Files, +, Products, Templates, Settings (Activity removed).
- Links that meant "back to jobs" (`/`) point to `/jobs`. Jobs accepts `?filter=attention`.

Cards, top to bottom
1. **Needs you**
   - New takes: videos in `input/` with no job. Count, newest few as thumbnails, buttons
     *Review* (Files → input) and *Edit all* (New edit with all of them preselected; product
     auto-detect, the user still confirms the style and presses Start).
   - Waiting for a product link (count, link to Jobs filtered to "Needs attention").
   - Failed (count, same link). Hidden lines when zero; a calm "All caught up" when all zero.
2. **Now** — the running edit with its steps and progress (Activity's running card), the queue
   count and next few, and the machine monitor (GPU/VRAM/CPU/RAM).
3. **Stats (last 7 days)** — edits finished; raw minutes → final minutes; average cut %;
   average time per edit (started → finished).
4. **Charts** — edits per day for 14 days (done vs failed); finished edits per product.
5. **Recently finished** — last few done edits with thumbnails, linking to each job.

New-file notice
- The browser remembers when the Dashboard was last opened. Takes added after that are "new":
  a count badge on the Dashboard menu item, "new" marks in the New takes card, and a toast while
  the app is open when a new take shows up (inputs are re-checked every ~15 s).

Data
- All computed in the browser from `/api/jobs` (status, created/started/finished, product, stats
  with raw/final length and cut) and `/api/inputs` (name, modified, jobs). No backend change.

Not lost from Activity
- The per-step timing (Activity history rows) moves into the job detail Overview so it is still
  visible per job. The long history list itself is dropped (Jobs already lists every edit).

## Left to the builder

Chart styling (follow the dataviz skill), exact thumbnails/counts shown per card, mobile layout
(cards stack in one column).
