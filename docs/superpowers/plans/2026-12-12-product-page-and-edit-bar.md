# Product page and edit-page top bar — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A product page shows its videos first, split by stage with counts, each one click from its edit page; the edit page shows product, account, stage and post state in a bar on every tab, with ‹ › through the review queue.

**Architecture:** One pure module, `web/src/lib/videoStage.ts`, decides a video's stage from the `Job` fields the lists already carry (`status`, `ready`, `upload_state`) and counts them; the product page and the edit-page bar both use it. Stage words live in a new i18n namespace `stages`. No backend change: the product's jobs come from `useJobs(productId)` (uncapped per product, up to 5000), the link thumbnails from the existing `GET /api/links/{lid}/videos`.

**Tech Stack:** React 19 + TypeScript, TanStack Query, react-router, Tailwind v4 + shadcn, `node --test` for `src/lib/*.test.ts`.

**Spec:** `docs/superpowers/specs/2026-12-12-workflow-ux-design.md` — build part 2: section 4 (Product page) and section 5 (Edit page), plus the section 1 rules on which product a video counts under.

## Global Constraints

- A video counts under its own product (`jobs.product_id`) for every stage and post count.
- The per-link number keeps a different label, "used in n videos", so it never reads as the same number as the product's counts.
- Takes have no product: no "New takes" on the product page. Product video tabs, in this order: Editing · To review · Ready, not posted · Posted · All.
- A TikTok "not OK" report counts as handled for TikTok: use the server's `upload_state` as is.
- Every product name links to `/products/<id>`; every video thumbnail opens `/jobs/<id>` directly (no pop-up step).
- Bilingual: new strings in `en` and `id`. No new colours or fonts; text at least 11px; touch targets at least 44px on phones (`h-11 md:h-…`).
- Do not touch `web/src/i18n/jobDetail.ts`, `web/src/components/ParagraphReview.tsx`, `web/src/lib/cutParts.ts`, `web/src/lib/paragraph.ts` or their tests: they hold the owner's uncommitted work. New strings go in the new `stages` namespace or `products.ts`.

## Review Focus

1. A failed, canceled or needs-product job: it has no stage, appears only under All, and the bar shows the existing `StatusBadge` instead of a stage. Test in Task 1.
2. A video posted on one platform but never marked ready (old data): it counts as Posted, not To review. Test in Task 1.
3. A product with no videos at all: the videos section shows the existing `t.products.detail.noJobs` text, tabs still show zeros. Manual check in Task 2.
4. The edit page of a job with no product (`needs_product`, or matching still running): the bar shows the existing "link needed" / "matching" text instead of a product chip, and nothing crashes. Manual check in Task 3.
5. The last video in the review queue: › is disabled, ‹ still works, "n more to review" reads 0. Test the queue helper in Task 3.

---

### Task 1: Video stages and their words

**Files:**
- Create: `web/src/lib/videoStage.ts`
- Test: `web/src/lib/videoStage.test.ts`
- Create: `web/src/i18n/stages.ts`
- Modify: `web/src/i18n/index.ts` (import and add `stages` to `NS`)

