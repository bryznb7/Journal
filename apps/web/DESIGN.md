---
name: Nowment
description: A self-hosted journal drawn as a tear-off desk day calendar, one white leaf per day.
colors:
  ground: "#f3f4f6"
  ground-2: "#eceef1"
  leaf: "#ffffff"
  edge: "#fbfbfc"
  hairline: "#e5e7eb"
  rule: "#dcdfe4"
  line: "#c9cdd4"
  control: "#7d8490"
  ink: "#1c1c1e"
  ink-2: "#3d434d"
  on-ink: "#ffffff"
  muted: "#5f6672"
  faint: "#9aa1ab"
  red: "#d93a3f"
  red-text: "#b42a30"
  blue: "#2a64cf"
  focus: "#2a64cf"
  amber: "#c98a12"
  amber-text: "#8a5a00"
  green: "#2f8a5f"
  green-text: "#1f7552"
  night-ground: "#121417"
  night-ground-2: "#181b1f"
  night-leaf: "#1c1f24"
  night-edge: "#191c20"
  night-hairline: "#2c3038"
  night-rule: "#2a2e35"
  night-line: "#3d434d"
  night-control: "#737b88"
  night-ink: "#eceef1"
  night-ink-2: "#c9ced6"
  night-on-ink: "#121417"
  night-muted: "#a3aab5"
  night-faint: "#5c636e"
  night-red: "#f07174"
  night-red-text: "#f58d90"
  night-blue: "#7aa7f5"
  night-amber: "#e0a83a"
  night-amber-text: "#e3b25e"
  night-green: "#4cb892"
  night-green-text: "#6fcf9f"
typography:
  numeral:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "140px"
    fontWeight: 800
    lineHeight: 0.78
    letterSpacing: "-0.06em"
    fontFeature: "lnum"
  headline:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 800
    lineHeight: "34px"
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: "30px"
    letterSpacing: "-0.015em"
  title-sm:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: "28px"
  heading:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: "22px"
  body:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: "20px"
  writing:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: "36px"
  reading:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: "24px"
rounded:
  hair: "2px"
  leaf-top: "4px"
  sm: "8px"
  control: "10px"
  panel: "12px"
  leaf: "4px 4px 12px 12px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
  "16": "64px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.control}"
    padding: "0.6rem 1rem"
    height: "44px"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0.6rem 1rem"
    height: "44px"
  button-secondary-hover:
    backgroundColor: "{colors.ground}"
  button-plain:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 0.6rem"
    height: "44px"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.red-text}"
    rounded: "{rounded.control}"
    height: "44px"
  input:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0.68rem 0.8rem"
    height: "44px"
  chip-button:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "44px"
  chip-button-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
  leaf:
    backgroundColor: "{colors.leaf}"
    rounded: "{rounded.leaf}"
  panel:
    backgroundColor: "{colors.ground-2}"
    rounded: "{rounded.panel}"
  dialog:
    backgroundColor: "{colors.leaf}"
    rounded: "{rounded.panel}"
    padding: "24px"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.control}"
    padding: "0.6rem 1rem"
    height: "44px"
  nav-link-current:
    backgroundColor: "{colors.leaf}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "44px"
---

# Design System: Nowment

This file records the Day Leaf design as it ships.
The tokens and shared primitives live in `app/globals.css`, screen styles in CSS modules beside their components (ADR 0061), and `styles.test.ts` checks the token values and their contrast.
When this file and the CSS disagree, the CSS is right and this file is fixed.

## Overview

**Creative North Star: "The Day Leaf"**

Every day is one leaf of a tear-off desk day calendar.
Today's leaf is a white sheet on a cool neutral ground, with a perforated top edge where it was torn from the block, a heavy Figtree date numeral, and ruled lines in Literata for the day's writing.
The days already written sit beneath it as stacked leaf edges.
Everything else (the week, the year, memories, thoughts, goals) is another leaf or a flat grey panel beside one.

The palette is neutral on purpose, and colour comes from the calendar: red marks today, written days and Sundays, blue marks Saturdays and focus.
Section accents (red Journal, blue Thoughts, amber Memories, green Goals) are small dots only.
Each view has at most one ink-filled primary action.
Density is calm: one leaf, one rail, totals rather than counters, and no streaks.

**Key characteristics:**
- A white leaf (radius 4px at the top, 12px at the bottom) with one soft shadow, a perforated top edge and stacked edges behind it.
- A Figtree 800 date numeral: 140px on a journal page, 128px on Home, 88px below 768px.
- Figtree for the interface, Literata only for what people write and read, on 36px ruled lines.
- Red for today, written days, Sundays and errors; blue for Saturdays and the focus ring.
- One ink primary per view; outlined, plain, segmented and chip controls for the rest.
- Targets of at least 44px, except the year review's day squares.

## Colors

