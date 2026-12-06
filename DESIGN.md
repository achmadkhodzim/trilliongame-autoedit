---
name: AutoEdit
description: The dispatch desk for an Indonesian affiliate video team, Material 3 Expressive in navy with one basket-gold accent, light and dark
colors:
  navy: "#022451"
  on-navy: "#ffffff"
  periwinkle: "#adc7fd"
  on-periwinkle: "#122f5d"
  tonal-blue: "#d9e2fb"
  on-tonal-blue: "#141b2c"
  night-tonal: "#40495d"
  basket-gold: "#ffd400"
  basket-ink: "#3b2f00"
  page-mist: "#efedf2"
  card-white: "#ffffff"
  well-mist: "#e9e7ec"
  ink: "#1a1b1f"
  slate-ink: "#44474f"
  outline: "#747780"
  outline-soft: "#c4c6d0"
  night-page: "#121317"
  night-card: "#1e1f23"
  night-raised: "#292a2d"
  night-well: "#343538"
  fog: "#e3e2e6"
  night-slate: "#c4c6d0"
  night-outline: "#8e909a"
  night-outline-soft: "#44474f"
  ok-green: "#006c53"
  ok-green-night: "#63dbb5"
  bad-red: "#ba1a1a"
  bad-red-night: "#ffb4ab"
  run-blue: "#305da8"
  run-blue-night: "#adc6ff"
  warn-amber: "#835500"
  warn-amber-night: "#ffb955"
  shopee-orange: "#b62507"
  shopee-orange-night: "#ff6a3d"
  tiktok-teal: "#006a67"
  tiktok-cyan-night: "#2ee6e0"
  clip-lilac: "#7267dc"
  clip-edge: "#594dc1"
  hook-sky: "#006492"
  chart-done: "#a98c00"
  chart-failed: "#a83739"
  chart-shopee: "#d93f21"
  chart-tiktok: "#00968f"
typography:
  headline:
    fontFamily: "Roboto Flex Variable, Roboto, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 400
    lineHeight: "2rem"
  title-large:
    fontFamily: "Roboto Flex Variable, Roboto, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 500
    lineHeight: "1.75rem"
  title:
    fontFamily: "Roboto Flex Variable, Roboto, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1
  body:
    fontFamily: "Roboto Flex Variable, Roboto, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
  label:
    fontFamily: "Roboto Flex Variable, Roboto, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.43
    letterSpacing: "0.01em"
  label-small:
    fontFamily: "Roboto Flex Variable, Roboto, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
  data:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.33
    fontFeature: "\"tnum\""
rounded:
  field: "4px"
  sm: "9.6px"
  press: "12px"
  card: "16px"
  xl: "22.4px"
  dialog: "28px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-filled:
    backgroundColor: "{colors.navy}"
    textColor: "{colors.on-navy}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "8px 20px"
    height: "40px"
  button-tonal:
    backgroundColor: "{colors.tonal-blue}"
    textColor: "{colors.on-tonal-blue}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "8px 20px"
    height: "40px"
  button-outlined:
    textColor: "{colors.navy}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "8px 20px"
    height: "40px"
  button-text:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "8px 20px"
    height: "40px"
  button-destructive:
    backgroundColor: "{colors.bad-red}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.full}"
    padding: "8px 20px"
    height: "40px"
  fab-new-edit:
    backgroundColor: "{colors.basket-gold}"
    textColor: "{colors.basket-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.2xl}"
    size: "56px"
  text-field:
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "4px 12px"
    height: "40px"
  card:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.2xl}"
    padding: "24px"
  dialog:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.dialog}"
    padding: "24px"
  menu:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "12px"
  nav-item:
    textColor: "{colors.slate-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "0 16px"
    height: "56px"
  nav-item-active:
    backgroundColor: "{colors.tonal-blue}"
    textColor: "{colors.on-tonal-blue}"
  nav-bar-indicator:
    backgroundColor: "{colors.tonal-blue}"
    textColor: "{colors.on-tonal-blue}"
    rounded: "{rounded.full}"
    height: "32px"
    width: "56px"
  segmented-selected:
    backgroundColor: "{colors.tonal-blue}"
    textColor: "{colors.on-tonal-blue}"
    rounded: "{rounded.full}"
    height: "40px"
  badge-new-takes:
    backgroundColor: "{colors.basket-gold}"
    textColor: "{colors.basket-ink}"
    rounded: "{rounded.full}"
    padding: "0 6px"
  label-not-posted:
    backgroundColor: "{colors.bad-red}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.lg}"
    padding: "2px 8px"
  label-shopee-only:
    backgroundColor: "{colors.shopee-orange}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.lg}"
    padding: "2px 8px"
  label-tiktok-only:
    backgroundColor: "{colors.tiktok-teal}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.lg}"
    padding: "2px 8px"
  label-posted-both:
    backgroundColor: "{colors.ok-green}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.lg}"
    padding: "2px 8px"
