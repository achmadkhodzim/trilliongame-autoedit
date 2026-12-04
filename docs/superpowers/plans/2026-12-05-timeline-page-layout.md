# Timeline Editor Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move "Fix on the timeline" out of the job page's Redo tab onto its own full-height page, `/jobs/:id/timeline`, laid out so a 1280 × 800 screen shows the top bar, one big preview, the edit panels and the full-width timeline without scrolling.

**Architecture:** A new page `TimelineEdit` loads the job, owns the unsaved-changes guard and the top bar's left side (Back, names), and renders `TimelineEditor`, which keeps all of its state and logic but lays itself out as top-bar actions / preview column + panel grid / docked track. The app switches from `<BrowserRouter>` to a data router with one catch-all route so `useBlocker` can stop in-app navigation (sidebar, Back, browser back) while edits are unsaved.

**Tech Stack:** React 19, react-router-dom 7, TanStack Query 5, Tailwind 4 (container queries `@container/main`), shadcn Button, lucide icons.

**Spec:** `docs/superpowers/specs/2026-12-05-timeline-page-layout-design.md`

## Global Constraints

- No change to editing behaviour: clicks, keys (Space, Delete, Enter, Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y, Esc), undo history, save payload, toasts, colours, control wording. `TimelineTrack.tsx`, `usePreviewPlayer.ts`, `lib/timeline.ts`, backend and engine are not touched (TimelineTrack may only get a class for width if needed).
- UI copy in English. Leave prompt text exactly: `Discard unsaved timeline changes?`
- Route: `/jobs/:id/timeline`. Page file: `web/src/pages/TimelineEdit.tsx`.
- At 1280 × 800 (sidebar expanded, `w-56`): no page scroll; top bar, preview, Selected card and every timeline row (time, clips, loudness, words) visible at once.
- Below the `lg` breakpoint: stacked (preview, controls, timeline), page scrolls, top bar `sticky top-0`.
- After a successful Save & render, Reset to automatic cut, or taking a change out (all three queue a render): leave to the job page without the discard prompt. *(Ruling: the spec names Save; reset and take-out also queue a render and lock the editor, so they behave the same.)*
- "Describe what's wrong" stays inline in the Redo tab; the `redo-mode-<id>` sessionStorage key is no longer read or written.
- Commit only the paths you changed; never `engine/autoeditaff/llm.py`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The web project has unit tests only for pure `src/lib/*.ts` (node --test); there is no React test setup and this plan adds none. UI tasks verify with `npm run build`, `npm run lint`, `npm test` and a browser check.

## Review Focus

1. Browser Back (or a sidebar link) with unsaved edits must ask `Discard unsaved timeline changes?`; Cancel keeps the editor and its edits. → Task 1 Step 5 check.
2. Reload or closing the tab with unsaved edits shows the browser's leave prompt. → Task 1 Step 5 check.
3. Right after Save & render the editor is still "dirty" until the new data loads; leaving to the job page must not ask. → Task 2 Step 4 check.
4. A shorter window (1366 × 650 visible, 1280 × 720) must keep the timeline fully visible; the panel grid scrolls inside itself instead. → Task 2 Step 4 check.
5. Opened directly by URL while the job is rendering, for a job whose original take is missing, or for an unknown id: busy note / view-only banner / error with a way back, never a blank page. → Task 1 Step 5 and Task 2 Step 4 checks.

---

### Task 1: The page, the route and the leave guard

**Files:**
- Modify: `web/src/main.tsx` (router)
- Create: `web/src/lib/useUnsavedGuard.ts`
- Create: `web/src/pages/TimelineEdit.tsx`
- Modify: `web/src/App.tsx` (route, `main` padding)
- Modify: `web/src/components/RedoNote.tsx` (entry button)
- Modify: `web/src/pages/JobDetail.tsx` (drop the timeline guard)

