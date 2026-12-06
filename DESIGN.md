---
name: AutoEdit
description: The control room for an Indonesian affiliate video team, ink-violet with one basket-yellow action colour
colors:
  ink-violet: "#17142b"
  bench-violet: "#201c39"
  raised-violet: "#262143"
  tray-violet: "#2d2850"
  well-violet: "#2a2549"
  seam-violet: "#34305a"
  field-violet: "#3a3563"
  lilac-paper: "#f2efff"
  dusk-lilac: "#a39fc4"
  basket-yellow: "#ffd400"
  basket-ink: "#1a1600"
  go-mint: "#3ddbb0"
  run-blue: "#8fb4ff"
  stop-coral: "#ff6b6b"
  shopee-orange: "#ff6a3d"
  tiktok-cyan: "#2ee6e0"
  chart-shopee: "#f26339"
  chart-tiktok: "#1aa9a5"
  clip-lilac: "#7b6ff0"
  clip-edge: "#b8afff"
  hook-sky: "#7cc8ff"
typography:
  headline:
    fontFamily: "Plus Jakarta Sans Variable, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.02em"
    fontFeature: "\"ss01\", \"cv11\""
  title:
    fontFamily: "Plus Jakarta Sans Variable, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1
    fontFeature: "\"ss01\", \"cv11\""
  body:
    fontFamily: "Plus Jakarta Sans Variable, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
    fontFeature: "\"ss01\", \"cv11\""
  label:
    fontFamily: "Plus Jakarta Sans Variable, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
    fontFeature: "\"ss01\", \"cv11\""
  data:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.33
    fontFeature: "\"tnum\""
rounded:
  sm: "7.2px"
  md: "9.6px"
  lg: "12px"
  xl: "16.8px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.basket-yellow}"
    textColor: "{colors.basket-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.tray-violet}"
    textColor: "{colors.lilac-paper}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  button-outline:
    backgroundColor: "{colors.field-violet}"
    textColor: "{colors.lilac-paper}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  button-ghost:
    textColor: "{colors.lilac-paper}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  input:
    textColor: "{colors.lilac-paper}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
    height: "36px"
  card:
    backgroundColor: "{colors.bench-violet}"
    textColor: "{colors.lilac-paper}"
    rounded: "{rounded.xl}"
    padding: "24px"
  nav-item:
    textColor: "{colors.dusk-lilac}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  nav-item-active:
    backgroundColor: "{colors.tray-violet}"
    textColor: "{colors.lilac-paper}"
  badge-count:
    backgroundColor: "{colors.basket-yellow}"
    textColor: "{colors.basket-ink}"
    rounded: "{rounded.full}"
    padding: "0 6px"
  label-not-posted:
    backgroundColor: "{colors.stop-coral}"
    textColor: "#2b0606"
    rounded: "{rounded.full}"
    padding: "2px 8px"
  label-shopee-only:
    backgroundColor: "{colors.shopee-orange}"
    textColor: "#ffffff"
    rounded: "{rounded.full}"
    padding: "2px 8px"
  label-tiktok-only:
    backgroundColor: "{colors.tiktok-cyan}"
    textColor: "#002624"
    rounded: "{rounded.full}"
    padding: "2px 8px"
  label-posted-both:
    backgroundColor: "{colors.go-mint}"
    textColor: "#00261c"
    rounded: "{rounded.full}"
    padding: "2px 8px"
---

# Design System: AutoEdit

## Overview

**Creative North Star: "The Control Room"**

AutoEdit is the desk where an affiliate team watches its whole line at once: takes coming in, edits running on the GPU, videos waiting for review, posts going out to Shopee and TikTok. Every screen answers "what needs me, what is running, what went where" before anything else. The room is dark ink-violet so that the footage, the status colours and one yellow action button carry all the attention.

The room serves a social business, and its direction is energetic, not austere. The yellow is the same "keranjang kuning" basket yellow the team taps all day in the Shopee and TikTok apps, and Shopee orange and TikTok cyan mark where every video went. New work should lean into that: brighter moments when something finishes or gets posted, colour that celebrates progress, controls that feel physical. That energy lives in the details and the feedback, never in noise. Status stays readable at a glance, on a phone in a hand, outdoors.

The implemented system today is calmer than that direction: soft 12px cards, thin violet seams, 36px controls and almost no motion. Treat the tokens below as fact. Treat the energy and the chunkier components as the confirmed direction (2026-12-07) for new screens and refinements, not yet built.