**Interfaces:**
- Produces:
  - `export type VideoStage = 'editing' | 'review' | 'ready' | 'posted'`
  - `export type StageTab = VideoStage | 'all'`
  - `export const STAGE_TABS: StageTab[] = ['editing', 'review', 'ready', 'posted', 'all']`
  - `export function videoStage(j: Pick<Job, 'status' | 'ready' | 'upload_state'>): VideoStage | null` — rules, in order: `queued`/`running` → `editing`; any other status but `done` → `null`; `done` with `upload_state` set and not `'ready'` → `posted`; `done` and `ready` → `ready`; `done` → `review`.
  - `export function stageCounts(jobs: Pick<Job, 'status' | 'ready' | 'upload_state'>[]): Record<StageTab, number>` (`all` = every job given, including stage-less ones)
  - `export function inStage<T extends Pick<Job, 'status' | 'ready' | 'upload_state'>>(jobs: T[], tab: StageTab): T[]`
  - `export function postStats(jobs: Pick<Job, 'status' | 'ready' | 'upload_state'>[]): { videos: number; shopee: number; tiktok: number; toPost: number }` — `videos` = jobs with status `done`; `shopee` = `upload_state` `shopee` or `both`; `tiktok` = `tiktok` or `both`; `toPost` = stage `ready`.
  - i18n namespace `stages` (`t.stages`), `en` / `id`:
    - `stage: { editing: 'Editing' / 'Sedang diedit', review: 'To review' / 'Perlu direview', ready: 'Ready, not posted' / 'Siap, belum diposting', posted: 'Posted' / 'Sudah diposting' }`
    - `all: 'All' / 'Semua'`
    - `details: 'Details' / 'Detail'` (the edit page's renamed Overview tab)
    - `prev: 'Previous video to review' / 'Video sebelumnya untuk direview'`, `next: 'Next video to review' / 'Video berikutnya untuk direview'`
    - `moreToReview: (n: number) => \`${n} more to review\`` / `` `${n} lagi perlu direview` ``
    - `changeProduct: 'Change product' / 'Ganti produk'`
    - `posted: (platform: string) => \`Posted on ${platform}\`` / `` `Sudah diposting di ${platform}` ``, `notPosted: (platform: string) => \`Not on ${platform} yet\`` / `` `Belum di ${platform}` ``

- [ ] **Step 1: Write the failing tests** (`videoStage.test.ts`)

```ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inStage, postStats, stageCounts, videoStage } from './videoStage.ts'

const j = (status: string, ready: number | null, upload_state?: 'ready' | 'shopee' | 'tiktok' | 'both') => ({ status, ready, upload_state }) as never

test('a running or queued job is being edited', () => {
  assert.equal(videoStage(j('running', null)), 'editing')
  assert.equal(videoStage(j('queued', null)), 'editing')
})

test('a finished job waits for review, then is ready, then posted', () => {
  assert.equal(videoStage(j('done', null, 'ready')), 'review')
  assert.equal(videoStage(j('done', 123, 'ready')), 'ready')
  assert.equal(videoStage(j('done', 123, 'shopee')), 'posted')
})

test('posted without ever being marked ready still counts as posted', () => {
  assert.equal(videoStage(j('done', null, 'tiktok')), 'posted')
})

test('failed, canceled and needs-product jobs have no stage but count in all', () => {
  for (const s of ['failed', 'canceled', 'needs_product']) assert.equal(videoStage(j(s, null)), null)
  const c = stageCounts([j('failed', null), j('done', null, 'ready')])
  assert.deepEqual(c, { editing: 0, review: 1, ready: 0, posted: 0, all: 2 })
})

test('a stage tab keeps only its jobs; all keeps everything', () => {
  const rows = [j('done', 1, 'ready'), j('failed', null), j('done', 1, 'both')]
  assert.equal(inStage(rows, 'ready').length, 1)
  assert.equal(inStage(rows, 'all').length, 3)
})

test('post stats count each platform and what is left to post', () => {
  const rows = [j('done', 1, 'both'), j('done', 1, 'shopee'), j('done', 1, 'ready'), j('done', null, 'ready'), j('running', null)]
  assert.deepEqual(postStats(rows), { videos: 4, shopee: 2, tiktok: 1, toPost: 1 })
})
```

- [ ] **Step 2: Run to see them fail**

Run: `cd web; node --test src/lib/videoStage.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `web/src/lib/videoStage.ts`, create `web/src/i18n/stages.ts` (same `{ en, id }` export shape as `i18n/upload.ts`, `id` typed against `en`), register it in `i18n/index.ts`.**

- [ ] **Step 4: Run to see them pass; type check; full suite**

Run: `cd web; node --test src/lib/videoStage.test.ts; npx tsc -p tsconfig.app.json --noEmit; npm test`
Expected: all pass, no type errors.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/videoStage.ts web/src/lib/videoStage.test.ts web/src/i18n/stages.ts web/src/i18n/index.ts
git commit -m "Video stages: editing, to review, ready, posted"
```

### Task 2: Product page — counts, videos first, link thumbnails

**Files:**
- Modify: `web/src/pages/ProductDetail.tsx` (hero `:118-158`, layout `:162-188`, `Videos` `:268-306`)
- Modify: `web/src/components/products/ProductLinks.tsx` (`videos` cell `:190-197`)
- Delete: `web/src/components/products/ProductVideosDialog.tsx` (only the product page uses it; its job moves into the new videos section)
- Modify: `web/src/i18n/products.ts` (`en` and `id`)

**Interfaces:**
- Consumes: `STAGE_TABS`, `StageTab`, `stageCounts`, `inStage`, `postStats` (Task 1); `t.stages.stage`, `t.stages.all`; `useJobs(productId)` from `pages/Jobs`; `LinkVideo` + query key `['link-videos', linkId]` (same key `LinkVideosDialog` uses, so the cache is shared).
- Produces: new `t.products` strings: `detail.statVideos: 'videos' / 'video'`, `detail.statShopee: 'on Shopee' / 'di Shopee'`, `detail.statTiktok: 'on TikTok' / 'di TikTok'`, `detail.statToPost: 'still to post' / 'belum diposting'`, `usedIn: (n: number) => \`used in ${n} videos\`` / `` `dipakai di ${n} video` ``.

- [ ] **Step 1: Hero counts**

Replace the "N videos" button (`ProductDetail.tsx:152-156`) with a row of four small stat tiles in the hero's right column, under the KPI grid: videos, on Shopee (`text-shopee`), on TikTok (`text-tiktok`), still to post — numbers from `postStats(jobs)` where `jobs = useJobs(p.id).data ?? []`. Keep "Open on Shopee", "reported n posts" and Delete as they are.

- [ ] **Step 2: Videos section first**

Move the videos section to directly under the hero, full width (out of the two-column grid; the Cover section then sits alone above Links, full width). In it: a `ScrollRow` of count pills in Jobs/Upload style (`role="tablist"`, `role="tab"` + `aria-selected`, `h-11 md:h-10`), labels `t.stages.stage[k]` / `t.stages.all`, counts from `stageCounts(jobs)`. Default tab: `review` if its count > 0, else `ready` if > 0, else `all`. Below: a wrapping grid of 9:16 thumbnails (`w-20 md:w-24`), each a router `Link` to `/jobs/<id>` with `jobThumbUrl`, `video_id ?? jobTitle(j)` under it and the account name in muted text. Empty tab: `t.products.detail.noJobs`. Show the first 24 of the tab, then a "Show all n" button that reveals the rest (reuse `t.products.detail.seeAll`). Remove the `VideoPanel` dialog, `JOBS_SHOWN`, the `ProductVideosDialog` imports and usages, and delete `ProductVideosDialog.tsx`.

- [ ] **Step 3: Link rows show their videos**

In `ProductLinks.tsx`'s `videos` cell: when `link.posts > 0`, fetch `useQuery({ queryKey: ['link-videos', link.id], queryFn: () => api.get<LinkVideo[]>(\`/api/links/${link.id}/videos\`) })` in a small cell component, show up to 4 mini thumbnails (`w-4 aspect-[9/16] rounded-sm`, `jobThumbUrl({ id: v.job_id, n_thumbs, chosen_thumb, updated })`) followed by `t.products.usedIn(link.posts)` as the button that opens the existing `LinkVideosDialog`. While loading, show just the text. `link.posts === 0` stays as today.

- [ ] **Step 4: Type check, lint, tests**

Run: `cd web; npx tsc -p tsconfig.app.json --noEmit; npm run lint; npm test`
Expected: no type errors, no new lint warnings in touched files, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add web/src/pages/ProductDetail.tsx web/src/components/products/ProductLinks.tsx web/src/i18n/products.ts
git rm web/src/components/products/ProductVideosDialog.tsx
git commit -m "Product page: counts, videos first by stage, link thumbnails"
```

### Task 3: Edit-page top bar

**Files:**
- Create: `web/src/components/JobBar.tsx`
- Create: `web/src/lib/reviewQueue.ts`
- Test: `web/src/lib/reviewQueue.test.ts`
- Modify: `web/src/pages/JobDetail.tsx` (`useReviewQueue` `:637-647`, page body `:145-190`, Overview tab `:206-208`, `ChangeProduct` `:550-…`)

**Interfaces:**
- Consumes: `videoStage`, `t.stages.*` (Task 1).
- Produces:
  - `export function reviewNeighbours<T extends { id: string; created: number; status: string; ready?: number | null; has_output?: boolean }>(all: T[], current: { id: string; created: number }): { prev: T | undefined; next: T | undefined; left: number }` in `lib/reviewQueue.ts`. Queue = `status === 'done' && !ready && has_output !== false`, sorted by `created` ascending. `left` = queue length without the current job. `next` = first queued job created after the current one, else the first in the queue (wraps, as `useReviewQueue` does today). `prev` = last queued job created before the current one, else `undefined` (no wrap).
  - `JobBar({ job, prev, next, left, onChangeProduct }: { job: Job; prev?: Job; next?: Job; left: number; onChangeProduct?: () => void })`.

- [ ] **Step 1: Write the failing tests** (`reviewQueue.test.ts`)

```ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewNeighbours } from './reviewQueue.ts'