**Interfaces:**
- Produces: `useUnsavedGuard(dirty: boolean): { allowLeave: () => void }` — while `dirty`, blocks in-app navigation with `useBlocker` (confirm `Discard unsaved timeline changes?`; OK → `blocker.proceed()`, Cancel → `blocker.reset()`), and adds a `beforeunload` handler. `allowLeave()` sets a ref so the next navigation is not blocked (used after a save).
- Produces: `TimelineEdit` default export; it renders `<TimelineEditor job={job} header={…} onDirtyChange={setDirty} onRendering={leave} />` (props defined in Task 2; in this task pass them and let Task 2 make the editor use them — until then add `header` and `onRendering` as optional props that `TimelineEditor` renders/calls in the simplest way: header above the existing layout, `onRendering` called in the three `onSuccess` handlers when `r.changed` / after removal).
- `leave()` in TimelineEdit: `allowLeave()` then, if `location.state?.fromJob` is true, `nav(-1)`, else `nav(\`/jobs/${id}\`, { replace: true })`.

- [ ] **Step 1: Switch to a data router.** In `main.tsx` replace `<BrowserRouter>` with `<RouterProvider router={createBrowserRouter([{ path: '*', element: <><App /><Toaster … /></> }])} />` (same Toaster props; router created once at module level). `App`'s own `<Routes>` stay as they are.

- [ ] **Step 2: Write `useUnsavedGuard`** in `web/src/lib/useUnsavedGuard.ts` as specified above. The blocker function returns `dirty && !allowed.current && next.pathname !== current.pathname`.

- [ ] **Step 3: Write `TimelineEdit`.** Loads the job with the same query JobDetail uses (`queryKey: ['job', id]`, `api.get<Job>(\`/api/jobs/${id}\`)`, refetch every 1500 ms while queued/running). Loading: spinner line `Loading the job…`. Error: the message and a `Back to jobs` link to `/jobs`. The header passed to the editor: an outline small button `← Back to job` (ArrowLeft icon; calls `back()` — the same navigation as `leave()` but WITHOUT `allowLeave()`, so the blocker asks when dirty), the job title (`jobTitle(job)`, same import JobDetail uses) in semibold, and muted `Fix on the timeline · {job.product_name}` (omit the product part when null). Register the route `<Route path="/jobs/:id/timeline" element={<TimelineEdit />} />` in `App.tsx`. In `App.tsx`, when the path matches `/^\/jobs\/[^/]+\/timeline$/`, `main` uses `pb-24 md:pb-0` instead of `pb-24 md:pb-8`.

- [ ] **Step 4: Change the entry and drop the old guard.** `RedoNote`: remove the mode tablist, `mode` state, `redo-mode` key, `onDirtyChange` prop and the `TimelineEditor` import; the header keeps its title and gets an outline small button `Fix on the timeline` (SlidersHorizontal icon) that does `nav(\`/jobs/${job.id}/timeline\`, { state: { fromJob: true } })`; the content is always `<NoteFixes job={job} />`. `JobDetail`: remove `tlDirty`, its effect (beforeunload + link capture) and `canLeave`; every former `canLeave()` call site behaves as if it returned true (`ReviewBar` keeps its prop only if other callers need it; otherwise drop the prop).

- [ ] **Step 5: Verify.**
Run: `cd web; npm run build; npm run lint; npm test` → build OK, lint no new warnings, 23 tests pass.
Then with the dashboard running (rebuild `web/dist`; the server serves it), in a separate browser tab, without saving: open a finished job → Redo tab → `Fix on the timeline` opens `/jobs/<id>/timeline`; `← Back to job` returns to the job. Make a cut, then press browser Back → the prompt appears; Cancel keeps the cut; sidebar `Jobs` link → prompt; reload → browser leave prompt. Discard the cut, Back → no prompt. `/jobs/nope/timeline` → error with `Back to jobs`.

- [ ] **Step 6: Commit**
```bash
git add web/src/main.tsx web/src/lib/useUnsavedGuard.ts web/src/pages/TimelineEdit.tsx web/src/App.tsx web/src/components/RedoNote.tsx web/src/pages/JobDetail.tsx web/src/components/timeline/TimelineEditor.tsx
git commit -m "timeline: open the editor on its own page, ask before leaving with unsaved edits"
```

### Task 2: Full-height layout of the editor

**Files:**
- Modify: `web/src/components/timeline/TimelineEditor.tsx` (JSX from the `return` of the loaded state, plus the loading/error returns)

