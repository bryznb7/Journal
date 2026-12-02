---
name: Dearo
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
    fontSize: "13px"
    fontWeight: 600
    lineHeight: "18px"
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

# Design System: Dearo

## Overview

**Creative North Star: "The Day Leaf"**

Every day is one leaf of a tear-off desk day calendar, the Japanese himekuri. Today's leaf is a white sheet on a cool neutral ground, with a perforated top edge where it was torn from the block, a heavy Figtree date numeral in the corner, and ruled lines in Literata waiting for the day's writing. The days already written sit beneath it as stacked leaf edges. Everything else in the app (the week, the year, memories, thoughts, goals) is either another leaf or a flat grey panel beside one.

The palette is neutral on purpose. Colour comes from the calendar itself: red marks today, written days and Sundays; blue marks Saturdays and the focus ring. Section accents (red Journal, blue Thoughts, amber Memories, green Wishlist) appear only as small dots. Each view has one ink-filled primary action; everything else is outlined or plain. Density is calm: one leaf, one rail, generous whitespace, totals rather than counters, and no streak mechanics anywhere in the visual language.

Light and dark are both shipped and follow the Appearance setting (`data-theme` light, dark or system). Night is a dark ground with charcoal leaves, the same structure and the same calendar colours lifted for contrast.

**Key Characteristics:**
- A white leaf (radius 4px top, 12px bottom) with one soft shadow, a perforated top edge and stacked edges behind it.
- A Figtree 800 date numeral (140px, 128px on Home, 88px on phones) as the signature mark.
- Figtree for the interface, Literata only for what people write and read, on 36px ruled lines.
- Calendar colour with real jobs: red today and written days and Sunday, blue Saturday and focus.
- One ink-filled primary per view; outlined, plain and chip buttons for everything else.
- 44px minimum targets everywhere, including tabs, tags and the toast's action.

## Colors

A cool neutral ground with white leaves, near-black ink, and calendar red and blue as the only colours that carry meaning across the app.

### Primary
- **Calendar Red** (`red`): today's mark (the dot beside "Today", the ring on today's date), written-day dots in calendars, Sunday numerals and initials, the Journal section dot, the sidebar's unwritten-today dot, the textarea caret, and error borders. Text in red uses **Deep Calendar Red** (`red-text`) so it passes AA; it also fills the confirming danger button inside dialogs.

### Secondary
- **Saturday Blue** (`blue`, also `focus`): Saturday numerals and initials, the 2px focus ring, the Thoughts section dot, text selection and search-match highlights (as a 22 to 24% mix).

### Tertiary
- **Amber** (`amber`, text `amber-text`): the Memories section dot and the memory-related marks only.
- **Progress Green** (`green`, text `green-text`): the Wishlist section dot, goal progress fills on the Wishlist and week review, and the saved confirmation in the day editor.

### Neutral
- **Ground** (`ground`): the page background behind everything.
- **Panel Grey** (`ground-2`): the sidebar column, flat secondary panels, segmented-control tracks, the selected command-palette row, and the inactive chip fill.
- **Leaf White** (`leaf`): leaves, dialogs, inputs, chip buttons, the current nav row, the phone tab bar.
- **Leaf Edge** (`edge`): the stacked leaves drawn behind a leaf.
- **Hairline** (`hairline`): leaf and dialog borders, dividers inside a leaf, the ruled writing lines, the dashed perforation rule.
- **Rule** (`rule`): chip and kbd outlines, the sidebar's right edge, phone top-bar border.
- **Line** (`line`): outlined button borders.
- **Control Grey** (`control`): input and select outlines (3:1 against the leaf) and hovered outlines.
- **Ink** (`ink`) and **Ink 2** (`ink-2`): primary text and filled primary buttons; Ink 2 for secondary text, nav labels and chip text.
- **Muted** (`muted`): labels, captions, meta lines, placeholders, inactive tabs.
- **Faint** (`faint`): decoration only, never text that has to be read.

