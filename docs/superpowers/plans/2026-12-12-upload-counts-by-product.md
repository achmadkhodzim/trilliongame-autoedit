# Upload: count tabs, By product, product links — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Upload page shows the A/B/C counts as tabs, can group its list by product, and every product name on it opens that product.

**Architecture:** The page stops asking the server for one state. It fetches the whole list (`state='all'`, the same query the Dashboard already uses), applies search / product / date filters, counts states from that, then filters to the chosen tab in the browser. Pure helpers in `web/src/lib/` (tested with `node --test`) do the counting and grouping; components only render. No backend change.

**Tech Stack:** React 19 + TypeScript, TanStack Query, Tailwind v4 + shadcn, `node --test` for `src/lib/*.test.ts`.

**Spec:** `docs/superpowers/specs/2026-12-12-workflow-ux-design.md` — this plan is build part 1 ("Shared stages + Upload tabs with counts + By product switch + product links in rows"), spec section 3, plus the product-link rule.

## Global Constraints

- Tabs, in this order: Not posted · Shopee only · TikTok only · Posted both · All, each with its count. Reuse the existing labels `t.upload.state.ready|shopee|tiktok|both` and `t.common.all`.
- Counts follow search, account, product and date filters (not the tab itself).
- A TikTok "not OK" report counts as handled for TikTok: use the server's `v.state` as is, never re-derive it.
- List / By product switch, remembered in localStorage like the sort (`upload-sort` today).
- By product header: photo, linked name, "n not posted · n on Shopee · n on TikTok". "On Shopee" = state `shopee` or `both`; "on TikTok" = `tiktok` or `both`.
- Every product name on the page links to `/products/<product_id>`; videos with no product show the existing `t.upload.noProduct` text, not a link.
- Bilingual: every new string goes in `en` and `id` of `web/src/i18n/upload.ts` (tsc checks the shapes match).
- No new colours or fonts; any text at least 11px (`text-[11px]` is the floor).
- Don't change the review/report flow, the lit-row glow, sorting, or the caption panel.

## Review Focus

1. A tab with 0 videos: the tabs must stay on screen with their counts, and the list area shows the existing "No videos match" empty state. Pinned in Task 3 (tabs render outside the `videos.length > 0` branch) and Task 1 (`countStates([])`).
2. Videos without a product in By product view: one "No product" group, always last. Test in Task 2.
3. One product id with two different `product_name` values (renamed product): one group, not two. Test in Task 2.
4. Header counts must not shrink when you change tab: they come from the filtered list before the tab filter. Test in Task 2 (`groupByProduct(rows, all)`).
5. A report saved from a row: the row still glows, then moves to its new tab on refresh, and the tab counts change. Manual check in Task 3 (the refresh already happens after `LIT_MS`).

---

### Task 1: Count states and filter by tab

**Files:**
- Modify: `web/src/lib/uploadState.ts`
- Test: `web/src/lib/uploadState.test.ts`

**Interfaces:**
- Consumes: `UploadState` (already in `uploadState.ts`).
- Produces:
  - `export type StateTab = UploadState | 'all'`
  - `export const STATE_TABS: StateTab[] = ['ready', 'shopee', 'tiktok', 'both', 'all']`
  - `export function countStates(rows: { state: UploadState }[]): Record<StateTab, number>`
  - `export function inTab<T extends { state: UploadState }>(rows: T[], tab: StateTab): T[]`
  - `export function isStateTab(x: unknown): x is StateTab`

- [ ] **Step 1: Write the failing tests** (append to `uploadState.test.ts`)

```ts
test('counts every state and the total', () => {
  const rows = [{ state: 'ready' }, { state: 'ready' }, { state: 'shopee' }, { state: 'both' }] as const
  assert.deepEqual(countStates([...rows]), { ready: 2, shopee: 1, tiktok: 0, both: 1, all: 4 })
})

test('an empty list counts zero everywhere', () => {
  assert.deepEqual(countStates([]), { ready: 0, shopee: 0, tiktok: 0, both: 0, all: 0 })
})

test('a tab keeps only its state; all keeps everything in order', () => {
  const rows = [{ id: 'a', state: 'ready' as const }, { id: 'b', state: 'tiktok' as const }, { id: 'c', state: 'ready' as const }]
  assert.deepEqual(inTab(rows, 'ready').map((r) => r.id), ['a', 'c'])
  assert.deepEqual(inTab(rows, 'all').map((r) => r.id), ['a', 'b', 'c'])
})

test('only the five tab names are tabs', () => {
  assert.equal(isStateTab('both'), true)
  assert.equal(isStateTab('all'), true)
  assert.equal(isStateTab('posted'), false)
})
```

- [ ] **Step 2: Run to see them fail**

Run: `cd web; node --test src/lib/uploadState.test.ts`
Expected: FAIL, `countStates` / `inTab` / `isStateTab` not exported.

