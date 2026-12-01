---
name: Dearo
description: A self-hosted journal drawn as an open planner on a pale gridded desk.
colors:
  desk: "#e9eef2"
  desk-grid: "#dce4eb"
  page: "#ffffff"
  frame: "#dfe6ec"
  surface-subtle: "#f2f5f8"
  select: "#e2eaf1"
  hairline: "#e1e8ee"
  rule: "#e9eff4"
  control-border: "#7b8893"
  ink: "#1e2a32"
  ink-muted: "#56636d"
  on-ink: "#ffffff"
  coral-mark: "#c8492b"
  tab-journal: "#ee6a4d"
  tab-thoughts: "#3ba3d9"
  tab-memories: "#e9b949"
  tab-wishlist: "#34a37f"
  ok: "#1f7552"
  warn: "#8a5a00"
  bad: "#b3363f"
  heat-0: "#e3e9ee"
  heat-1: "#fbd3c7"
  heat-2: "#f6a48d"
  heat-3: "#ee7a5c"
  heat-4: "#d9573a"
  night-desk: "#12181d"
  night-grid: "#19222a"
  night-page: "#1b242b"
  night-ink: "#e7edf1"
  night-ink-muted: "#9dabb5"
  night-coral-mark: "#f28a6e"
typography:
  display:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "clamp(3rem, 6vw, 5.5rem)"
    fontWeight: 500
    lineHeight: 1.02
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "38px"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.3
  writing:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "19px"
    fontWeight: 400
    lineHeight: "32px"
  body:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Figtree, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.3
rounded:
  tab: "3px"
  sm: "10px"
  md: "14px"
  lg: "16px"
  pill: "999px"
spacing:
  grid: "24px"
  ruled-line: "32px"
  page-x: "44px"
  page-y: "36px"
  sheet-x: "28px"
  sidebar: "232px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.sm}"
    padding: "0.6rem 1rem"
    height: "44px"
  button-default:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0.6rem 1rem"
    height: "44px"
  button-ghost:
    textColor: "{colors.ink}"
    padding: "0.55rem 0.45rem"
    height: "44px"
  button-danger:
    textColor: "{colors.bad}"
    rounded: "{rounded.sm}"
    padding: "0.6rem 1rem"
    height: "44px"
  button-danger-dialog:
    backgroundColor: "{colors.bad}"
    textColor: "{colors.page}"
    rounded: "{rounded.sm}"
  index-tab:
    rounded: "{rounded.tab}"
    width: "10px"
    height: "20px"
  page-sheet:
    backgroundColor: "{colors.page}"
    rounded: "{rounded.lg}"
    padding: "36px 44px 28px"
  input:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0.68rem 0.8rem"
    height: "44px"
  search-pill:
    backgroundColor: "{colors.page}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.pill}"
    height: "42px"
  chip:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.pill}"
    padding: "2px 10px"
---

# Design System: Dearo

## Overview

**Creative North Star: "The Open Planner"**

