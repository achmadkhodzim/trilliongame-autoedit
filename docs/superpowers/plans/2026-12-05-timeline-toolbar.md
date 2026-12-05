# Timeline toolbar and Add / Cut at the playhead: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put every timeline action in one icon toolbar right above the timeline, add Add left / Add right at the playhead, rename "Your changes" to "Saved fixes", move the help text behind a "?" button, and keep the playhead still while a clip's end is dragged.

**Architecture:** The pure playhead logic in `web/src/lib/timeline.ts` grows from "cut only" to "cut or add" (unit-tested with `node --test`). `TimelineTrack` gets two slots in its zoom row (`toolbar` on the left, `end` after the legend) and holds the playhead line still during an edge drag. `TimelineEditor` builds the toolbar contents from controls that today live in its top bar, under the preview and in the "Selected" panel, then drops that panel and the help paragraph.

**Tech Stack:** React 19, TypeScript, Tailwind 4, shadcn-style components on the `radix-ui` package (already installed: it exports `Tooltip` and `Popover`), lucide-react icons, `node --test` for `src/lib`.

**Spec:** `docs/superpowers/specs/2026-12-05-timeline-toolbar-design.md`

## Global Constraints

- Dashboard copy is English. Toolbar buttons are icons only, each with a tooltip saying what it does and its key; each icon button keeps an `aria-label`.
- Top-bar buttons (Discard, Save & render) keep their text labels.
- No new npm dependencies.
- Clicks, keys, undo history, the save payload and toasts stay as they are unless this plan names them.
- Web tests cover pure `src/lib` only (`npm test`); there is no React test harness. UI tasks are verified with `npm run build`, `npm run lint` (no new warnings in the files touched; the existing ones in `Products.tsx`, `Templates.tsx` and `JobDetail.tsx` stay) and a browser check.
- Browser checks: the dashboard on `http://localhost:8000` serves `web/dist` (run `npm run build` first, then reload). Use a new tab, always pass its `tabId`, never Save & render, Reset or take a fix out on the user's jobs, and close the tab when done. Use job `20261204-215501-img-6340`, page `/jobs/20261204-215501-img-6340/timeline`.
- Commit only the files the task names; never commit `engine/autoeditaff/llm.py` or `.superpowers/`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Disabled icon buttons and tooltips.** The shared `Button` has `disabled:pointer-events-none`, so a disabled button never gets hover: its tooltip must still show (the spec wants the reason shown). Checked in Task 2's browser step.
2. **Playhead exactly at a clip end, at 0 or at the take's end.** Cut/Add must not offer a zero-length action, and the disabled tooltip must still say Cut vs Add correctly. Unit-tested in Task 1.
3. **Edge drag cancelled** (pointer cancel, lost capture) or ending in a merge: the preview must still return to the held playhead. Checked in Task 5.
4. **Typing `[` or `]` in the caption field** must type the character, not cut. The existing input guard covers it once the field moves into the toolbar. Checked in Task 3.
5. **Narrow window (375 px) and a job without a hook:** the toolbar wraps onto more lines without sideways scrolling, and Saved fixes fills the panel column alone. Checked in Tasks 2 and 4.

---

### Task 1: Playhead logic: cut or add on either side

**Files:**
- Modify: `web/src/lib/timeline.ts` (replace `sideOfPlayhead` at the end of the file)
- Test: `web/src/lib/timeline.test.ts` (replace the two `sideOfPlayhead` tests at the end)

**Interfaces:**
- Produces: `export type PlayheadAction = { kind: 'cut' | 'add'; range: Range | null }` and `export function playheadAction(keep: Range[], t: number, side: 'left' | 'right', duration: number): PlayheadAction`. `kind` is `'cut'` when `t` is inside a kept part (same test as today: `s - PLAY_EPS <= t < e`), else `'add'`. `range` is what to cut or put back, rounded to 3 decimals, or `null` when it would be shorter than `MIN_SLIVER`. Cut: left `[s, max(t, s)]`, right `[max(t, s), e]`. Add: left `[end of the last kept part ending at or before t, or 0, t]`, right `[t, start of the first kept part starting after t, or duration]`. `sideOfPlayhead` is removed.