- [ ] **Step 3: Implement the four exports in `web/src/lib/uploadState.ts`**

- [ ] **Step 4: Run to see them pass**

Run: `cd web; node --test src/lib/uploadState.test.ts`
Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/uploadState.ts web/src/lib/uploadState.test.ts
git commit -m "Upload: count videos per upload state"
```

### Task 2: Group the list by product

**Files:**
- Create: `web/src/lib/uploadGroups.ts`
- Test: `web/src/lib/uploadGroups.test.ts`

**Interfaces:**
- Consumes: `countStates`, `UploadState` from Task 1.
- Produces:
  - `export type ProductGroup<T> = { id: string | null; name: string; rows: T[]; counts: { notPosted: number; shopee: number; tiktok: number } }`
  - `export function groupByProduct<T extends { product_id: string | null; product_name: string | null; state: UploadState }>(rows: T[], all: T[]): ProductGroup<T>[]`
    - `rows`: the videos shown (after the tab filter and the sort); their order inside a group is kept.
    - `all`: the filtered list before the tab filter; `counts` come from it, so they don't change with the tab.
    - Only products that have at least one video in `rows` get a group.
    - Groups sorted by name (`Intl.Collator`, numeric, base sensitivity, like `uploadSort.ts`); the no-product group (`id: null`, `name: ''`) last.
    - Group name: the first non-empty `product_name` seen for that id in `all`, else the id.
  - `export type UploadView = 'list' | 'product'`
  - `export function savedView(): UploadView` and `export function saveView(v: UploadView): void` using localStorage key `'upload-view'`; default `'list'`; anything unreadable gives `'list'`; both must not throw when `localStorage` is undefined (tests run in Node).

- [ ] **Step 1: Write the failing tests** (`uploadGroups.test.ts`)

```ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupByProduct, savedView } from './uploadGroups.ts'

const v = (id: string, product_id: string | null, product_name: string | null, state: 'ready' | 'shopee' | 'tiktok' | 'both') => ({ id, product_id, product_name, state })

test('groups by product name, keeping the row order inside a group', () => {
  const rows = [v('1', 'p2', 'Wardah tint', 'ready'), v('2', 'p1', 'Maskara BNB', 'ready'), v('3', 'p2', 'Wardah tint', 'ready')]
  const g = groupByProduct(rows, rows)
  assert.deepEqual(g.map((x) => x.name), ['Maskara BNB', 'Wardah tint'])
  assert.deepEqual(g[1].rows.map((r) => r.id), ['1', '3'])
})

test('videos without a product form one group, last', () => {
  const rows = [v('1', null, null, 'ready'), v('2', 'p1', 'Zeta', 'ready'), v('3', null, null, 'ready')]
  const g = groupByProduct(rows, rows)
  assert.deepEqual(g.map((x) => x.id), ['p1', null])
  assert.equal(g[1].rows.length, 2)
})

test('one product id under two names is one group', () => {
  const rows = [v('1', 'p1', 'Old name', 'ready'), v('2', 'p1', 'New name', 'ready')]
  assert.equal(groupByProduct(rows, rows).length, 1)
})

test('header counts come from the whole filtered list, not the tab', () => {
  const all = [v('1', 'p1', 'A', 'ready'), v('2', 'p1', 'A', 'shopee'), v('3', 'p1', 'A', 'both'), v('4', 'p1', 'A', 'tiktok')]
  const g = groupByProduct([all[0]], all)
  assert.deepEqual(g[0].counts, { notPosted: 1, shopee: 2, tiktok: 2 })
})

test('a product with nothing in the tab gets no group', () => {
  const all = [v('1', 'p1', 'A', 'ready'), v('2', 'p2', 'B', 'both')]
  assert.deepEqual(groupByProduct([all[0]], all).map((x) => x.id), ['p1'])
})

test('the view defaults to the list when nothing is saved', () => {
  assert.equal(savedView(), 'list')
})
```

- [ ] **Step 2: Run to see them fail**

Run: `cd web; node --test src/lib/uploadGroups.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `web/src/lib/uploadGroups.ts`** with the exports above.

- [ ] **Step 4: Run to see them pass, then the whole suite**

Run: `cd web; node --test src/lib/uploadGroups.test.ts; npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/uploadGroups.ts web/src/lib/uploadGroups.test.ts
git commit -m "Upload: group the list by product"
```

### Task 3: Tabs with counts, By product switch and product links on the page

**Files:**
- Create: `web/src/components/upload/StateTabs.tsx`
- Create: `web/src/components/upload/ProductName.tsx`
- Modify: `web/src/pages/Upload.tsx` (filters row `:88-106`, list `:113-124`, `UploadTable` `:158-272`)
- Modify: `web/src/components/upload/UploadCard.tsx:34` (product line)
- Modify: `web/src/i18n/upload.ts` (`en` and `id`)