The tokens are defined once for light in `:root`, once for dark under `[data-theme="dark"]` and again for `[data-theme="system"]` under `prefers-color-scheme: dark`.
The front matter lists every value; `night-*` is the dark value of the same token.

### Calendar colours
- **Calendar Red** (`red`): today's dot and ring, written-day dots, Sunday numerals and initials, the Journal dot, the sidebar's unwritten-today dot, the writing caret and invalid outlines.
- **Deep Calendar Red** (`red-text`): red text, and the fill of a danger button inside a dialog's actions.
- **Saturday Blue** (`blue`, and `focus` with the same value): Saturday numerals and initials, the 2px focus ring, the Thoughts dot, and the search-match highlight.
- **Amber** (`amber`, text `amber-text`): the Memories dot and memory marks.
- **Progress Green** (`green`, text `green-text`): the Goals dot and goal progress fills.

### Neutrals
- **Ground** (`ground`): the page behind everything, also the title-bar colour.
- **Panel Grey** (`ground-2`): the sidebar column, flat panels, segmented-control tracks and the selected search result.
- **Leaf White** (`leaf`): leaves, dialogs, fields, chip buttons, the current navigation row and the phone tab bar.
- **Leaf Edge** (`edge`): the stacked sheets beneath a leaf.
- **Hairline** (`hairline`): leaf and dialog borders, dividers inside a leaf, ruled writing lines and the dashed perforation rule.
- **Rule** (`rule`): chip and key outlines, the sidebar's edge and the top bar's border.
- **Line** (`line`): outlined button borders.
- **Control Grey** (`control`): field outlines, 3:1 against the leaf.
- **Ink** (`ink`), **Ink 2** (`ink-2`) and **On Ink** (`on-ink`): text, secondary text, and the text on an ink fill.
- **Muted** (`muted`): labels, captions, meta lines and placeholders.
- **Faint** (`faint`): decoration only, never text that must be read.
- `soft` is the 5% ink wash under a hovered plain button, `shadow-near` and `shadow-far` make every shadow, and `backdrop` dims the page under a dialog or the search window.

### Named rules
**The Calendar Colour Rule.**
Red means today, written, Sunday or error, and blue means Saturday or focus.
Neither decorates a heading, a card or a button fill.

**The Colour Is Never Alone Rule.**
Every colour signal has a shape or words beside it: today has a ring or "Today", written days have a dot, errors have text (ADR 0045).

**The Small Marks Rule.**
Section colour appears only as a 6 to 8px dot, and no surface carries a coloured stripe or wash.

## Typography

**Interface:** Figtree (fallback "Segoe UI", system-ui, sans-serif), self-hosted from `public/fonts` through `next/font` as `--ui`.
**Writing and reading:** Literata (fallback Georgia, serif), as `--reading`.

### Hierarchy
- **Numeral** (800, line-height 0.78, -0.06em, lining figures): the day numeral; the same voice at 36px in the week cells, 46px for memory years and 26 to 30px for earlier days.
- **Headline** (800, 28px/34px, -0.02em): every page head, 24px below 768px; the landing page has its own larger pair.
- **Title** (700, 22px/30px): the weekday beside the numeral and the day's question. On a phone the day's question is 15.5px/26px, so every daily question fits one line of a 390px leaf.
- **Title small** (700, 20px/28px): dialog titles and section headings.
- **Heading** (700, 15px/22px): rail and panel titles and row titles.
- **Body** (15px/1.5): the interface default on `body`.
- **Label** (600, 14px/20px): field labels, captions, meta lines, hints, chips and group titles, in sentence case with no tracking; 14px is the floor for app text, and only the numbers and initials inside the calendar, week and life grids go smaller (13px).

Sizes are written here in px at the Standard text size; the CSS writes every font size and line height in `rem` (1rem = 16px), so the per-device Text size (Large 115%, Largest 130% of the root) scales all of them, the ruled writing lines included.
- **Writing** (Literata 400, 18px/36px): the day and thought editors over a ruled background with a line every 36px (2.25rem, so the rules follow the text size).
- **Reading** (Literata 400, 15px/24px): excerpts on Home, the week review, memories, thought previews and goal notes.

### Named rules
**The Two Faces Rule.**
Literata is only for words the person wrote or will write, and for the legal and help text bodies.
Every heading, label, numeral and control is Figtree.

**The Weight Ladder Rule.**
Rank comes from weight before size: 800 numerals and page heads, 700 titles, 600 labels and controls, 400 to 500 body.
There is no uppercase or tracked text.

**The Dates and Times Rule.**
Day comes before month ("Wednesday 2 December", "2 Dec"), times are 24-hour ("07:52"), and the year shows only when it is not the current year; a time a person types may be 24-hour or 12-hour ("9:30 pm") and is shown back the way they typed it.
Every screen builds them with `lib/dates.ts`, never the browser's locale.

