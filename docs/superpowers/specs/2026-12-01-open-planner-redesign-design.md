# Open Planner redesign

**Date:** 2026-12-01. **Status:** approved direction (owner picked "Open Planner" from four sketches on 2026-12-01); builder calls below are mine and open to correction. Supersedes the visual design of `2026-11-12-moleskine-redesign-design.md`.

## Why

The owner's verdict on the Moleskine build (2026-11-12): the UI "still not friendly". Asked what makes it unfriendly, they named four things: too many boxes and numbers; hard to move around on the phone; looks cold or plain; confusing buttons and words. They want a new look and a new layout, Home to stay a full overview, and laptop and phone to matter equally.

Findings behind those four:

- Phone navigation is a drawer behind a "Menu" button; there is no tab bar, so every section is two taps away.
- Home is a wall of cards: a streak card, a four-tile KPI band, heatmap, words-per-day, goals, thoughts and life-in-weeks boxes, each with its own number.
- The journal page states the date twice, and Delete-style buttons are as loud as primary ones.
- The look is the common generated default (cream page, serif display, terracotta accent; Newsreader and Plus Jakarta Sans).

## Direction

Open Planner: a one-page-a-day planner with index tabs. The direction contract (thesis, world, first viewport) is in `.impeccable/surfaces/apps-web.md`; the sketch is `.impeccable/mocks/decision/model-pick.html`.

- **Desk and pages.** A pale blue-grey desk under a faint 24px grid; content sits on bright white pages (radius 16, soft two-layer shadow). Dark mode is a night desk with slate pages.
- **Index tabs.** Each section has a small coloured tab (10×20, radius 3): Journal coral, Thoughts sky, Memories mustard, Wishlist green, Home ink. Tabs mark nav rows and section headings; they never fill a region. Outside tabs, colour appears only as the coral caret, focus ring and today marker, and status colours.
- **Type.** Figtree for the interface, Literata for what the person writes and reads, with 32px ruled lines on writing pages.
- **Controls.** One ink-filled primary button per view; secondary actions are underlined text; destructive actions are quiet red text that still confirm.

## Goals

1. Home's first viewport is a two-page spread: today's page on the left, writable in place; the week, a year ago today, goals and latest thoughts on the right, said in words.
2. The phone gets a bottom tab bar (Home, Journal, Thoughts, Memories, Wishlist) and loses the drawer.
3. Fewer boxes: pages hold ruled rows and headings, not nested cards; numbers become sentences where a sentence is clearer.
4. Plain words on every control.
5. Every signed-in and public page adopts the new world; nothing is left in the Moleskine look.

## Non-goals

- No API, database, backup or route change. `/dashboard` stays the Home URL.
- No new settings (no accent picker; `accentColor` stays inert).
- No change to autosave, draft, conflict, version-history, search, reminder or account behaviour.
- The manifest screenshots and Google Play store images are not regenerated in this work (listed as a follow-up).

## Anti-goals

- A card grid with new colours. If a page reads as boxes on a background, it failed.
- Colour everywhere: tabs are marks, not fills.
- Moving data-loss risk into Home: the Home editor is the journal editor, not a second implementation.

## Constraints

- Internal names stay (`daybook_session`, `daybook:*` keys, `daybook-` cache prefix, `useDaybook`).
- WCAG AA: text and placeholder ≥4.5:1, large text and controls ≥3:1, 44px touch targets, visible focus, reduced motion respected.
- The `--page` colour is repeated in six places (`globals.css`, `layout.tsx`, `lib/theme.ts`, `manifest.ts`, `public/theme-bootstrap.js`, `public/offline.html`); all change together, and changing `offline.html` bumps the service worker `CACHE` and its precache hash.
- Fonts are self-hosted; the CSP allows only `font-src 'self' data:`.

## Approaches considered

1. **Rewrite the stylesheet and rebuild components in the new vocabulary (chosen).** One `globals.css`, components restructured where the layout changes (shell, Home, lists). Clean result, larger diff, done area by area.
2. **Override layer on top of the Moleskine CSS.** Smaller diff, but two competing stylesheets and Moleskine leftovers on every page; the last redesign rejected the same idea.
3. **Restyle only (no markup changes).** Cannot deliver the spread, the tab bar or fewer boxes.

## Design

### Shell (`components/app-shell.tsx`)

- **Laptop (>760px):** the sidebar sits on the desk with no border: wordmark (Literata), five nav rows (tab + label; the active row is a white page with a small shadow), and the account button at the foot opening the existing menu (Appearance, Account settings, Settings, Help, Install, Sign out). The separate "Today's entry" row goes; Journal's row carries the "not written yet" dot instead. The collapse-to-rail preference stays; collapsed rows show the section icon only.
- **Top bar:** the pill search field (Ctrl/Cmd K) on the right.
- **Phone (≤760px):** a top bar with the wordmark, a search button and the account button (the same menu, opened as a sheet); a fixed bottom tab bar with icon and label for the five sections, the active tab marked by its colour, safe-area padding, and the Journal dot. The bar hides while a text field has focus, so the keyboard keeps the space. The drawer, its backdrop and the "Menu" button are removed.

