---
name: Daybook company dashboard
description: The owner's read-only board pack for the Daybook AI company (scripts/company-dashboard.mjs)
colors:
  minute-book-green: "#1E3A34"
  minute-book-text: "#C9D9D1"
  green-ground: "#F1F4F2"
  sheet-white: "#FFFFFF"
  ink: "#17201D"
  graphite: "#44504B"
  muted-moss: "#58635E"
  hairline: "#DAE2DE"
  rule-grey: "#7C8983"
  track: "#E3E9E6"
  brick-red: "#B4372A"
  brick-wash: "#FBECE9"
  brass-text: "#7F5910"
  brass-mark: "#B7841F"
  brass-wash: "#F7EFDC"
  pine: "#2B6E48"
  slate: "#2F6F9F"
typography:
  display:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.55
  body:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.55
    fontFeature: "tnum"
  label:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 600
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "12.5px"
    fontWeight: 400
  tab-phone:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
  tab-narrow:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
rounded:
  bar: "2px"
  track: "3px"
  focus: "4px"
  chip: "5px"
  control: "6px"
  inset: "8px"
  badge: "9px"
  sheet: "10px"
spacing:
  "8": "8px"
  "12": "12px"
  "16": "16px"
  "20": "20px"
  "24": "24px"
  "28": "28px"
  "32": "32px"
components:
  meeting-bar:
    backgroundColor: "{colors.minute-book-green}"
    textColor: "{colors.minute-book-text}"
    height: "60px"
    padding: "0 32px"
  data-table:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.graphite}"
    typography: "{typography.body}"
    padding: "10px 12px"
  sheet:
    backgroundColor: "{colors.sheet-white}"
    rounded: "{rounded.sheet}"
  motion:
    backgroundColor: "{colors.sheet-white}"
    padding: "20px 24px"
  chip-held:
    backgroundColor: "{colors.brick-wash}"
    textColor: "{colors.brick-red}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "2px 8px"
  chip-open:
    backgroundColor: "{colors.brass-wash}"
    textColor: "{colors.brass-text}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "2px 8px"
  command-row:
    backgroundColor: "{colors.sheet-white}"
    rounded: "{rounded.inset}"
    padding: "6px 6px 6px 12px"
  copy-button-primary:
    backgroundColor: "{colors.minute-book-green}"
    textColor: "{colors.sheet-white}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  copy-button:
    backgroundColor: "{colors.green-ground}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  evidence-disclosure:
    backgroundColor: "{colors.green-ground}"
    textColor: "{colors.graphite}"
    typography: "{typography.label}"
    rounded: "{rounded.inset}"
    padding: "8px 12px"
  report-card:
    backgroundColor: "{colors.sheet-white}"
    rounded: "{rounded.sheet}"
    padding: "16px 18px"
    width: "400px"
---

# Design System: Daybook company dashboard

Scope: the owner's company briefing served by `npm run dashboard` (`scripts/company-dashboard.mjs`). The Daybook journal app in `apps/web` has its own styling and is not described here.

## Overview

**Creative North Star: "The Board Pack"**

The owner is the board, and each visit is a short board meeting. A minute-book green meeting bar sits over a pale green-tinted ground. White sheets on 1px rules carry the agenda of numbered motions, the standing reports, the minutes and the follow-ups. The page reads like a well-kept board pack: calm and neutral, with a few small, purposeful colours that each carry one meaning.

The pack has nine pages. The overview (`/`) is the short meeting: the agenda, standing reports, the latest minutes and the follow-ups, each heading a link to its section page. The section pages (`/agenda`, `/release`, `/spend`, `/trust`, `/departments`, `/minutes`, `/follow-ups`, `/tasks`) are the full papers: every row the notebook and git hold, never a "latest N" slice.

Density is moderate and rank comes from weight, not from many sizes. The page is flat: depth is a white sheet against a tinted ground, never a shadow. The one motion is the release line drawing itself once on load.

**Key Characteristics:**
- Green meeting bar with one tab per page; the current page's tab is marked and the agenda tab carries the waiting count.
- White sheets (10px corners, 1px hairline) on a green-tinted ground; no shadows.
- Public Sans in three sizes (28 / 15 / 12.5px), ranked by weight; JetBrains Mono only for commands.
- Every state is shape plus colour: ringed red circle, filled brass circle, struck pine bar.
- Tabular numerals everywhere.

## Colors

A green-tinted neutral base with four small signal hues, each tied to one meaning.

### Primary
- **Minute-book Green** (minute-book-green): the meeting bar and the primary Copy button. The page's one large block of colour. Hover deepens to #28493F.