**Interfaces:**
- Consumes: from Task 1, `TimelineEdit` passes `header: ReactNode`, `onDirtyChange: (dirty: boolean) => void`, `onRendering: () => void`.
- Produces: `TimelineEditor({ job, header, onDirtyChange, onRendering }: { job: Job; header: ReactNode; onDirtyChange: (dirty: boolean) => void; onRendering: () => void })` — all required.

Layout (only positions change; every element below already exists, move it):

```
lg and up: root = h-dvh grid grid-rows-[auto_auto_1fr_auto]   (below lg: plain grid gap-4, top bar sticky)
row 1  top bar (border-b, px-4 py-3, flex items-center gap-2):
       {header} · flex-1 spacer · "Unsaved changes" chip (bg-primary/15 text-primary, only when dirty)
       · Undo · Redo · Discard · Save & render (primary)      busy note "Wait for the current run to finish" under/next to Save
row 2  banners: "Original take not found" (existing block), only when present
row 3  middle (min-h-0, flex gap-4 px-4 py-4):
       left  preview column: video box sized by height — h-full, aspect-[9/16], max-w-[40vw];
             under it play/pause, time / total, current word (the existing pieces)
       right min-h-0 overflow-y-auto grid grid-cols-2 content-start gap-3:
             Selected card (col-span-2): the existing panel modes, unchanged inside
             Hook card | Your changes card (each a rounded-lg border bg-card p-3; Hook card hidden when
             there is no hook and it was not removed — then Your changes spans both columns)
             the help text moves out of the Selected card into a muted line under the grid (col-span-2)
             when nothing is selected the Selected card shows "Nothing selected" in muted text
row 4  timeline (border-t bg-card/50 px-4 pt-2 pb-3): <TimelineTrack …/> unchanged props
```

- [ ] **Step 1: Restructure the JSX** of `TimelineEditor` to the layout above. Loading and error states render inside the same shell (top bar with `{header}`, the message in the middle) so Back is always reachable. Remove the "Unsaved changes" line from Your changes (it is now the chip). Call `onRendering()` in `save.onSuccess` when `r.changed`, in `reset.onSuccess` when `r.changed`, and in `removeFix.onSuccess`, after the existing toast and `refresh`.

- [ ] **Step 2: Fit the height.** The preview box takes the middle row's height (`h-full` inside a `min-h-0` row; width follows the 9:16 aspect). The panel column scrolls inside (`overflow-y-auto`) when the window is short; the timeline row never shrinks.

- [ ] **Step 3: Build and lint.**
Run: `cd web; npm run build; npm run lint; npm test` → build OK, no new lint warnings, 23 tests pass.

- [ ] **Step 4: Browser check (separate tab, never Save on the user's jobs).** Rebuild `web/dist`. Open a finished job's timeline page.
  - At 1280 × 800 (resize_window): no page scrollbar; top bar, preview, Selected card, all four timeline rows visible (check with `document.documentElement.scrollHeight <= innerHeight` and a screenshot).
  - At 1280 × 650: timeline still fully visible, panels scroll inside.
  - At mobile preset (375 × 812): stacked, page scrolls, top bar sticks.
  - Select a word, Cut, Undo, Redo, double-click a word and Cancel, mark a range and Clear, Space plays: same behaviour as before.
  - Saving cannot be tried on the user's real jobs: confirm by reading the code that `onRendering` runs `allowLeave()` before navigating (Review Focus 3).
  - Discard, then reset the viewport to desktop and close the tab.

- [ ] **Step 5: Commit**
```bash
git add web/src/components/timeline/TimelineEditor.tsx
git commit -m "timeline: full-height page layout (top bar, big preview, side panels, docked timeline)"
```

### Task 3: Docs

**Files:**
- Modify: `docs/superpowers/specs/2026-12-05-timeline-page-layout-design.md` (only if a ruling above changed it: note that reset and take-out also go back to the job page)
- Add: `docs/superpowers/plans/2026-12-05-timeline-page-layout.md`

- [ ] **Step 1: Update the spec line** "After Save & render" to say Save, Reset to automatic cut and taking a change out all go back to the job page.
- [ ] **Step 2: Commit**
```bash
git add docs/superpowers/specs/2026-12-05-timeline-page-layout-design.md docs/superpowers/plans/2026-12-05-timeline-page-layout.md
git commit -m "docs: timeline editor page design and plan"
```