Dearo is a one-page-a-day planner left open on a pale blue-grey desk. The desk carries a faint 24px grid; on it lie bright white pages with soft corners and a quiet two-layer shadow. Where two pages meet (Home's spread) a gutter shade runs down the fold. Each section of the planner is marked by a small coloured index tab, the way a paper planner's edge is tabbed, and the tab is the only place section colour lives.

Writing is the point, so the writing surface is the most physical thing on screen: Literata on 32px ruled lines, a coral caret, no box around the text. Everything around it is Figtree in ink and muted ink, set calmly, with underlined text for secondary actions and a single ink-filled button where a view needs a primary. Numbers are said in sentences on facing pages rather than tiled as KPI cards.

Dark mode is the same planner at night: a near-black desk with the same grid, slate pages, slightly lifted tab colours.

**Key Characteristics:**
- Gridded desk, white pages, soft two-layer shadows; no card walls.
- Four index-tab colours, one per section, always beside the section's name.
- Literata for what you write and read; Figtree for the interface.
- Ruled 32px writing lines with a coral caret.
- Ink-filled primary, underlined-text secondary, quiet red danger.
- Text tabs with an ink underline for filters and modes.

## Colors

A neutral blue-grey base with ink for weight; colour is rationed to four index tabs and one coral mark.

### Primary
- **Planner Ink** (#1e2a32): body text, headings, and the primary button fill (`--accent` is ink, not a hue). In dark mode ink flips to Night Ink (#e7edf1) and the primary button becomes a light fill with desk-coloured text.
- **Coral Mark** (#c8492b; night #f28a6e): the caret, the focus ring, today's ring in the day strip, the brand logo stroke, the unread dot, and link underlines in long-form reading text. Darker than the Journal tab so it reads as a mark on white.

### Secondary (index tabs)
- **Journal Coral** (#ee6a4d): Journal tab, the dot before today's question, written-day dots, today's tint in the day strip (12% mix), text selection (32% mix).
- **Thoughts Sky** (#3ba3d9): Thoughts tab.
- **Memories Mustard** (#e9b949): Memories tab.
- **Wishlist Green** (#34a37f): Wishlist tab, goal progress bars and the goal checkbox.

### Neutral
- **Desk** (#e9eef2) with **Desk Grid** (#dce4eb) lines every 24px: the page background behind everything.
- **Page** (#ffffff): sheets, the spread, inputs, menus, dialogs.
- **Surface Subtle** (#f2f5f8) and **Select** (#e2eaf1): chips, hover fills, the selected palette result.
- **Frame** (#dfe6ec): the auth notice and the public theme switch track.
- **Hairline** (#e1e8ee): row dividers inside pages, the phone bars' edges.
- **Rule** (#e9eff4): the ruled writing lines only.
- **Control Border** (#7b8893): input and default-button outlines, unwritten day dots, the goal box. Strong enough for 3:1 on white.
- **Muted Ink** (#56636d): dates, metadata, secondary labels, inactive tabs.
- **Status** ok (#1f7552), warn (#8a5a00), bad (#b3363f): status text and outlines, always with words; bad is also the danger button text and errors.
- **Heat ramp** (#e3e9ee, #fbd3c7, #f6a48d, #ee7a5c, #d9573a): the year heatmap only, a Journal-coral ramp from empty to most written; heat-0 doubles as the empty progress-bar track.

### Named Rules
**The Tab Is the Colour Rule.** A section colour appears only on its index tab and on that section's own data marks (written days for Journal, progress for Wishlist). Headings, buttons and backgrounds stay neutral.

**The Ink Primary Rule.** The primary fill is ink, never a hue. Coral marks attention (caret, focus, today); it never fills a button.

## Typography

**Reading Font:** Literata (self-hosted variable, with Georgia, serif)
**Interface Font:** Figtree (self-hosted variable, with Segoe UI, system-ui, sans-serif)

**Character:** A bookish text serif for the user's own words and the planner's titles, paired with a friendly geometric sans for every control and label.

### Hierarchy
- **Display** (Literata 500, clamp(3rem, 6vw, 5.5rem), 1.02, -0.02em): the public hero headline only.
- **Headline** (Literata 600, 38px, 1.1): the weekday on today's page and the journal heading (clamp(30px, 3vw, 38px)); page h1s run Literata 500 32px; 30px / 26px on phones.
- **Greeting** (Figtree 700, 28px, 1.2, -0.015em): Home's greeting on the facing page; 24px on phones.
- **Title** (Figtree 700, 17px, 1.3): section headings inside pages, each led by its index tab (8x16 at this size).
- **Row titles** (Literata 600, 19px, 1.35): thought and goal titles in ruled lists.
- **Writing** (Literata 400, 19px on 32px lines): journal and thought text; the question above it is Literata 22px/1.4; review ledes Literata 21-22px.
- **Body** (Figtree 400, 16px, 1.5): interface copy; week sentence 16px/1.55 in muted ink, held to 52ch.
- **Label** (Figtree 600, 13px, sentence case): metadata, form labels, the date beside a weekday (500 18px).

### Named Rules
**The Two Voices Rule.** Literata is for what is written or read as prose (entries, questions, titles of things the user made, the weekday). Figtree is for everything the interface says. Never set a button or label in Literata.

**The Sentence Case Rule.** Labels are 13px sentence case in muted ink. No uppercase tracked eyebrows above headings.

## Layout

On laptops a 232px sidebar sits directly on the desk (collapsible to 72px, icons only), with a pill search at top right of the content column. Content is centred at up to 1180px with clamp(1.25rem, 3vw, 3rem) side padding; the journal and thought editor narrow to a 760px column; memories, reviews and settings sit at 820-860px.

Home is a two-page spread: today's page (1.08fr) beside the facing week page (1fr), pages padded 36px 44px 28px, with the year as a single line below. The spread stacks to one page under 1000px.

At 760px and below the sidebar is replaced by a blurred top bar (wordmark, search, account) and a fixed five-tab bottom bar; page padding drops to about 20px; the bottom bar hides while a text field has focus on touch devices so the keyboard gets the room. Lists inside pages are ruled rows (16px vertical, hairline between) rather than grids of cards. Every interactive target is at least 44px tall.

## Elevation & Depth

Depth comes from paper lying on a desk: pages are lifted by a soft two-layer shadow, everything inside a page is flat and divided by hairlines. Menus, the search palette and dialogs float higher.

### Shadow Vocabulary
- **Sheet** (`box-shadow: 0 1px 2px var(--shadow), 0 14px 34px -20px var(--shadow-lg)`): every page and sheet on the desk.
- **Spread** (`box-shadow: 0 1px 2px var(--shadow), 0 24px 52px -26px var(--shadow-lg)`): Home's two-page spread, slightly deeper.
- **Gutter** (`linear-gradient(90deg, transparent, var(--shadow) 50%, transparent)`, 40px wide): the fold between the spread's pages.
- **Selected nav row** (`0 1px 2px var(--shadow), 0 6px 16px -10px var(--shadow-lg)`): the current sidebar row, a small page lifted off the desk.
- **Menu** (`0 2px 4px var(--shadow), 0 24px 56px -18px var(--shadow-lg)`) and **Palette** (`0 40px 100px var(--shadow-lg)`): floating layers above a backdrop.

Shadow colours are ink at 7% / 18% in light and black at 30% / 55% in dark.

### Named Rules
**The Paper Rule.** Only pages cast shadows. Anything inside a page (rows, quotes, goals) is flat and separated by a hairline, never nested in another shadowed card.

## Shapes

Soft paper corners: pages 16px, controls 10px, pills fully round, index tabs 3px. Pages that join (Settings, Account) square their shared edges and keep 16px only on the outer corners, so the stack reads as one sheet. The ruled lines and hairlines are the planner's only drawn lines; there are no side-stripe borders.

## Components

### Buttons
Restrained and inky.
- **Shape:** gently rounded (10px), at least 44px tall, Figtree 600.
- **Default:** page fill, control-border outline, ink text; hover fills surface-subtle.
- **Primary:** ink fill with white text (night: light fill, desk text); hover mixes 14% toward the desk. One per view.
- **Ghost:** no box; underlined text (underline at 35% of the text colour, 0.25em offset) that darkens to full on hover. The default for secondary actions such as "Another question" and "Open full page".
- **Danger:** quiet red text on transparent, 8% red wash on hover; filled red only as the confirm inside a dialog's actions.
- **Press:** every enabled button moves down 1px on press; colours ease over 180ms.

### Index Tabs
The signature mark. A 10x20 rounded (3px) block in the section's colour, placed before the section's name: sidebar rows, page h1s, section headings on Home and reviews (8x16), the landing headings (10x26). The current tab on the phone bar is shown as a 28x3 strip in its colour above the label.

### Pages, Sheets and the Spread
White pages on the desk with the Sheet shadow and 16px corners. Home's spread joins two pages with a gutter shade; the facing page settles in once from the gutter on load. Settings and Account sections stack into a single page with hairlines between.

### Ruled Writing
The textarea has no border; its background draws a 1px rule every 32px (`--rule`), the text runs Literata 19px on those lines, and the caret is coral. Today's question sits above, after a 10px Journal-coral dot. A sticky footer under the lines holds word count, save state and ghost actions over a hairline.

### Text Tabs
Filters, wishlist status tabs and the Write / Read switch are plain words with a 2px ink underline on the chosen one, muted ink otherwise, over a hairline. On phones they scroll sideways instead of wrapping. Only the search palette's filters remain small pills (selected = ink fill).

### Inputs / Fields
- **Style:** page fill, 1px control-border, 10px corners, 44px tall; Search uses a borderless 42px pill with a hairline ring.
- **Focus:** 2px coral outline at 2px offset (global focus ring). The thought title is an underline field whose rule turns coral on focus.
- **Error:** red text in words; the field itself is not tinted.

### Navigation
- **Sidebar:** wordmark (Literata 600, coral logo) above five rows: index tab, label, Figtree 500; hover washes the desk with page white at 55%; the current row becomes a lifted white page, weight 700. Account sits at the foot.
- **Phone:** sticky blurred top bar; a fixed five-tab bottom bar on white with a hairline top, icons plus 0.74rem labels, the current tab in ink with its colour strip above.

### Day Strip
Seven day marks with weekday, number and a 12px dot: filled Journal coral when written, outlined in control-border when not; today gets a coral ring and a 12% coral tint. Shape carries the meaning; colour repeats it.

### Chips and Status
Chips are small muted pills on surface-subtle. Status reads as words: outlined pills in the tone colour with an icon, or in the wishlist plain muted words in a fixed column.

### Motion
Short and calm: 180ms ease on colour, border, underline and shadow; 120ms press; menus and palette rise 4-6px in 160ms; the spread's facing page settles 10px over 460ms (cubic-bezier(.16, 1, .3, 1)), starting from 55% opacity and filling backwards only, so it is never invisible and keeps no transform once it settles. All animation and transitions are removed under prefers-reduced-motion.

## Do's and Don'ts

### Do:
- **Do** put every surface on the desk as a white page with the Sheet shadow and 16px corners.
- **Do** lead each section heading with its index tab, and keep section colour on the tab.
- **Do** set user writing in Literata 19px on 32px ruled lines with the coral caret.
- **Do** use one ink-filled primary per view and underlined ghost text for the rest.
- **Do** say numbers in sentences and ruled rows on a page.
- **Do** keep every target at least 44px and pair colour with a word, shape or icon.

### Don't:
- **Don't** build a wall of KPI tiles, streak cards or boxed heatmaps on Home.
- **Don't** fill a button with coral or a tab colour.
- **Don't** nest shadowed cards inside a page; divide with hairlines.
- **Don't** use uppercase tracked eyebrows or labels above headings.
- **Don't** use filled pills for filters or modes in the app; use text tabs.
- **Don't** add side-stripe borders or a fake browser frame around previews.