---

# Design System: AutoEdit

## Overview

**Creative North Star: "The Dispatch Desk"**

AutoEdit is the desk where takes arrive, edits run, and finished videos are sent out to Shopee and TikTok. The owner chose Google Material 3 Expressive as the language and "Navy with gold" as the palette: a deep navy seed (#1F3A68) run through material-color-utilities SchemeFidelity, so every surface, container and outline is a measured tone of the same blue family, and one basket gold stamps the moment you start new work. The desk works in daylight and at night: light and dark are both first-class, each device follows its own setting by default, and anyone can flip it with the sun or moon button in every page header, or pick Like this device, Light or Dark on the Your account page (both per device).

The feel is soft, tonal and pressable. Panels are white (or near-black) slabs on a slightly tinted page with no borders, controls are full pills, and presses answer with a spring. Status colours carry state and platform colours carry destination, each always with a word or icon, so the desk reads at a glance on a phone in a hand.

**Key Characteristics:**
- Material 3 Expressive, Roboto Flex, tonal surfaces generated from one navy seed.
- Light and dark, chosen per device (Like this device / Light / Dark).
- One gold: the New edit FAB and new-take counts, nothing else.
- Pills for actions, tonal pills for selection, outlined fields for input.
- Reserved colours: state (ok, bad, run, warn) and platform (Shopee, TikTok), always labelled.
- Tabular figures, monospace for ids and timings.

## Colors

A tonal navy family in two modes, one gold accent, and reserved signal colours tuned per mode.

### Primary
- **Navy** (light) / **Periwinkle** (dark): filled buttons, links, outlined-button text, the focus outline, caret, selection accents, switch and slider fills, progress. Text on it is white in light and deep navy in dark.

### Secondary
- **Tonal Blue** (light) / **Night Tonal** (dark): the secondary container. Tonal buttons, the active nav pill and nav-bar indicator, the selected segment, text selection, slider and progress tracks.

### Tertiary
- **Basket Gold** with **Basket Ink** text: the brand accent, owner's decision. Used only on the New edit FAB and new-take count badges.

### Neutral
- **Page Mist** (light) / **Night Page** (dark): the page, also the browser bar colour.
- **Card White** / **Night Card**: cards and panels; **Night Raised** for popovers and dialogs in dark.
- **Well Mist** / **Night Well**: the tab track and muted wells.
- **Ink** / **Fog**: primary text. **Slate Ink** / **Night Slate**: secondary text, inactive nav.
- **Outline** / **Night Outline**: text-field and outlined-button edges, segment dividers. **Outline Soft**: dividers and hairlines.

### Signal colours
- **State:** ok green, bad red, run blue, warn amber, each with a light and a dark value. Status badges use a 15% tint with a 30% edge and an icon (spinner while running).
- **Platform:** Shopee orange and TikTok teal (TikTok cyan at night), with white or dark on-colours per mode.
- **Timeline:** clip lilac with clip edge for kept footage, hook sky for the hook.
- **Charts:** chart-done, chart-failed, chart-shopee and chart-tiktok, set per mode and validated with the dataviz palette validator against each mode's card.

### Named Rules
**The One Gold Rule.** Basket gold marks "start new work" (the FAB) and "new takes waiting" (the count). It is never a status, a chart series, a focus ring or decoration.

**The Reserved Signal Rule.** Ok, bad, run and warn mean state; Shopee and TikTok colours mean those platforms. Nothing else borrows them, and none appears without a word or icon beside it.

**The Solid Label Rule.** Upload state labels (Not posted yet, Shopee only, TikTok only, Posted on both) are solid fills with their on-colour text, never tints (owner's decision).

**The Seed Rule.** New neutrals and containers come from the navy seed's scheme, in both modes. Never hand-pick a grey or a blue.

## Typography

**Display Font:** Roboto Flex Variable (with Roboto, system-ui, sans-serif)
**Body Font:** Roboto Flex Variable
**Label/Mono Font:** the system monospace (ui-monospace) for ids, sizes and timings

**Character:** one variable grotesque with optical sizing on, the Material voice; headings sit at normal width and zero tracking, labels get a hair of tracking.

### Hierarchy
- **Headline** (400, 24px, 32px): dialog titles.
- **Title Large** (500, 22px, 28px): the top app bar page title.
- **Title** (600, 16px, line-height 1): card titles and section heads.
- **Body** (400, 14px, 1.43): UI copy, table cells, descriptions. Fields use 16px on phones so iOS does not zoom.
- **Label** (500, 14px, tracking 0.01em): buttons, nav items, segments, tabs, field labels.
- **Label Small** (500, 12px; 11px in the phone nav bar): hints, badges, sub-lines.
- **Data** (monospace, 12px, tabular): video ids, durations, sizes.

### Named Rules
**The Tabular Rule.** Every number that changes or lines up (counts, meters, durations, ids) uses tabular figures.

## Layout

- **Desktop (768px up):** a 256px navigation drawer that collapses to a 96px navigation rail (saved per device). The gold New edit FAB leads, then nav pills, then the account and Log out. Content sits in a centred column up to 1024px with 24px side padding.
- **Phones:** an M3 navigation bar fixed to the bottom on the card surface: icons in 56 by 32px indicator pills, 11px labels, and the 48px gold FAB inline in the row, with safe-area padding. Members and Accounts stay desktop pages.
- **Top app bar:** sticky, on the page colour at 95% with a blur, safe-area aware; the 22px title, then actions, the activity pill and notifications.
- **Responsive rules:** components respond to the main area's container width (container queries), not only the viewport. Wide tables scroll sideways rather than collapse.
- **Rhythm:** 4px base; 8, 12, 16 and 24px gaps. Cards pad 24px. Controls are 40px, 44px for tap targets on phones.

## Elevation & Depth

Depth is tonal first: a white card on the mist page (or a lighter near-black on the night page) separates without any border. Shadows are the three M3 levels and mean lift or float: level 1 on hover for filled and tonal buttons and on the active tab pill, level 2 for popovers and menus, level 3 for dialogs and the FAB.

### Shadow Vocabulary
- **Level 1** (`box-shadow: 0 1px 2px rgb(0 0 0 / 0.3), 0 1px 3px 1px rgb(0 0 0 / 0.15)`): hover lift, the active tab.
- **Level 2** (`box-shadow: 0 1px 2px rgb(0 0 0 / 0.3), 0 2px 6px 2px rgb(0 0 0 / 0.15)`): popovers, select menus; the FAB on hover.
- **Level 3** (`box-shadow: 0 1px 3px rgb(0 0 0 / 0.3), 0 4px 8px 3px rgb(0 0 0 / 0.15)`): dialogs, the FAB at rest.

### Named Rules
**The Tone-Then-Lift Rule.** Resting surfaces separate by tone, never by border or shadow. Shadows come only from the three M3 levels, and only for hover, menus, dialogs and the FAB.

## Shapes

One 16px root radius drives the scale: fields 4px (the M3 outlined field), tooltips 9.6px, cards and the FAB 16px, menus and popovers 22.4px, dialogs 28px, and every action and selection control a full pill. The gold FAB at 56px (48px on phones) is a 16px-cornered square that rounds toward 28px on press. Outlines are 1px in the outline colour on fields, outlined buttons and segmented groups; cards and dialogs have none.

## Components

### Buttons
Pills that respond with a spring.
- **Shape:** full pill; 40px tall (28, 36, 56px sizes; square icon buttons at 28, 36, 40, 48px).
- **Filled:** navy (periwinkle at night), 14px medium, 20px side padding; hover at 90% with level 1.
- **Tonal:** tonal blue; hover at 85% with level 1. **Outlined:** 1px outline edge, navy text, 8% navy wash on hover. **Text:** 8% ink wash on hover. **Destructive:** bad red.
- **Press:** the corner radius springs from the full pill to 12px over 300ms on the spring ease.
- **Focus / Disabled:** a 2px outline in the primary colour, offset 2px; disabled at 40% opacity.

### FAB (signature)
The gold New edit button: 56px, label beside the plus on the open drawer, icon only on the rail; 48px inline in the phone nav bar. Level 3 at rest, level 2 on hover.

### Chips and Labels
- **Status badge:** 15% tint, 30% edge and an icon in the state colour; "Ready to upload" uses the primary tint.
- **Upload state labels:** solid, see The Solid Label Rule.
- **New-take count:** gold pill, 10 to 11px semibold tabular.

### Cards / Containers
- **Corner Style:** 16px. **Background:** card surface on the page tint. **Border / Shadow:** none.
- **Internal Padding:** 24px, 24px between header and content.
- **Dialogs:** 28px corners, raised surface, level 3, 24px padding, 24px regular title, a round 40px close button; open and close fade and scale from 95% on the emphasized ease.

### Inputs / Fields
- **Style:** M3 outlined field: transparent fill, 1px outline edge, 4px corners, 40px tall, 12px side padding.
- **Hover / Focus:** the edge darkens to ink on hover; on focus it turns primary with a 1px primary ring (2px total).
- **Error / Disabled:** a bad-red edge; 50% opacity.
- **Field wrapper:** 14px medium label left, 12px tabular hint right, 6px above.

### Selection controls
- **Segmented buttons:** one outlined pill split into 40px segments; the picked one gets tonal blue and a check that pops in. Used for the theme switch (Like this device / Light / Dark) and the language switch.
- **Top-bar icon buttons:** 40px round, ink-variant icon, an 8% ink wash on hover. The sun or moon flips this device between light and dark (the icon spins in as it changes); the bell sits beside it.
- **Tabs:** a well-tinted pill track; the active tab is a card-coloured pill with level 1.
- **Switch:** M3, 52 by 32px track; the thumb grows from 16px to 24px when on, on the spring ease.
- **Slider:** 8px pill track in tonal blue, primary fill, a 6 by 24px bar handle that thins on press and shows a 15% halo on hover and focus.
- **Progress:** 8px tonal track with a primary fill on the emphasized ease.

### Navigation
- **Drawer:** 56px pill items, 20px icons, 14px medium; active gets tonal blue; hover an 8% ink wash.
- **Rail:** icons in 56 by 32px indicator pills with 12px labels below.
- **Phone nav bar:** see Layout; active indicator tonal blue, active label ink.

### Motion
Emphasized ease (`cubic-bezier(0.2, 0, 0, 1)`) for moves, colour changes and the drawer, 200 to 300ms. Spring ease (`cubic-bezier(0.3, 1.45, 0.45, 1)`) for presses and pops: button and FAB corners, the switch thumb, the slider handle. Reduced motion collapses all of it.

## Do's and Don'ts

### Do:
- **Do** derive any new colour from the navy seed's SchemeFidelity scheme and define it for both `:root` and `.dark`.
- **Do** keep basket gold (#ffd400) on the New edit FAB and new-take counts only.
- **Do** pair every state or platform colour with its word or icon.
- **Do** use full pills for actions and tonal blue for the selected item.
- **Do** separate panels by tone on the tinted page; lift only with the M3 levels.
- **Do** validate chart colours per mode with the dataviz validator before adding a series.

### Don't:
- **Don't** build for one mode only; every token has a light and a dark value.
- **Don't** put a border on cards or dialogs.
- **Don't** use raw Tailwind shadows or palette colours; use the shadow levels and tokens.
- **Don't** put tints on upload state labels; they stay solid.
- **Don't** use Shopee or TikTok colours for anything but those platforms.
- **Don't** use gold on the timeline, in charts or for focus.