Night counterparts (`night-*`) replace each token one for one under `[data-theme="dark"]` and under `[data-theme="system"]` with a dark preference.

### Named Rules
**The Calendar Colour Rule.** Red means today, written, Sunday or error; blue means Saturday or focus. Neither is used to decorate a heading, a card or a button fill.

**The Dates and Times Rule.** Day comes before month ("Wednesday 2 December", "2 Dec", "26 Nov to 2 Dec"), times are 24-hour ("07:52"), and the year appears only when it is not the current year. Every screen builds them with the formatters in `lib/dates.ts`, never the browser's locale.

**The Small Marks Rule.** Section colour appears only as a 6 to 8px dot (page heads, sidebar, rail titles, thought types). No section is ever washed in its hue, and no surface carries a coloured side stripe.

## Typography

**Interface and Display Font:** Figtree (with "Segoe UI", system-ui, sans-serif), loaded through `next/font` as `--ui`.
**Writing Font:** Literata (with Georgia, serif), loaded as `--reading`.

**Character:** Figtree carries the whole interface and the heavy calendar numerals at weight 800, which gives the leaf its desk-calendar print. Literata is reserved for the person's own words, so their writing reads like a book page set against a clean interface.

### Hierarchy
- **Numeral** (800, 140px, line-height 0.78, -0.06em, lining figures): the day numeral on today's leaf; 128px on Home, 88px below 768px. Smaller calendar numerals in the same voice: 36px week cells, 46px memory years, 26 to 30px earlier-day and year numbers.
- **Headline** (800, 28px/34px, -0.02em): every page head (24px below 768px). The landing page has its own larger marketing pair, 52/56 and 34/40, scaled down at 1023px and 767px.
- **Title** (700, 22px/30px, -0.015em): the weekday beside the numeral and today's question (18 to 19px/26px on phones).
- **Title small** (700, 20px/28px): dialog titles and section headings inside settings and wishlist.
- **Heading** (700, 15px/22px): rail and panel section titles, row titles; 17px/24px where a row title needs more presence.
- **Body** (400 to 600, 15px/1.5): the interface default set on `body`.
- **Label** (600, 13px/18px): field labels, captions, meta lines, group titles, chips, the "Today's question" line. Sentence case, no tracking. Phone tab labels use 13px/16px at weight 500.
- **Writing** (Literata 400, 18px/36px): the day editor and thought editor, on a ruled background whose lines sit every 36px. Quick capture uses 18px/28px.
- **Reading** (Literata 400, 15px/24px or 15px/22px): excerpts of what was written on Home, the week review, memories lists, thought previews and wishlist notes; the memories reading leaf goes to 21px.

### Named Rules
**The Two Faces Rule.** Literata is only for words the person wrote or will write (and the legal text body). Every heading, label, numeral and control is Figtree.

**The Weight Ladder Rule.** Rank comes from weight before size: 800 for numerals and page heads, 700 for titles, 600 for labels and controls, 400 to 500 for body. Labels stay 13px sentence case; there is no uppercase tracked text.

## Layout

The signed-in shell is a three-tier grid. At 1024px and wider a 248px labelled sidebar (collapsible to an 88px icon rail) sits on a full-height `ground-2` column with a 1px `rule` edge; the content area is capped at 1180px plus gutters of `clamp(1.25rem, 3vw, 3rem)`. From 768 to 1023px the sidebar is always the 88px labelled icon rail. Below 768px a sticky 56px top bar (wordmark, search, account) replaces it, a fixed five-tab bottom bar (60px tabs, 22px icons) sits on a leaf-white strip, and content gutters drop to 16px.

Screens pair one leaf with one rail: on Journal the leaf and a month calendar panel, on Home the leaf with a "Last 7 days" and "Earlier days" rail beside it and the goals and thoughts leaves below. The rail stacks under the leaf on phones.

Spacing runs on a 4px base. The common steps are 4, 8, 12, 16, 24 and 32px, with 2px and 6px for tight inline gaps, 10 and 14px inside navigation, and 40 to 72px for landing-page section rhythm.

