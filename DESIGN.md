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
rounded:
  track: "3px"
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

Density is moderate and rank comes from weight, not from many sizes. The page is flat: depth is a white sheet against a tinted ground, never a shadow. The one motion is the release line drawing itself once on load.

**Key Characteristics:**
- Green meeting bar with standard tabs; the agenda tab carries the waiting count.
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
- **Pine** (pine): resolved and shipped: release-line stations and track, struck minutes, closed-clean department share, an improved trend.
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
**The Three Sizes Rule.** 28, 15 and 12.5px are the whole scale. A new element ranks by weight or colour, never by a new size. The one exception is the tab labels on phones (14px at 520px and below, 13px at 360px and below), so the four tabs fit the bar.

**The Tabular Rule.** `font-variant-numeric: tabular-nums` is set on body, so every count, percentage and token figure aligns.

## Layout

A centred main (max 1320px, padding 28px 32px 64px) on a two-column grid: a fluid agenda column and a fixed 400px reports column, gap 24px by 28px. Areas: agenda and minutes on the left, reports spanning the right, follow-ups full width below. The bar is sticky at 60px; anchor targets clear it with `scroll-padding-top: 76px`.

Spacing steps observed: 8, 12, 16, 20, 24, 28, 32px. Sheets pad 20px 24px (motions) or 16px 18px (reports); rows pad 8 to 12px with a hairline top border, none on the first.

Responsive:
- **1060px and below:** one column; order agenda, reports, minutes, follow-ups.
- **720px and below:** bar gap 16px and padding 0 16px, scrolls horizontally with its scrollbar hidden; the meta line hides; main pads 20px 16px 48px; motions pad 16px with a 32px number column; command rows wrap; follow-up text spans the full row.
- **520px and below:** the bar name hides and tabs tighten to 8px padding.
- **360px and below:** tabs tighten to 6px padding.

## Elevation & Depth

Flat. There are no shadows anywhere. Depth is tonal: white sheets with a 1px hairline sit on the green-tinted ground, and insets (evidence, secondary buttons) step back down to the ground tone. The sticky bar is separated by its colour alone.

### Named Rules
**The Paper Rule.** A surface is a sheet on a 1px rule. If something needs to stand out, give it a signal mark, not a shadow.

## Shapes

Gentle, graded corners: 10px sheets, 8px insets and command rows, 6px buttons, 5px chips, 9px pill badge, 3px meter tracks. Status marks are 12px circles (filled or ringed with a 3px border); release-line stations are 20px rings with a 3px border, dashed when untracked; resolved minutes carry a 14 by 2px struck bar. The evidence chevron is drawn from two 2px borders and rotates 90 degrees when opened.

## Components

### Meeting bar and tabs
Minute-book green, 60px, sticky. The name in white 700, then standard tabs at full bar height (padding 0 14px, weight 500) with a 3px bottom border that turns brass on the current tab. Hover turns text white. The Agenda tab carries a 12.5px pill count (9px corner). The current tab follows scroll position.

### Motion (signature)
One numbered agenda item on the agenda sheet: a 40px column holding the status mark and number, then the title with its status chip, the problem in plain words, a collapsed evidence disclosure, the ask in ink 600 (red when urgent), and two command rows. Motions are separated by hairlines inside one sheet.

### Status marks and chips
- **Held, merged before review:** ringed brick-red circle, red chip on brick wash.
- **Open:** filled brass circle, brass chip on brass wash.
- **Resolved:** struck pine bar in the minutes.
Chips are 12.5px 600 on a 5px corner with 2px 8px padding. Severity chips reuse the chip shape: red for high, graphite on ground otherwise.

### Command rows and Copy buttons
A hairline-bordered row (8px corner, max 560px) with the command in mono and a Copy button. The first row is primary (green button, white text); the second is secondary (ground button, ink text). Copy announces "Copied" through a polite live region and reverts after 2 seconds.

### Evidence disclosure
A ground-tone `details` block (8px corner) with a 12.5px 600 summary and a drawn chevron; evidence appears only when opened.

### Release line (signature)
Four stations in a grid: Fixed, Merged, GitHub, Deployed. Tracked stations are pine rings joined by a 3px pine track that draws once on load (scaleX from 0 over 1s after 0.2s, `cubic-bezier(.16,1,.3,1)`). The untracked leg is a dashed rule-grey line to a dashed station with "?".

### Report cards and ledger
400px sheets with a title row (title left, muted 12.5px caption right). Rows are a label in graphite and a bold right-aligned value, with an optional trend caption (pine when better). Spend uses a 6px slate meter; the per-cycle ledger uses 4px slate bars. Department rows use a 6px stacked bar: pine clean, slate follow-up, red waiting, with a text summary beneath.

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