**Interfaces:**
- Consumes: `STATE_TABS`, `StateTab`, `countStates`, `inTab`, `isStateTab` (Task 1); `groupByProduct`, `ProductGroup`, `UploadView`, `savedView`, `saveView` (Task 2).
- Produces:
  - `StateTabs({ value, counts, onChange }: { value: StateTab; counts: Record<StateTab, number>; onChange: (t: StateTab) => void })`: a `ScrollRow` of pills styled like the Jobs filter pills (`Jobs.tsx:171-184`), `role="tablist"`, each pill `role="tab"` with `aria-selected`, label then the count in a small rounded badge with `tabular-nums`. Min height 44px on phones (`h-11 md:h-9`).
  - `ProductName({ id, name, className }: { id: string | null; name: string | null; className?: string })`: a router `Link` to `/products/${id}` with `name` (truncate, `hover:text-primary`, underline on hover) when `id` is set; otherwise the muted `t.upload.noProduct` text.
  - New strings in `t.upload`: `view: { label: 'View', list: 'List', product: 'By product' }`, `groupCounts: (notPosted: number, shopee: number, tiktok: number) => string` giving `"3 not posted · 21 on Shopee · 23 on TikTok"` (`id`: `"3 belum diposting · 21 di Shopee · 23 di TikTok"`), and `noProductGroup: 'No product'` (`id`: `'Tanpa produk'`). Indonesian wording beyond these is the implementer's call, matching the file's existing tone.

- [ ] **Step 1: Fetch the whole list and filter the tab in the browser**

In `Upload.tsx`: `state` becomes `StateTab` (default `'ready'`, as today); call `useUploadList(account, 'all', …)`. Build `filtered = filterUploads(...)` (search, date, product), `counts = countStates(filtered)`, `videos = sortUploads(inTab(filtered, state), sort.key, sort.dir)`. Keep `products = uploadProducts(data?.videos ?? [])`.

- [ ] **Step 2: Replace the status `Select` with `StateTabs`**

Put `StateTabs` on its own row under the filters row, rendered whenever `data` is loaded, including when `videos` is empty (Review Focus 1). Remove the now-unused `STATES` constant and `Select` imports if nothing else uses them.

- [ ] **Step 3: Add the List / By product switch**

Use `Segmented` (`components/Segmented.tsx`) with `t.upload.view`, state from `savedView()`, writing through `saveView`. Place it at the right end of the tabs row (`sm:ml-auto`), full width under the tabs on phones.

- [ ] **Step 4: Render groups in the table and the cards**

`UploadTable` takes `groups: ProductGroup<UploadVideo>[] | null` alongside `videos`; when `groups` is set, render one header `<tr>` per group (`colSpan={8}`, `bg-muted/50`, product photo from `/api/products/<id>/photo` at 24px when `id` is set (a plain `<img>` that hides itself `onError`, because `UploadVideo` has no `has_photo` and `Thumb` would show a broken image), `ProductName`, then `t.upload.groupCounts(...)` in muted text), followed by that group's rows exactly as rendered today. The no-product group header shows `t.upload.noProductGroup`. On phones, render the same header as a small heading above that group's `UploadCard`s. Pass `groups = view === 'product' ? groupByProduct(videos, filtered) : null`.

- [ ] **Step 5: Link product names**

Replace the plain product text in `UploadTable`'s Product cell (`Upload.tsx:213`) and in `UploadCard.tsx:34` with `ProductName`. Keep the cover-title line under it.

- [ ] **Step 6: Type check, lint, tests**

Run: `cd web; npx tsc -b; npm run lint; npm test`
Expected: no type errors, no new lint errors, all tests pass.

- [ ] **Step 7: Check it in the running app**

Run: `cd web; npm run build`, then open `http://localhost:8000/upload` (the dashboard serves `web/dist`; it needs the owner's login, so if you can't log in, ask the owner to look). Check on desktop and at 375px wide: tabs show counts, a tab with 0 still shows the tabs, By product groups with header counts that don't change between tabs, product names open the product page, a saved report glows then moves tab (Review Focus 5).
Expected: all as described.

- [ ] **Step 8: Commit**

```bash
git add web/src/pages/Upload.tsx web/src/components/upload/StateTabs.tsx web/src/components/upload/ProductName.tsx web/src/components/upload/UploadCard.tsx web/src/i18n/upload.ts
git commit -m "Upload: count tabs, By product view, product links"
```

## Not in this plan (later parts of the spec)

- The shared stage module with New takes / Editing / To review (spec §1) lands with the dashboard (part 3), which will reuse `countStates` for the posted stages.
- Product page, edit-page top bar (part 2); dashboard (part 3); employees (part 4) each get their own plan when this one ships.