**Key Characteristics:**
- Dark only: one ink-violet theme on every device (`color-scheme: dark`).
- One action colour: basket yellow, for what you do next.
- Status and platform colours are reserved and always paired with words or icons.
- Numbers, ids and sizes use tabular figures (monospace for ids like `V0042`).
- Phone first for uploaders (bottom tab bar), sidebar for the owner on the PC.
- Direction: energetic and social, chunky and tactile.

## Colors

A night-violet room in five steps of depth, lit by one yellow and a small set of reserved signal colours.

### Primary
- **Basket Yellow** (#ffd400): the one action colour. Primary buttons, the New edit button (round and floating on phones), the active mobile tab, the focus ring, unread counts and the progress fill on machine meters. Text on it is **Basket Ink** (#1a1600).

### Secondary
- **Shopee Orange** (#ff6a3d) and **TikTok Cyan** (#2ee6e0): platform identity. Posted-to labels, ticks on the report buttons, the Shopee/TikTok split in Uploads. Charts use the deeper **Chart Shopee** (#f26339) and **Chart TikTok** (#1aa9a5) so bars stay readable on the dark card.

### Tertiary
- **Go Mint** (#3ddbb0): done, approved, posted on both.
- **Run Blue** (#8fb4ff): running now, in the queue.
- **Stop Coral** (#ff6b6b): failed, destructive, not posted yet.
- **Clip Lilac** (#7b6ff0) with **Clip Edge** (#b8afff), and **Hook Sky** (#7cc8ff): the timeline editor only. Kept footage is lilac and the hook is sky blue, so yellow stays the action colour even on the timeline.

### Neutral
- **Ink Violet** (#17142b): the room, the page background.
- **Bench Violet** (#201c39): cards, the surfaces work sits on.
- **Raised Violet** (#262143): popovers, menus, tooltips.
- **Tray Violet** (#2d2850): secondary buttons, the active nav item, hover fills.
- **Well Violet** (#2a2549): muted wells, empty meters, skeletons.
- **Seam Violet** (#34305a): borders and dividers.
- **Field Violet** (#3a3563): input borders and outline-button fills.
- **Lilac Paper** (#f2efff): primary text.
- **Dusk Lilac** (#a39fc4): secondary text, hints, inactive nav.

### Named Rules
**The One Yellow Rule.** Basket yellow means "do this next" or "this has focus". It is never a status, never decoration, never a chart series.

**The Reserved Signal Rule.** Mint, blue and coral mean state; orange and cyan mean platform. Nothing else borrows them, and none appears without a word or icon beside it.

**The Solid Label Rule.** Upload state labels are solid fills with no transparency (owner's decision), with dark text, except Shopee only, which is white bold on orange.

## Typography

**Display Font:** Plus Jakarta Sans Variable (with system-ui, sans-serif)
**Body Font:** Plus Jakarta Sans Variable
**Label/Mono Font:** the system monospace (ui-monospace) for ids, sizes and timings

**Character:** one friendly geometric sans with stylistic set 01 and character variant 11 on everywhere, giving the rounded, open feel of the shopping apps; system monospace keeps ids and numbers machine-plain beside it.

### Hierarchy
- **Headline** (600, 1.125rem, tracking −0.02em): page titles in the sticky header ("Dashboard", "Upload").
- **Title** (600, 1rem, line-height 1): card titles and section heads; h1–h3 always tighten to −0.02em.
- **Body** (400, 0.875rem, 1.43): almost all UI copy, nav items, buttons, table cells.
- **Label** (500, 0.75rem): field labels, hints, sub-lines, badges. The most-used size; the room is dense.
- **Data** (monospace, 0.75rem, tabular): video ids, file sizes, durations, percentages.

### Named Rules
**The Tabular Rule.** Every number that changes or lines up (meters, counts, durations, ids) uses tabular figures so columns don't jitter while values update.

## Layout

- **PC:** a 224px sidebar (collapsible to 64px) holds the yellow New edit button, the nav and the account. Content sits in a centred column up to 1024px, with 16px side padding (24px from 768px up).
- **Wide pages:** the Upload table widens its page to 1280px, and the table keeps a 980px minimum width, scrolling sideways on phones rather than collapsing into cards.
- **Phones (below 768px):** the sidebar is replaced by a fixed bottom tab bar on a 95% background blur, with the round yellow New button in it and safe-area padding.
- **Headers:** page headers are sticky, on a 90% blurred background.
- **Responsive rules:** components respond to their container width (container queries on the main area), not only the viewport. Grids use `minmax(0, 1fr)` tracks so wide content can't push the page wider.
- **Rhythm:** a 4px base, mostly 8, 12, 16 and 24px gaps. Density is high: label-size text and 36px controls.
- **Direction:** touch targets grow toward 44px on phones.

## Elevation & Depth

Depth comes from tonal layering: ink → bench → raised violet, with seam-violet borders defining edges. Shadows are nearly absent. Cards carry only a faint small shadow, and real lift is reserved for things that float above the room: the floating New button and popovers (large shadow), and sticky bars (backdrop blur).

### Shadow Vocabulary
- **Card hairline** (`box-shadow: 0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)`): resting cards, barely there on the dark ground.
- **Float** (`box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`): the round New button on phones, menus.

### Named Rules
**The Tone-Not-Shadow Rule.** A surface is higher because it is lighter violet, not because it has a shadow. Shadows only mark things that truly float.

## Shapes

Gently rounded throughout, from one 12px root radius: controls 9.6px, cards 16.8px, pills fully round. Borders are 1px seam violet; outline buttons and inputs use the slightly brighter field violet. Counts, state labels and the mobile New button are full pills or circles, the one place the shape language gets playful. Direction: borders get bolder on interactive controls.

## Components

### Buttons
Tidy today, heading toward chunky and tactile.
- **Shape:** gently rounded (9.6px); 36px tall (32px small, 24px extra-small, 40px large; square icon buttons at the same sizes).
- **Primary:** basket yellow fill, basket-ink text, 14px medium; hover drops to 90% yellow. One per area.
- **Secondary / Outline / Ghost:** tray-violet fill; field-violet outline at 30% fill (hover 50%); ghost shows tray violet only on hover. Destructive is coral at 60%.
- **Focus:** 3px yellow ring at 50% plus a yellow border; disabled at 50% opacity.
- **Direction:** 44px tap height on phones, a pressed state (slight scale or inset) on tap, bolder borders.

### Chips and Labels
- **Count badge:** a yellow pill with ink text (11px semibold) on nav items.
- **Status badge:** a tinted pill (15% fill, 30% border) in mint, blue or coral with an icon, e.g. the spinning loader while running.
- **Upload state labels:** solid pills: Not posted yet (coral), Shopee only (orange, white bold), TikTok only (cyan), Posted on both (mint).

### Cards / Containers
- **Corner Style:** 16.8px.
- **Background:** bench violet on the ink room; seam border; card-hairline shadow.
- **Internal Padding:** 24px vertical with a 24px gap between header and content; tables run edge to edge with no vertical padding.

### Inputs / Fields
- **Style:** a 36px tall field with a transparent fill, a field-violet border, 9.6px corners and 12px side padding; placeholder in dusk lilac.
- **Focus:** a yellow border plus a 3px yellow ring at 50%.
- **Error:** a coral border and a coral ring.
- **Field wrapper:** a 14px medium label on the left and a 12px dusk hint with tabular figures on the right, 6px above the control.

### Navigation
- **Sidebar:** 14px dusk-lilac items with 16px icons. Hover and active get a tray-violet fill and lilac-paper text, and active is also medium weight. The yellow New edit button sits at the top, and the account and Log out at the bottom.
- **Mobile tab bar:** 10px labels under icons, active in yellow, with the yellow round New button in the row.

### Machine Meter (signature)
A label row (icon, name and a tabular value) over a thin yellow fill bar in a well-violet track, set in a 2-column grid of bordered tiles. It is the control-room heart of the Dashboard.

## Do's and Don'ts

### Do:
- **Do** keep basket yellow (#ffd400) for the next action, focus and counts only.
- **Do** pair every status or platform colour with its word or icon (Not posted yet, Shopee only, a spinner).
- **Do** use tabular figures for anything that counts, measures or identifies.
- **Do** build phone-first for uploaders: bottom tab bar, safe areas, and tables that scroll sideways rather than squeeze.
- **Do** add energy through feedback: a satisfying moment when an edit finishes or a post is reported.

### Don't:
- **Don't** add a light theme; the room is dark on every device.
- **Don't** put transparency on upload state labels; they stay solid.
- **Don't** use yellow on the timeline for footage or the hook; footage is clip lilac and the hook is hook sky.
- **Don't** use shadows to suggest depth on resting surfaces; step the violet instead.
- **Don't** use Shopee orange or TikTok cyan for anything but those platforms.
