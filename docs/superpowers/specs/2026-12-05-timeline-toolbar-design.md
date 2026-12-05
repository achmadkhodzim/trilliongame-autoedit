# Timeline page: one toolbar by the timeline, Add / Cut at the playhead: design

## Why

The editing flow on the timeline page is fine; the placement is not. Buttons that act on the timeline sit far from it (Undo and Redo in the top bar, Cut left and Cut right under the preview, selection actions in a "Selected" panel that mostly says "Nothing selected."). "Your changes" is unclear: the user had to ask what it is. Dragging a clip's end also drags the playhead along, which the user does not want.

## Goals

- Everything that acts on the timeline lives in one toolbar row right above it (the row where zoom is today).
- Toolbar buttons are icons only, each with a tooltip saying what it does and its key.
- Add left / Add right at the playhead, mirroring Cut left / Cut right.
- Dragging a clip's end leaves the playhead where it was.

Non-goals: a new editing flow, colour changes, backend or engine changes. Clicks, keys, undo history, the save payload and toasts stay as they are unless named here.

Anti-goal: a toolbar of look-alike icons nobody can tell apart; every icon must say what it does on hover.

## Approaches

- **A. One pair of playhead buttons that switches (picked).** With the playhead inside a clip the pair is Cut left / Cut right; in a cut part it is Add left / Add right. Same place, same keys `[` and `]`, the icon changes. Compact, and never shows a button that cannot be used.
- **B. Four buttons always shown.** Fixed positions, but two are always greyed out and the row is wider. Rejected: the point of this change is a tidy toolbar.

## Design

**Top bar (page-level only):** Back to job, job and product name, then the "Unsaved changes" chip, Discard, Save & render. Undo and Redo move out of it. These keep their text labels.

**Middle row:** the big preview on the left (play button, time and current word move out from under it). On the right, the Hook card and **"Saved fixes"** (today's "Your changes": the fixes kept from earlier Save & renders, each removable, with Reset to automatic cut), smaller than today. The "Selected" panel and the long help paragraph are removed.

**Timeline toolbar** (one row above the track, left to right):
1. Play / pause and the time (finished-video time / total; "Cut part" in red when the playhead is in one).
2. The playhead pair: Cut left / Cut right, or Add left / Add right (see below). Keys `[` and `]`.
3. Selection actions, shown only when something is selected (words or a marked range): the selected text or range, Cut, Put back, Fix text, Clear. Fixing a caption opens its small text field in this same spot (Enter fixes, Esc cancels; "Fix all N" appears here too).
4. Undo, Redo.
5. Zoom (out, slider, in), the Kept / Cut / Hook legend, and a "?" button that shows the shortcuts and the short how-to that the help paragraph holds today.

On narrow screens the toolbar wraps onto two lines; nothing scrolls sideways.

**Icons and tooltips:** every toolbar button is an icon with a real tooltip (shadcn Tooltip on the radix-ui package already installed, short delay), text like "Cut left of the playhead ([)". Disabled buttons still show their tooltip with why ("Move the playhead into a kept part, past its start"). Each icon button keeps an aria-label.

**Add at the playhead** (playhead in a cut part):
- Add left puts back the cut stretch from the clip on the left's end up to the playhead: that clip grows right to the playhead.
- Add right puts back the cut stretch from the playhead up to the next clip's start: that clip grows left to the playhead.
- Both in one gap closes it and the two clips merge.
- *(My call)* With no clip on that side, Add puts back from the take's start (Add left) or to its end (Add right).
- Toast like the cuts: "Put back left of the playhead: 2.1 s of the take".

**Dragging a clip's end:** while dragging, the preview shows the edge frame as today, but the playhead line on the timeline stays where it was; on release the preview returns to the playhead.

## Left to the builder

Which icons (they must read as different for Cut vs Add and left vs right), tooltip delay, the toolbar's exact spacing and wrap point, and how "Saved fixes" lays out next to the Hook. The playhead pure logic (`sideOfPlayhead` today) gains the Add case with unit tests.