**Breakpoints:** 767px (phone), 768 to 1023px (rail), 1024px (sidebar), with content tiers at 1100px, 1200px and 1280px and phone refinements at 639, 520 and 479px.

### Named Rules
**The One Leaf Rule.** A view has one leaf that carries the main act (today's page, the chosen memory, the thought being edited). Secondary content is a flat panel or a rail, never a second competing leaf of equal weight.

## Elevation & Depth

Depth is paper on a desk. Leaves cast one soft two-layer shadow; panels are flat `ground-2` with no border and no shadow; nothing inside a leaf has its own shadow. Overlays (dialogs, the command palette, menus, the toast) take a longer lift so they read as held above the desk.

### Shadow Vocabulary
- **Leaf** (`box-shadow: 0 1px 2px var(--shadow-near), 0 18px 36px -22px var(--shadow-far)`): every leaf.
- **Stack edge** (`0 18px 30px -24px` far, and `0 1px 2px` near): the two edges drawn behind a leaf by the leaf stack.
- **Overlay** (`0 1px 2px var(--shadow-near), 0 30px 60px -24px var(--shadow-far)`): dialogs and the command palette; the account menu uses `0 24px 48px -20px`.
- **Toast** (`0 18px 36px -18px var(--shadow-far)`).
- **Raised control** (`0 0 0 1px var(--hairline), 0 1px 2px var(--shadow-near)`): the selected segment of a segmented switch, and the current sidebar row (1px `rule` ring, no drop).

### Named Rules
**The One Shadow Rule.** Only a leaf or an overlay casts a shadow. A panel, a row, a chip or anything placed inside a leaf stays flat; separate it with a hairline instead.

## Shapes

Corners are soft but small. Controls and the toast use 10px (`control`); dialogs, the palette, panels and the menu use 12px (`panel`); kbd keys, palette marks and file buttons use 8px. The leaf has its own silhouette: 4px at the top where it was torn and 12px at the bottom (`leaf`). Pills (999px) are reserved for chips, chip buttons and filter buttons; circles for avatars, dots and calendar day rings. Progress tracks and small bars use 2px.

The perforated edge is the signature form: a row of 3px semicircles cut every 12px along the top of the leaf (drawn in the colour behind it), with a dashed hairline 12px below. Two stacked edges peek 7px and 14px beneath the leaf, inset 8px and 16px.

## Components

### Buttons
Quiet, solid and always 44px tall.
- **Shape:** gently rounded (10px), 1px border, weight 600, padding 0.6rem 1rem.
- **Primary:** ink fill, `on-ink` text; hover mixes 86% ink with the ground. One per view.
- **Secondary:** transparent with a `line` border; hover fills `ground` and darkens the border to `control`. Chevron or arrow icons at 16px sit inside.
- **Plain:** no border, ink text, hover fills a 5% ink wash (`soft`); used for "Another question", "Previous day", rail links with chevrons.
- **Danger:** red text on transparent, hover an 8% red wash; inside a dialog's actions it becomes a solid `red-text` fill.
- **Press:** every enabled button shifts 1px down on `:active`; disabled is 55% opacity.

### Chips
- **Chip** (static): 13px weight 600, `muted` text on `ground-2`, pill, 2px 10px padding. Tags use a leaf fill with a `rule` outline and `ink-2` text.
- **Chip button:** 44px pill, leaf fill, `rule` outline, `ink-2` text at 15px weight 500; hover darkens the outline to `control`; pressed or current flips to an ink fill with `on-ink` text. Palette filters use the same form at 36px and 13px.

### Leaves and Panels
- **Leaf:** leaf white, 1px hairline, radius 4/4/12/12, one soft shadow. Internal padding 24 to 40px on desktop, 16 to 20px on phones.
- **Perforated leaf:** adds 22px of top padding, the semicircle perforation and the dashed rule; used for today's page, Home's page, the thought being written, auth, legal, 404 and the landing hero and closing leaves.
- **Leaf stack:** wraps a leaf and draws two `edge` sheets beneath it, adding 14px of bottom margin.
- **Panel:** `ground-2`, 12px radius, no border, no shadow; the calendar and context column on Journal, settings summaries, recovery codes.

### Inputs / Fields
- **Style:** leaf fill, 1px `control` outline, 10px radius, 44px minimum, padding 0.68rem 0.8rem; textareas start at 88px and resize vertically. Selects carry an inline chevron at 16px.
- **Field:** a 6px-gap stack of a 13px/18px weight-600 label, the control, a 13px muted hint and a 13px weight-600 `red-text` error.
- **Hover / Focus:** hover darkens the outline to `ink-2`; focus is the global 2px blue ring with 2px offset, except on the writing surfaces below. Invalid fields take a red outline.
- **Writing surface:** the day and thought editors are borderless Literata textareas over a 36px ruled background in `hairline`, with a red caret. Focused, they show no ring: the bottom ruled line turns into a 2px focus-blue rule (quick capture: its underline turns blue), with a 2px `CanvasText` outline in forced-colours mode.

### Navigation
- **Sidebar:** wordmark with the leaf mark, a search button with a Ctrl K key, five section rows (18px icons, 44px rows, `ink-2` weight 500), a "Reviews" group, Settings and the account at the foot. The current row is a leaf-white tile with a 1px `rule` ring and weight 600; hover is a 60% leaf wash. An 8px red dot on Journal says today is still empty.
- **Tabs:** 44px, weight 600, muted until selected, when they go ink with a 2px ink underline.
- **Phone tab bar:** five equal tabs, 22px icons over 13px labels; the current tab goes ink at weight 700 with a short ink bar above.
- **Segmented switch:** a `ground-2` track with a 2px inset; the pressed segment is a leaf tile with the raised-control shadow.

### Toast
Ink pill-rectangle (10px), `on-ink` text at 15px weight 600, bottom right on desktop and full width above the tab bar on phones. Errors invert to a leaf fill with `red-text` and a red border.

### Day Leaf (signature)
Today's leaf, in order: a 13px muted line ("Week 49 · Day 336 of 365"), the 140px numeral with the 22px weekday and a red "Today" mark beside it, a hairline, "Today's question" as a label over the 22px question with a plain "Another question", Write and Read tabs with a Formatting disclosure, the ruled Literata writing area, and a footer with the save state and, on Home, an outlined "Open full page".

## Do's and Don'ts

### Do:
- **Do** keep one ink-filled primary button per view; make every other action secondary, plain or a chip button.
- **Do** put the day's main act on one leaf (white, hairline, radius 4/4/12/12, one soft shadow) over the `ground` desk, and secondary content on flat `ground-2` panels.
- **Do** use the perforated top and the leaf stack only on a leaf that stands for a page.
- **Do** set the day numeral in Figtree 800 with lining figures and tight tracking (-0.06em).
- **Do** keep Literata for the person's own writing and reading, on 36px ruled lines in the editors.
- **Do** use red for today, written days, Sundays and errors, and blue for Saturdays and the 2px focus ring with 2px offset.
- **Do** show section identity with a 6 to 8px dot only.
- **Do** keep every target at least 44px and honour `prefers-reduced-motion` (all animation and transition removed).

### Don't:
- **Don't** give a panel, row or anything inside a leaf its own shadow.
- **Don't** use coloured side stripes, washed section backgrounds, or a hue on a heading for decoration.
- **Don't** use underlined text links as secondary actions; use a plain or outlined button with a chevron.
- **Don't** set headings, labels or controls in Literata.
- **Don't** set labels in uppercase or with letter-spacing, and don't put a small label above a heading as an eyebrow.
- **Don't** show streaks, flames or "behind" counts; show totals ("233 words in all") and calm empty states ("Add a few lines").
- **Don't** read a colour, size or font in a module except through the `globals.css` tokens.