- [ ] **Step 1: Write the failing tests** (replace the two `sideOfPlayhead` tests)

```ts
test('playhead in a kept part cuts that part on one side', () => {
  const keep: T.Range[] = [[0, 5], [8, 12]]
  assert.deepEqual(T.playheadAction(keep, 10, 'left', 20), { kind: 'cut', range: [8, 10] })
  assert.deepEqual(T.playheadAction(keep, 10, 'right', 20), { kind: 'cut', range: [10, 12] })
  assert.deepEqual(T.playheadAction(keep, 7.999, 'right', 20), { kind: 'cut', range: [8, 12] }) // a frame time just below the start
  assert.deepEqual(T.playheadAction(keep, 8, 'left', 20), { kind: 'cut', range: null })
  assert.deepEqual(T.playheadAction(keep, 11.99, 'right', 20), { kind: 'cut', range: null })
})
test('playhead in a cut part puts back up to the clip on that side', () => {
  const keep: T.Range[] = [[0, 5], [8, 12]]
  assert.deepEqual(T.playheadAction(keep, 6, 'left', 20), { kind: 'add', range: [5, 6] })
  assert.deepEqual(T.playheadAction(keep, 6, 'right', 20), { kind: 'add', range: [6, 8] })
  const both = T.restoreRange(T.restoreRange(keep, [5, 6], 20), [6, 8], 20)
  assert.deepEqual(both, [[0, 12]]) // both sides close the gap: one clip
})
test('add with no clip on that side reaches the take start or end', () => {
  const keep: T.Range[] = [[2, 5], [8, 12]]
  assert.deepEqual(T.playheadAction(keep, 1, 'left', 20), { kind: 'add', range: [0, 1] })
  assert.deepEqual(T.playheadAction(keep, 15, 'right', 20), { kind: 'add', range: [15, 20] })
  assert.deepEqual(T.playheadAction(keep, 5, 'left', 20), { kind: 'add', range: null }) // right at a clip end
  assert.deepEqual(T.playheadAction(keep, 20, 'right', 20), { kind: 'add', range: null }) // at the take's end
  assert.deepEqual(T.playheadAction(keep, 0, 'left', 20), { kind: 'add', range: null })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd web; npm test`
Expected: the three new tests fail with `T.playheadAction is not a function`; every other test passes.

- [ ] **Step 3: Implement `playheadAction` in `web/src/lib/timeline.ts`, replacing `sideOfPlayhead`**

- [ ] **Step 4: Run the tests**

Run: `cd web; npm test`
Expected: all pass (26 tests).

- [ ] **Step 5: Keep the editor compiling.** In `TimelineEditor.tsx`, switch the existing `leftCut` / `rightCut` lines and `cutSide` to `playheadAction(keep, player.time, side, duration)`. Use `.range` for now; Task 2 wires up Add. Run `npm run build`. Expected: it succeeds.

- [ ] **Step 6: Commit**

```bash
git add web/src/lib/timeline.ts web/src/lib/timeline.test.ts web/src/components/timeline/TimelineEditor.tsx
git commit -m "timeline: playhead logic can cut or put back on either side"
```

### Task 2: Tooltip primitives and the toolbar row (play, playhead pair, undo / redo)

**Files:**
- Create: `web/src/components/ui/tooltip.tsx`: shadcn-style `TooltipProvider`, `Tooltip`, `TooltipTrigger`, `TooltipContent` on `radix-ui`'s `Tooltip`, styled with `bg-popover text-popover-foreground` and a small shadow and `text-xs`.
- Create: `web/src/components/timeline/IconButton.tsx`
- Modify: `web/src/components/timeline/TimelineTrack.tsx` (Props, and the zoom header row at the top of the returned JSX)
- Modify: `web/src/components/timeline/TimelineEditor.tsx` (top-bar `actions`, the controls under the preview, the `<TimelineTrack>` call, the Add wiring)