## Layout

### The signed-in shell
- **1024px and wider:** a 248px sidebar on a full-height `ground-2` column with a `rule` edge: the wordmark, a Search button with its key hint, the five sections, a "Reviews" group (This week, This year, Life in weeks), and Settings and the account button at the foot. It collapses to an 88px labelled icon rail, remembered per device.
- **768 to 1023px:** the sidebar is always the 88px labelled icon rail.
- **Below 768px:** a 56px top bar (wordmark, search icon, avatar) and a fixed bottom tab bar with the five sections, 22px icons over 14px labels (at a larger Text size the labels stop at 4% of the screen width, so all five stay whole); the tab bar hides while a text field has focus on a touch screen.
- The content column is at most 1180px wide with gutters of `clamp(1.25rem, 3vw, 3rem)`, 16px on phones.
- The account menu opens from the account button (the avatar on phones) as a named region with Appearance, the Reviews links on phones, Settings, Help, Install app and Sign out.

### Screens
Screens pair one leaf with one rail: on a journal page the leaf and the month margin, on Home the leaf with "Last 7 days" and "Earlier days" beside it and the goals and thoughts below.
The margin sits beside the leaf from 1280px, below it from 768px, and folds into disclosures on phones.
Public pages (landing, auth, legal, help, 404) share one header and footer at 1200px; the shell is at least the viewport's height, so on a short page the footer sits at the bottom of the screen.

Spacing runs on a 4px base: 4, 8, 12, 16, 24 and 32px, with 2 and 6px for tight inline gaps and 48 to 112px for landing sections.
The breakpoints are 767px (phone), 1023px (rail) and 1024px (sidebar), with content tiers at 1100, 1200 and 1280px and phone refinements at 639, 520 and 479px.

