# Timeline editor on its own page: design

## Why

The timeline editor works, but it sits inside the job page's Redo tab, squeezed into the right-hand column. The result: two video players on screen (the finished video and the small preview), Save and Undo scroll out of reach, and the timeline is narrow and starts below the fold, so its words row needs scrolling. The user likes the current look and controls; only the positioning is wrong. They do not want to copy an editing app.

## Goal

Give "Fix on the timeline" a whole screen of its own, laid out so a laptop (1280 × 800) shows everything at once: one big preview, the edit controls, and the full timeline, without scrolling.

Non-goals: new editing features, colour or control changes, backend or engine changes. Behaviour (clicks, keys, undo history, save payload, toasts) stays as it is.

Anti-goal: losing unsaved edits silently when leaving the page.

## Approaches

- **A. Its own page, `/jobs/:id/timeline` (picked).** Full width, one big preview, a fixed top bar with Undo, Redo, Discard and Save, and the timeline docked at the bottom across the full width.
- **B. Rearrange the job page.** Pull the timeline out under both columns and let the big player play the preview while editing. Rejected: the job's header, tabs and banners still take room, Save still scrolls away, and on 800 px the timeline still starts low.

The user picked A after seeing both as full-page demos (`.superpowers/brainstorm/.../layout-full.html`).

## Design

**Route and entry.** New route `/jobs/:id/timeline` (page `web/src/pages/TimelineEdit.tsx`) inside the normal app shell (sidebar stays). In the Redo tab, "Fix on the timeline" becomes a button that opens this page; "Describe what's wrong" stays inline as today. The remembered `redo-mode` choice is dropped.

**Layout at desktop width**, top to bottom, filling the window height (no page scroll):

1. **Top bar:** "← Back to job", job name, product name, then on the right "Unsaved changes" chip, Undo, Redo, Discard, Save & render (primary yellow). Always visible.
2. **Middle:** left, the preview video, sized by the available height (9:16), with play/pause, the time and the current word under it. Right, a two-column grid: **Selected** card spanning both columns (the existing panel modes: marked range / caption edit form / selection / help), then **Hook** and **Your changes** side by side (with Reset to automatic cut), then the one-line hint.
3. **Bottom:** the existing timeline track, full width, zoom on its header.

The "Original take not found" and "Making a preview…" states keep their current wording, inside the preview area and as a banner under the top bar.

**Narrow screens (phone over LAN, below `lg`):** stack the preview, the controls and the timeline and let the page scroll; the top bar stays sticky.

**Leaving the page.** The unsaved-changes guard moves from `JobDetail` to the new page: "← Back to job", sidebar links and closing the tab ask "Discard unsaved timeline changes?". JobDetail drops its `tlDirty` guard.

**After Save & render.** Go back to the job page, where the queued render and its progress show, with the existing toast. *(My call, approved: the render takes a while and the job page is where progress lives.)* Reset to automatic cut and taking a change out also queue a render and go back the same way, but only when no other edits are unsaved; otherwise the editor stays open so those edits can still be saved.

**Code shape.** `TimelineEditor` keeps its state and logic; its JSX is split into the regions above (top bar actions, preview column, side panels, track) so the page can place them. `TimelineTrack` is unchanged apart from taking the full width.

## Left to the builder

Exact breakpoints and spacing, how the preview height is computed (CSS grid with `min-h-0` is enough), and how the side grid shrinks when the window is shorter than 800 px (panels scroll inside, the timeline stays visible).