const q = (id: string, created: number, extra: object = {}) => ({ id, created, status: 'done', ready: null, has_output: true, ...extra })

test('prev and next are the queued videos either side, by age', () => {
  const all = [q('a', 1), q('b', 2), q('c', 3)]
  const r = reviewNeighbours(all, all[1])
  assert.equal(r.prev?.id, 'a')
  assert.equal(r.next?.id, 'c')
  assert.equal(r.left, 2)
})

test('ready, unfinished and file-less videos are not in the queue', () => {
  const all = [q('a', 1, { ready: 5 }), q('b', 2, { status: 'running' }), q('c', 3, { has_output: false }), q('d', 4)]
  assert.equal(reviewNeighbours(all, { id: 'x', created: 0 }).left, 1)
})

test('after the newest, next wraps to the oldest and prev stays', () => {
  const all = [q('a', 1), q('b', 2)]
  const r = reviewNeighbours(all, all[1])
  assert.equal(r.next?.id, 'a')
  assert.equal(r.prev?.id, 'a')
})

test('alone in the queue: nothing either side, none left', () => {
  const all = [q('a', 1)]
  assert.deepEqual(reviewNeighbours(all, all[0]), { prev: undefined, next: undefined, left: 0 })
})
```

- [ ] **Step 2: Run to see them fail**

Run: `cd web; node --test src/lib/reviewQueue.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `reviewNeighbours`; make `useReviewQueue` in `JobDetail.tsx` use it and also return `prev` and `goPrev` (navigate with `replace: true`, like `goNext`).**