### Secondary
- **Brick Red** (brick-red, on brick-wash): a held motion that already reached main, a high-severity follow-up.
- **Brass** (brass-text for text, brass-mark for the filled dot, on brass-wash): an open motion waiting for the owner. Brass-mark is the mark only; text uses the darker brass-text for contrast. The active tab underline is a lighter brass (#E0B54A) on the green bar.
- **Pine** (pine): resolved and shipped: release-line stations and track, struck minutes, done and merged status marks, closed-clean department share, an improved trend.
- **Slate** (slate): spend meters, the follow-up share in department bars, and the focus ring.

### Neutral
- **Green Ground** (green-ground): page background, secondary button, evidence disclosure, neutral severity chip.
- **Sheet White** (sheet-white): every content sheet.
- **Ink** (ink): headings and primary values.
- **Graphite** (graphite): body copy, ledger labels, lede.
- **Muted Moss** (muted-moss): metadata, motion numbers, captions.
- **Hairline** (hairline): sheet borders and row dividers.
- **Rule Grey** (rule-grey): the dashed untracked leg of the release line.
- **Track** (track): empty meter and stack tracks.
- **Minute-book Text** (minute-book-text): inactive tab text on the green bar.

### Named Rules
**The One Meaning Rule.** Each signal hue means one thing: red held/urgent, brass open, pine resolved, slate spend. A hue never decorates.

**The Small Amounts Rule.** Outside the meeting bar, signal colour appears only as dots, chips, thin bars and meter fills. No section is ever washed in one hue.

## Typography

**Display Font:** Public Sans (with system-ui, sans-serif), self-hosted variable woff2
**Body Font:** Public Sans
**Label/Mono Font:** JetBrains Mono (with ui-monospace, monospace), commands only

**Character:** A plain, civic sans set at three sizes, so hierarchy reads through weight (400 / 600 / 700) and colour rather than scale.

### Hierarchy
- **Display** (700, 28px, 1.15, -0.02em): the computed headline only ("Two motions for the board.").
- **Title** (700, 15px): motion titles, section and report headings, the bar's name.
- **Body** (400, 15px, 1.55): problems, lede (max 72ch), report rows. Values in rows set at 700.
- **Label** (600, 12.5px): chips, Copy buttons, evidence summary, metadata, captions, the tab count badge.
- **Mono** (400, 12.5px): the `/daybook-company` commands.

### Named Rules
**The Three Sizes Rule.** 28, 15 and 12.5px are the whole scale. A new element ranks by weight or colour, never by a new size. The one exception is the tab labels on phones (tab-phone, 14px at 520px and below; tab-narrow, 13px at 360px and below), so more tabs show before the bar scrolls.

**The Tabular Rule.** `font-variant-numeric: tabular-nums` is set on body, so every count, percentage and token figure aligns.

## Layout

Main pads 28px 32px 64px. The overview (max 1320px) is a two-column grid: a fluid agenda column and a fixed 400px reports column, gap 24px by 28px. Areas: agenda and minutes on the left, reports spanning the right, follow-ups full width below. A section page (max 1120px) is one column, gap 20px: the computed headline, the lede, then its sheets. The bar is sticky at 60px; anchor targets clear it with `scroll-padding-top: 76px`.

Spacing steps observed: 8, 12, 16, 20, 24, 28, 32px. Sheets pad 20px 24px (motions) or 16px 18px (reports); rows pad 8 to 12px with a hairline top border, none on the first.

The bar always scrolls horizontally with its scrollbar hidden, and on load it scrolls its own strip (never the page) so the current tab is in view. No page ever scrolls sideways: a table wider than the screen scrolls inside its own keyboard-focusable region.

Responsive:
- **1360px and below:** the bar's meta line (date and read time) hides.
- **1060px and below:** the overview is one column, ordered agenda, reports, minutes, follow-ups; bar gap 16px and padding 0 16px.
- **720px and below:** main pads 20px 16px 48px; motions pad 16px with a 32px number column; command rows wrap; follow-up text spans the full row with the severity chip beside the title; table and record gutters drop to 16px; agenda facts stack.
- **520px and below:** the bar name hides and tabs tighten to 8px padding.
- **360px and below:** tabs tighten to 6px padding.

## Elevation & Depth

Flat. There are no shadows anywhere. Depth is tonal: white sheets with a 1px hairline sit on the green-tinted ground, and insets (evidence, secondary buttons) step back down to the ground tone. The sticky bar is separated by its colour alone.

### Named Rules
**The Paper Rule.** A surface is a sheet on a 1px rule. If something needs to stand out, give it a signal mark, not a shadow.

## Shapes

Gentle, graded corners: 10px sheets, 8px insets and command rows, 6px buttons, 5px chips, 9px pill badge, 4px focus ring, 3px meter tracks, 2px thin ledger bars. Status marks are 12px circles (filled or ringed with a 3px border); release-line stations are 20px rings with a 3px border, dashed when untracked; resolved minutes carry a 14 by 2px struck bar. The evidence chevron is drawn from two 2px borders and rotates 90 degrees when opened.

## Components

### Meeting bar and tabs
Minute-book green, 60px, sticky, gap 32px. The name in white 700 links to the overview, then one tab per page at full bar height (Overview, Agenda, Release, Spend, Trust, Departments, Minutes, Follow-ups, Tasks; padding 0 12px, weight 500). Each tab is a real link; the current page's tab carries `aria-current="page"` and a 3px brass bottom border. Hover turns text white; focus inside the bar uses a brass ring inset 3px, since slate does not show on the green. The Agenda tab carries a 12.5px pill count (9px corner).

### Section page
The full paper for one section: a computed 28px headline (a sentence from the data, such as "34.9m of 74m used across 6 cycles."), a graphite lede saying what the page holds, then white sheets. A sheet with a heading uses the overview's section header (title left, muted 12.5px caption right). Empty data shows one plain sentence in an empty-state paragraph, never a blank sheet.

### Data table
For tabular sections (release, spend, rates, trust, department tasks): a scroll region inside the sheet (`role="region"`, labelled, `tabindex="0"`), 12.5px 600 muted headers over a hairline, 15px graphite cells on hairline row rules, the first column in ink 600, numbers right-aligned and unbroken. Gutters match the sheet (24px, 16px on phones). Wide tables keep a minimum width (760px, or 520px for department tasks) and scroll inside their region rather than squeeze; free-text columns keep at least 200px.

### Records
For long prose rows (every board task): one row per record on a sheet, the title with its status mark on one line, a 12.5px muted line of department, branch and date, the step text in graphite (max 80ch), then the decision-log entries in a ground-tone inset (8px corner, 12.5px). Task titles elsewhere link to their record by `#task-<name>`.

### Motion (signature)
One numbered agenda item on the agenda sheet: a 40px column holding the status mark and number, then the title with its status chip, the problem in plain words, the evidence, the ask in ink 600 (red when urgent), and two command rows. Motions are separated by hairlines inside one sheet. On the overview the evidence is a collapsed disclosure; on the agenda page it is an open ground-tone facts list (where, branch, department, updated, the full step reached, and each CEO decision-log entry), stacked on phones.

### Status marks and chips
- **Held, merged before review:** ringed brick-red circle, red chip on brick wash.
- **Open:** filled brass circle, brass chip on brass wash.
- **Resolved:** struck pine bar in the minutes, and beside done tasks and merged branches.
- **Running or not merged:** dashed rule-grey ring.
Inline status marks in tables and records are 12px (the struck bar 14 by 2px) followed by the word; a task waiting on the owner uses the agenda's label ("Merged before your review", "Needs a new approach"), so mark and word agree. Chips are 12.5px 600 on a 5px corner with 2px 8px padding. Severity chips reuse the chip shape: red for high, graphite on ground otherwise.

### Command rows and Copy buttons
A hairline-bordered row (8px corner, max 560px) with the command in mono and a Copy button. The first row is primary (green button, white text); the second is secondary (ground button, ink text). Copy announces "Copied" through a polite live region and reverts after 2 seconds.

### Evidence disclosure
A ground-tone `details` block (8px corner) with a 12.5px 600 summary and a drawn chevron; evidence appears only when opened.

### Release line (signature)
Four stations in a grid: Fixed, Merged, GitHub, Deployed. Tracked stations are pine rings joined by a 3px pine track that draws once on load (scaleX from 0 over 1s after 0.2s, `cubic-bezier(.16,1,.3,1)`). The untracked leg is a dashed rule-grey line to a dashed station with "?".

### Report cards and ledger
400px sheets with a title row (title left, muted 12.5px caption right); on the overview each title is an underlined link to its section page (rule-grey underline, 3px offset, darkening on hover). Rows are a label in graphite and a bold right-aligned value, with an optional trend caption (pine when better). Spend uses a 6px slate meter; the per-cycle ledger uses 4px slate bars. Department rows use a 6px stacked bar: pine clean, slate follow-up, red waiting, with a text summary beneath.

## Do's and Don'ts

### Do:
- **Do** pair every state with a shape and a word as well as a colour: ringed red, filled brass, struck pine, plus chip text.
- **Do** keep the scale at 28 / 15 / 12.5px and rank by weight 400 / 600 / 700.
- **Do** put content on white sheets (10px, 1px hairline) over the green ground.
- **Do** keep motion to the single release-line draw, and honour `prefers-reduced-motion: reduce` by removing animation.
- **Do** use the slate 2px focus ring with a 2px offset on every focusable element.
- **Do** keep JetBrains Mono for commands only.

### Don't:
- **Don't** add shadows; depth is tonal.
- **Don't** use a signal hue for decoration or to wash a section.
- **Don't** introduce a fourth type size for a new element.
- **Don't** add a sidebar of navigation or a row of identical KPI cards; the agenda owns the first viewport.