**Interfaces:**
- Consumes: `playheadAction` from Task 1.
- Produces:
  - `IconButton({ label, tip, onClick, disabled, active, children }: { label: string; tip: string; onClick?: () => void; disabled?: boolean; active?: boolean; children: ReactNode })`. A `Button` with `size="icon-sm"` and `variant="ghost"`, or `variant="secondary"` when `active`. Its `aria-label` is `label`. It sits inside a `<span className="inline-flex">`, and that span is the `TooltipTrigger asChild`, so a disabled button still shows `tip` on hover and focus. Give the span `tabIndex={0}` only while the button is disabled.
  - `TimelineTrack` gets new props `toolbar?: ReactNode` and `end?: ReactNode`. The zoom row becomes: `toolbar` (left, `flex flex-wrap items-center gap-1`), then `ml-auto` with zoom out / slider / zoom in, then the legend, then `end`. The whole row is `flex flex-wrap items-center gap-x-3 gap-y-1`.
  - One `TooltipProvider delayDuration={300}` wraps the editor's returned shell.

- [ ] **Step 1: Create `tooltip.tsx` and `IconButton.tsx` as above.**

- [ ] **Step 2: Add the `toolbar` and `end` slots to `TimelineTrack` as above.** Run `npm run build`. Expected: it succeeds (nothing passes the slots yet).

- [ ] **Step 3: Move the controls into the toolbar.** In `TimelineEditor`, build `toolbar` and pass it to `TimelineTrack`. Left to right:
  1. **Play / pause.** `IconButton` with tip `Play (Space)` or `Pause (Space)`.
  2. **Time.** Today's time span: finished time / total, with the red "Cut part, take …" text.
  3. **Current word.** Muted and truncated at `max-w-32`. It moves here from under the preview.
  4. **A thin divider:** `<span className="mx-1 h-5 w-px bg-border" />`.
  5. **The playhead pair**, shown only when `editable`. Each side shows the icons for its `kind` and acts on `range`.
     | Side | kind | Icons | Tip when enabled | aria-label |
     |---|---|---|---|---|
     | Left | cut | `ArrowLeft` + `Scissors` | `Cut left of the playhead ([)` | `Cut left of the playhead` |
     | Right | cut | `Scissors` + `ArrowRight` | `Cut right of the playhead (])` | `Cut right of the playhead` |
     | Left | add | `ArrowLeft` + `Plus` | `Add left: put back up to the playhead ([)` | `Add left of the playhead` |
     | Right | add | `Plus` + `ArrowRight` | `Add right: put back from the playhead (])` | `Add right of the playhead` |

     When `range` is null the button is disabled and its tip is one of:
     - `Nothing to cut left of the playhead` / `Nothing to cut right of the playhead`
     - `Nothing to add left of the playhead` / `Nothing to add right of the playhead`
  6. **A divider**, then **Undo** (`Undo2`, `Undo (Ctrl+Z)`) and **Redo** (`Redo2`, `Redo (Ctrl+Shift+Z)`). These leave the top bar.

  `cutSide` becomes `playheadSide(side)`:
  - On `cut` it applies `cutRange`, shows the toast `Cut left of the playhead: X s of the take` (or right), and after a right cut seeks back one frame, as today.
  - On `add` it applies `restoreRange` and shows the toast `Put back left of the playhead: X s of the take` (or right).
  - The `[` / `]` keys call `playheadSide`.

  Remove the play / time / word block and the Cut left / Cut right buttons from under the preview. The preview box keeps its "Cut part" badge.

  The top bar keeps: the "Unsaved changes" chip, the busy note, Discard, Save & render.

- [ ] **Step 4: Build and lint.** Run `npm run build; npm run lint; npm test`. Expected: build succeeds, no lint warning in the touched files, and all tests pass.