### Home (`features/dashboard/`)

- `HomeView` becomes the spread and takes the editor as a slot prop, so it stays a pure view the unit tests can render.
- **Left page, today:** weekday heading with the date and the save state; the question (dot + Literata); the live editor for today; a footer with word count, "Another question" (was "Different prompt") and "Open full page" (`/journal/<today>`).
- **Right page, your week:** the greeting; one sentence ("6 of the last 7 days written, 12 days in a row" style, from `lib/dashboard-stats.ts`); the 7-day strip linking each day; "A year ago today" (first memory, or the existing empty sentence); "Goals" as a checklist of up to four goals in progress with "9 of 12"-style progress text; "Latest thoughts" with type chips; quiet links to the week review, memories, wishlist and thoughts.
- **Below the spread:** one page, "Your year", with the year heatmap, a link to Year in review, and Life in weeks when a birth date is set. The KPI band and the words-per-day chart leave Home (words per day stays on `/week`).
- **Phone:** the day strip, then today's page full width, then the right page's sections, then "Your year".
- **Focus:** on fine-pointer devices the editor takes focus once today's text has loaded, without scrolling. Touch devices do not focus it, so the keyboard does not pop up.

### The shared day editor (`features/journal/`)

The editor part of `JournalPage` (load, draft restore, conflict, autosave, other-device note, onboarding, prompt, Write/Read, footer, version history dialog) moves into a `DayEditor` component used by both Home (today) and `/journal/<date>`. Its exported helpers keep their names and module. The journal page keeps the date bar, the date picker and "Thoughts from this day". The shell's "Unsaved writing on this device" note also skips today's draft on `/dashboard`, as it already does on `/journal`.

### Other pages

Each page is one white page on the desk, headed by its section tab and a plain heading:

- **Journal:** the date shown once, previous/next day and the picker in one row, and the editor on ruled lines.
- **Thoughts, Memories, Wishlist:** lists are ruled rows on the page, not cards; filters are text tabs; Delete is quiet red text.
- **Week and Year review:** one page each; numbers in sentences where possible.
- **Settings and Account:** one page with headed sections separated by hairlines instead of stacked cards.
- **Public pages** (landing, the five auth pages, legal, help, delete-account, 404): the desk and a single page. The landing preview shows the spread.
- **Dialogs and search:** white pages with the same shadow.

### Tokens (`app/globals.css`)

The elevation names stay (`--page` is the desk, `--surface` the page) so the six-place colour contract and the contrast tests keep their shape. New: `--grid`, `--rule` and four `--tab-*` colours. `--accent` becomes the ink fill of the one primary action. `--accent-mark` becomes a darkened coral for marks. `--heat-0..4` becomes a coral ramp. Exact values are fixed in the shell pass and recorded in `styles.test.ts` (WCAG pairs checked by the same test).

### Motion

One moment: on Home, the right page settles in from the gutter (opacity and an 8px shift, about 240ms ease-out) from an already-visible state. With reduced motion there is none.

## Builder calls (mine, correct any)

1. Home keeps the name "Home" (the sketch said "Today"); with a separate Journal tab, "Today" would be ambiguous.
2. The heatmap and Life in weeks stay on Home below the spread rather than moving to Year in review, because the owner asked for the full overview.
3. The KPI band and words-per-day chart leave Home; their facts appear as sentences.
4. Literata is subset to Latin and Latin Extended with weights 400–700 (139 KB woff2) and Figtree to weights 400–800 (26 KB). Italics are synthesised, as with Newsreader today.
5. Section colours return as tabs, reversing the Moleskine retirement (that was a taste call, not an accessibility one). `styles.test.ts`'s ban on section colour is replaced by a check that the four tab tokens exist in every theme block.
6. `DESIGN.md` at the repository root belongs to the company dashboard, so the web app's design system is documented at `apps/web/DESIGN.md`.

## Verification

- Each pass: `bash scripts/ci.sh` green (Docker is available), screenshots at 1440×900 and 390×844 in light and dark on a throwaway Compose project (`daybook-design`, synthetic data only), and keyboard and focus checks for that area.
- End-to-end specs that pin the old Home and the drawer (`e2e/daybook.spec.ts`) are updated with each pass; `bash scripts/e2e-ci.sh` runs at the end.
- Finish: the Impeccable detector, the finish reviewer and the documenter.

## Follow-ups (not in this work)

- Recapture `public/screenshots/` and the Google Play store images from the new landing page.