- [ ] **Step 4: Build `JobBar` and put it on the page**

One card-like row (`rounded-xl border bg-card px-3 py-2`, `flex flex-wrap items-center gap-x-4 gap-y-2`) placed above the two-column body, full width, sticky with the tabs on wide screens is not needed. Contents, left to right:
- ‹ and › icon buttons (`size-11 md:size-9`, `aria-label` `t.stages.prev` / `t.stages.next`, disabled without a target), with `job.video_id ?? jobTitle(job)` between them in `font-mono`.
- Product chip: 24px photo (`<img src="/api/products/<id>/photo">` hidden `onError`), name as a `Link` to `/products/<id>`, and when `onChangeProduct` is given a small pencil icon button (`aria-label` `t.stages.changeProduct`). No product: the existing header text (`t.jobDetail.productLinkNeeded` when `status === 'needs_product'`, else `t.jobDetail.matchingProduct`), muted, no link.
- Account name (muted) or the existing `NeedsAccount`.
- Stage: a pill with `t.stages.stage[videoStage(job)]`; when `videoStage` is `null`, the existing `StatusBadge`.
- Post state: two small pills, Shopee and TikTok, filled with the platform colour when `upload_state` includes it (`shopee`/`both`, `tiktok`/`both`), outlined otherwise; `title` = `t.stages.posted(name)` / `t.stages.notPosted(name)`. Only when `status === 'done'`.
- `t.stages.moreToReview(left)` at the end (`ml-auto`, muted), only when `left > 0`.

Wire it: `prev`/`next`/`left` from `useReviewQueue(job)` (already called at `JobDetail.tsx:63` as `reviewQ`); `onChangeProduct` opens a `Dialog` holding the existing `ChangeProduct` card, only when `job.product_id && job.status !== 'needs_product' && !active`.

- [ ] **Step 5: Overview becomes Details**

Label the `overview` tab with `t.stages.details` (keep the key `overview` so saved links still work). In that tab remove the `ChangeProduct` card (it now opens from the bar). Keep `NeedsProduct`, `JobAccount` (the owner edits the account there), status, `JobPosts`, log and transcript as they are.

- [ ] **Step 6: Type check, lint, tests**

Run: `cd web; node --test src/lib/reviewQueue.test.ts; npx tsc -p tsconfig.app.json --noEmit; npm run lint; npm test`
Expected: all pass, no type errors, no new lint warnings in touched files.

- [ ] **Step 7: Commit**

```bash
git add web/src/components/JobBar.tsx web/src/lib/reviewQueue.ts web/src/lib/reviewQueue.test.ts web/src/pages/JobDetail.tsx
git commit -m "Edit page: top bar with product, account, stage, posts and prev/next"
```

## After the tasks

The controller builds `web/dist` (`npm run build`) after the final review and checks the pages in the Browser pane: a product page (desktop + 375px), a job in review, a job with no product, the last job in the queue.