- [ ] **Step 5: Browser check** in a new tab on the job page, at 1280×800 and at 375×812:
  - The toolbar row sits above the track, and the zoom is on its right.
  - Hovering each icon shows its tip after about 0.3 s. A disabled one shows its tip too: move the playhead to a clip's start and hover the left button.
  - Put the playhead in a gap with `video.currentTime`. The pair shows the Add icons. `[` grows the left clip to the playhead, and `]` grows the right one. Undo twice restores both.
  - At 375 px the toolbar wraps onto more lines, and there is no sideways scroll.
  - Close the tab without saving.

- [ ] **Step 6: Commit**

```bash
git add web/src/components/ui/tooltip.tsx web/src/components/timeline/IconButton.tsx web/src/components/timeline/TimelineTrack.tsx web/src/components/timeline/TimelineEditor.tsx
git commit -m "timeline: one icon toolbar above the track with play, Add / Cut at the playhead, undo and redo"
```

### Task 3: Selection actions and the caption field move into the toolbar

**Files:**
- Modify: `web/src/components/timeline/TimelineEditor.tsx` (the "selected" `<section>` and the `toolbar` from Task 2)

**Interfaces:**
- Consumes: `IconButton` and the `toolbar` slot from Task 2.

- [ ] **Step 1: Add a selection group to the toolbar** after the playhead pair, shown only when `editable` and something is marked or selected. It starts with a divider, then:
  - **A marked range:** the muted text `take 0:10.2–0:12.0 (1.8 s)` (same numbers as today's "Marked:" line), then three buttons:
    - Cut: `Scissors`, tip `Cut the marked part (Delete)`.
    - Put back: `CirclePlus`, tip `Put back the marked part`.
    - Clear: `X`, tip `Clear (Esc)`.
    Cut and Put back are disabled exactly as today.
  - **A word selection:** the quoted words, truncated at `max-w-48`, then:
    - Cut: `Scissors`, tip `Cut (Delete)`.
    - Put back: `CirclePlus`, tip `Put back`.
    - Fix text: `PenLine`. Its tip is `Fix the caption text (Enter or double-click)`, or `Put the word back first: cut words are not in the captions` when it can't be used. Shown only for a single word, as today.
    - Clear: `X`, tip `Clear (Esc)`.
  - **While fixing a caption** (`draftText != null`), the group shows the label `Caption for “word”` and today's input (same id, `autoFocus`, `maxLength={40}`, and Esc on the input cancels). Then:
    - Fix: `Check`, tip `Fix (Enter)`, submits the form.
    - Cancel: `X`, tip `Cancel (Esc)`.
    The group is a `<form>` with today's `onSubmit`.
  - **After a fix**, when there is a `more` offer: the text `“word” is in N more places.` plus a text button `Fix all N` (`size="xs"`, `variant="secondary"`).

- [ ] **Step 2: Delete the "selected" `<section>`** from the panels column: the View only, Marked, form, Selected and Nothing selected states. View-only is already explained by the banner.

- [ ] **Step 3: Build and lint.** Run `npm run build; npm run lint; npm test`. Expected: build succeeds, no new lint warnings in the touched file, and all tests pass.

- [ ] **Step 4: Browser check** in a new tab:
  - Click a word: the selection group appears in the toolbar, and Delete cuts it.
  - Double-click a word: the caption field opens in the toolbar.
  - Type `[x]` in the field: the field shows `[x]` and no clip changes.
  - Press Esc: the field closes.
  - Drag on the clip row: the marked-range group appears.
  - Undo everything, and close the tab without saving.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/timeline/TimelineEditor.tsx
git commit -m "timeline: selection actions and the caption field live in the toolbar; Selected panel removed"
```

### Task 4: Middle row: Saved fixes, help behind "?"

**Files:**
- Create: `web/src/components/ui/popover.tsx`: shadcn-style `Popover`, `PopoverTrigger`, `PopoverContent` on `radix-ui`'s `Popover`.
- Modify: `web/src/components/timeline/TimelineEditor.tsx` (the panels column and the `end` slot)

**Interfaces:**
- Consumes: the `end` slot from Task 2.

- [ ] **Step 1: Rename "Your changes" to "Saved fixes".**
  - When the list is empty, it says `None yet. Fixes show here after Save & render.`
  - The hook card's removed-state text reads `Removed. Take “Remove the hook” out of Saved fixes to bring it back.`
  - Everything else in that card stays as it is: the ✕ buttons and Reset to automatic cut.

- [ ] **Step 2: Re-lay the middle row from `lg` up.**
  - The preview column takes the free width and centres the 9:16 box at full row height.
  - The panels column is `lg:w-80 lg:shrink-0 lg:overflow-y-auto`, with the Hook card and then Saved fixes stacked inside it.
  - Below `lg` everything stacks as today: preview, then the cards.

- [ ] **Step 3: Replace the help paragraph with a "?" button** in the `end` slot.
  - It is an `IconButton` with `CircleHelp`, tip `How to edit and shortcuts`, opening a `Popover` (`w-80 text-xs`).
  - The popover has a list of how-to lines:
    - `Click a word to select it; shift-click or drag for more. Double-click fixes its caption.`
    - `Click a part on the clip row to select it whole, or drag along it to mark any stretch.`
    - `Drag the white ends of a clip to lengthen or shorten it (Alt: no snapping).`
    - `Click the time row to move the playhead.`
  - Then a key list:
    - `Space` play / pause
    - `Delete` cut the selection
    - `[` `]` cut or add left / right of the playhead
    - `Enter` fix the caption
    - `Ctrl+Z` undo
    - `Ctrl+Shift+Z` / `Ctrl+Y` redo
    - `Esc` clear
  - Show the button in view-only mode too.

- [ ] **Step 4: Build and lint.** Run `npm run build; npm run lint; npm test`. Expected: build succeeds, no new lint warnings in the touched files, and all tests pass.

- [ ] **Step 5: Browser check** in a new tab:
  - At 1280×800 the page does not scroll and the preview is taller than before.
  - "?" opens the help, and Esc or an outside click closes it.
  - On a job without a hook (find one with `curl -s localhost:8000/api/jobs/<id>/timeline` where `hook` is null and `hook_off` is false, or skip if none), Saved fixes stands alone.
  - Close the tab without saving.

- [ ] **Step 6: Commit**

```bash
git add web/src/components/ui/popover.tsx web/src/components/timeline/TimelineEditor.tsx
git commit -m "timeline: Saved fixes beside a bigger preview; help behind a ? button"
```

### Task 5: The playhead stays put while a clip's end is dragged

**Files:**
- Modify: `web/src/components/timeline/TimelineTrack.tsx` (`edgeDown`, `dragEnd` and the playhead `div`)

**Interfaces:**
- Consumes: `time` and `onSeek` props, as today.

- [ ] **Step 1: Hold the playhead during the drag.**
  - In `edgeDown`, store the current `time` in a ref (`held`).
  - The playhead line renders at `held.current` while a drag is in progress. Use `draft != null || drag.current != null` to decide; the `inCut` colour uses the same held time. Otherwise it renders at `time`.
  - `dragMove` keeps calling `onSeek` with the edge frame, as today, so the preview shows the edge.
  - In `dragEnd`, for both commit and cancel, call `onSeek(held.current)` and then clear `held`.
  - The follow-while-playing scroll effect ignores times during a drag.

- [ ] **Step 2: Build and lint.** Run `npm run build; npm run lint; npm test`. Expected: build succeeds, no new lint warnings in the touched file, and all tests pass.

- [ ] **Step 3: Browser check** in a new tab:
  - Put the playhead mid-clip and note `video.currentTime`.
  - Drag a clip's end with pointer events dispatched on the handle (`[aria-label^="End of kept part"]`). During the drag, the playhead element's `left` does not change while `video.currentTime` follows the edge. After release, `video.currentTime` is back to the noted time.
  - Repeat, ending with a `pointercancel`: same result, and the clip is unchanged.
  - Drag one end into the neighbouring clip so they merge: the playhead still returns.
  - Undo, and close the tab without saving.

- [ ] **Step 4: Commit**

```bash
git add web/src/components/timeline/TimelineTrack.tsx
git commit -m "timeline: dragging a clip end shows the edge in the preview but leaves the playhead where it was"
```