### Named rules
**The One Leaf Rule.**
A view has one leaf that carries the main act (today's page, the chosen memory, the thought being edited); the rest is a flat panel or a rail.

## Elevation and depth

Depth is paper on a desk: a leaf casts one soft two-layer shadow, panels are flat, and nothing inside a leaf has its own shadow.
- **Leaf:** `0 1px 2px var(--shadow-near), 0 18px 36px -22px var(--shadow-far)`.
- **Stack edges:** two `edge` sheets inset 8px and 16px that peek 7px and 14px below the leaf.
- **Overlay:** `0 1px 2px var(--shadow-near), 0 30px 60px -24px var(--shadow-far)` for dialogs and the search window, over the `backdrop` dim.
- **Toast:** `0 18px 36px -18px var(--shadow-far)`.
- **Raised control:** `0 0 0 1px var(--hairline), 0 1px 2px var(--shadow-near)` for the pressed segment of a segmented control.

**The One Shadow Rule.**
Only a leaf or an overlay casts a shadow; inside a leaf, separate things with a hairline.

## Shapes

Controls and the toast use 10px (`--radius-sm`), and dialogs, the search window, panels and the menu 12px (`--radius`).
The leaf is 4px at the top where it was torn and 12px at the bottom (`--radius-leaf`).
Pills are for chips, chip buttons and search filters; circles for avatars, dots and calendar rings.
The perforation is a row of 3px semicircles every 12px along the top of the leaf, cut in the colour behind it, with a dashed hairline 12px below.

## Components

### Buttons
All buttons are at least 44px tall with a 1px border, weight 600 and a 10px radius.
- **Primary** (`.primary`): ink fill and `on-ink` text; hover mixes 86% ink with the ground; one per view.
- **Secondary** (`.secondary`): transparent with a `line` border; hover fills `ground` and darkens the border.
- **Plain** (`.plain`): no border, ink text, the `soft` wash on hover; for "Another question", Previous day, History and rail links with a chevron.
- **Danger** (`.danger`): `red-text` on transparent, filled `red-text` only inside a dialog's actions.
- **Icons:** a button or `.button-link` whose direct child is an SVG is an inline flex row, centred, with a 6px gap, so a 16px icon sits on the text's centre line; a left-aligned row in a menu or list sets `justify-content: flex-start` itself so that rule cannot centre it.
- **Words:** every button says what it does in words beside its icon ("More", "Formatting"); the sidebar's collapse button is the one icon-only button.
- **Confirmations:** a confirm dialog's title is the question ("Delete this goal?"), and its description says what happens in short sentences.
- Every enabled button moves down 1px while pressed.

### Segmented controls
A `ground-2` track with a 2px inset; the pressed or selected segment is a leaf tile with the raised-control shadow, the others `muted` text.
It is the one pattern for switching a view in place: Write and Read on journal pages and thoughts (`.editor-mode-switch`, buttons with `aria-pressed`), the Goals page's four tabs, and the Week and Year links on the reviews (with `aria-current`).

### Chips
- **Chip** (`.chip`): 14px weight 600 on `ground-2`, a pill; tags take a leaf fill with a `rule` outline.
- **Chip button** (`.chip-button`): a 44px pill with a leaf fill and `rule` outline; pressed or current flips to an ink fill. Search filters use the same form at 36px.

### Leaves and panels
- **Leaf** (`.leaf`): leaf white, a hairline border, the leaf radius and the leaf shadow; padding 24 to 40px, 16 to 20px on phones.
- **Perforated leaf** (`.leaf-perforated`): adds 22px of top padding, the perforation and the dashed rule, for a leaf that stands for a page (today, a thought being written, auth, legal, 404, the landing hero and the offline page).
- **Leaf stack** (`.leaf-stack`): wraps a leaf and draws the two edges beneath it.
- **Panel** (`.panel`): `ground-2`, 12px radius, no border or shadow.

### Fields
- **Field** (`.field`): a 6px stack of a 14px label, the control, a 14px muted hint and a 14px `red-text` error.
- Controls have a leaf fill, a `control` outline, a 10px radius and a 44px minimum; hover darkens the outline to `ink-2`, and `aria-invalid` turns it red.
- **Writing surface:** the day and thought editors are borderless Literata textareas over ruled `hairline` lines with a red caret; focused, the bottom rule becomes a 2px focus-blue line instead of a ring, and a 2px `CanvasText` outline in forced colours.

### Search window
A 40rem leaf-white overlay 12vh from the top, never taller than the viewport, with only its result list scrolling.
Its input reads "Search entries, thoughts, goals", and each journal result shows a plain-text excerpt cut at word boundaries around the first match, which is highlighted.
On a touch screen it hides the Esc and Enter key hints and the keyboard footer and shows a Close button; below 768px it sits 8px from the screen's edges.

### Toast
The `#status` toast is an ink rectangle with `on-ink` text, bottom right on desktop and above the tab bar on phones; an error inverts to a leaf fill with `red-text`, and its action button is 44px.

### The day leaf
In order: a 14px muted line ("Week 49 · Day 336 of 365"), the numeral with the weekday and month and a red "Today" mark, the day's question with "Another question", on a journal page a row with Write and Read, Formatting and History, the ruled writing area, and a footer with the word count and save state (and on Home "Open full page").

### The offline page
`public/offline.html` is a static page outside Next with its own copy of the tokens: the leaf mark and wordmark, one perforated leaf on a stack with "Can't reach Nowment" and Try again, and, for a remembered account, today's entry in Literata on ruled lines, with Save to my journal under it once there is text and the browser has a connection.
Its fonts and icon come from the service worker's cache (ADR 0036).

## Interaction

### Focus
Every focusable element shows a 2px `focus` outline 2px outside it on `:focus-visible`; the writing surfaces use their blue bottom rule instead.
The skip link is the first focusable element and slides in on focus.
Focus moves on purpose whenever a control it sits on disappears or is disabled (ADR 0044).

### Accessible names
A control with visible words is named by them, with any extra words in visually hidden spans; key hints and the avatar initial are generated content, and `aria-label` is for icon-only controls (ADR 0075).

### Motion
Buttons and links fade colour, background, border and shadow over 180ms, and the search window rises in with `pop-in` (160ms).
`prefers-reduced-motion: reduce` removes every animation, transition and smooth scroll.

### Dark mode
Light, dark and system are chosen under Appearance and applied before the first paint as `html[data-theme]` (ADR 0039).
Dark is the same structure with a dark ground, charcoal leaves and the calendar colours lifted for contrast; the title-bar colour follows the ground.

### Print
Paper always takes the light tokens: the `@media print` block repeats the `:root` values, hides the shell, the toast and the skip link, and prints page numbers from the second page (ADR 0070).

## Do's and don'ts

### Do
- **Do** keep one ink-filled primary per view.
- **Do** put the main act on one leaf and secondary content on flat panels.
- **Do** use the perforation and the stack only on a leaf that stands for a page.
- **Do** keep Literata for the person's own words, on 36px ruled lines in the editors.
- **Do** switch views in place with the segmented control.
- **Do** keep targets at least 44px and honour reduced motion.
- **Do** read every colour, size and font in a module through the `globals.css` tokens.
- **Do** use everyday words a first-time user of any age knows: Goals, Paused, Resume, Download as text.

### Don't
- **Don't** give a panel, a row or anything inside a leaf its own shadow.
- **Don't** use coloured stripes, washed section backgrounds or coloured headings.
- **Don't** use underlined links as secondary actions; use a plain or outlined button.
- **Don't** set headings, labels or controls in Literata, or labels in uppercase.
- **Don't** show streaks, flames or "behind" counts; show totals and calm empty states; list only what exists (the week review lists the days with a page, and the strip above it invites the rest).
- **Don't** give a control with visible words an `aria-label` that says something else.
