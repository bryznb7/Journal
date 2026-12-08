# Print or save as PDF: implementation plan

Spec: [`docs/superpowers/specs/2026-12-07-print-export-design.md`](../specs/2026-12-07-print-export-design.md).
ADR: 0070.
Web only: no Go, SQL or migration change.
Each task ends with its tests passing (`npm --prefix apps/web test`, or the named test file with `tsx --import ./test/css-modules.mjs --test`).

## Task 1: date formatters

- `apps/web/lib/dates.ts`: add `fullDate` ("2 September 2026"), `fullDay` ("Wednesday 2 September 2026") and `dateSpan(from, to)` ("2026" for a whole year, "2016 to 2025" for whole years, "3 to 9 June 2026", "3 March to 9 June 2026", "3 March 2024 to 9 June 2026", one date for a single day).
- `apps/web/test/dates.test.ts`: cases for each form, including 29 February.

## Task 2: the print model

- `apps/web/lib/print.ts`:
  - `PrintRange`, `yearRange(year)`, `printHref(range)`.
  - `parsePrintRange(from, to)`: `{ range }` or `{ problem: "missing" | "invalid" | "order" }`, taking the first of a repeated value.
  - `printChoiceRange(choice, { year, from, to }, today)`: the pane's choice to `{ range }` or `{ errors }` keyed by `year`, `from` and `to`, where `from` and `to` are `partsDate` results.
  - `countWords(text)` with ADR 0019's set (`/[\s\u0085]+/`), and `printBook(doc, range)`: the written days in range, sorted, with words and the total.
  - `PRINT_FIRST` (40) and `PRINT_BATCH` (80).
- `apps/web/lib/backup.ts`: `loadMarkdownDocument(api, signal?)`.
- `apps/web/test/print.test.ts`: the URL contract (round trip, missing, unreal, reversed, leap days, repeated values), the choices (each error, leap day, year after this year), the filter (inclusive ends, blank and U+0085/U+FEFF-only entries, other years, unsorted input, empty result) and word counts.

## Task 3: Markdown links on paper

- `apps/web/lib/markdown.ts`: export `linkAddress(node)`, the address to print after a link, or `null` when the text is the address.
- `apps/web/components/markdown.tsx`: an optional `linkAddresses` prop that renders `<span class="link-address"> (address)</span>` after such links.
- `apps/web/test/markdown.test.ts`: `linkAddress` cases and the rendered output with and without the prop.

## Task 4: print styles shared by every page

- `apps/web/app/globals.css`: one `@media print` block (light tokens on every theme, hide `.skip-link` and `#status`, reset `#main-content`) and `@page` margins with a bottom-centre page number, none on the first page.
- `apps/web/components/app-shell.module.css` and `app-shell.tsx`: hide the sidebar, top bar, tab bar, menu, banner and the unsaved-writing note (`styles.drafts`) in print, and drop the shell grid.
- `apps/web/test/styles.test.ts`: paper takes the light tokens; the `@page` rule and the chrome hiding exist.

## Task 5: the print view

- `apps/web/app/(authenticated)/print/page.tsx`: awaits `searchParams`, passes `from` and `to`, and `generateMetadata` sets "Dearo journal – <range>".
- `apps/web/features/print/print-page.tsx` with `print-page.module.css`: `PrintPage` (load, states, toolbar, progressive rendering, `beforeprint`, Print) and the pure `PrintDocument` (title page and days) for render tests.
- `apps/web/test/print.test.ts`: `renderToStaticMarkup` of `PrintDocument` (h1, range, totals, h2 per day, Markdown text, link addresses, `<script>` as text, the new-page class) and of the empty and invalid states.

## Task 6: the Settings pane

- `apps/web/features/settings/settings-model.ts`: the `print` key.
- `apps/web/features/settings/settings-frame.tsx`: the row "Print or save as PDF" and its glyph.
- `apps/web/features/settings/print-pane.tsx` with `print-pane.module.css`: the form; `settings-page.tsx` renders it for `open === "print"`.
- `apps/web/test/settings.test.ts`: `categoryFromHash("settings", "#print")`, the pane's one primary and its labels.

## Task 7: the year review link

- `apps/web/features/review/year-page.tsx` and its module: "Print this year" at the foot of the summary leaf when the year has written days.
- `apps/web/test/review.test.ts` (or `print.test.ts`): the link's presence and href in `YearView`'s markup, and its absence for a year with no pages.

## Task 8: e2e

- `apps/web/e2e/daybook.spec.ts`: "print view opens from Settings with the title page and the days": open `/settings#print`, choose dates 1 to 30 September 2026, open the print view, check the URL, h1, range, totals, the 2 September h2 and its text; stub `window.print` and check the button calls it; emulate print media and check the toolbar is hidden; check an empty range and the year review's link href.
- It must type-check; it cannot run here (no Docker).

## Task 9: docs

- `docs/codebase/web.md`: routes list, Settings rows and hashes, the year review link, a "Print and PDF" section, and the print tokens under Appearance.
- `docs/codebase/api.md`: the print view also reads `?markdown=1`.
- `docs/codebase/testing.md`: the paper output is checked by hand.
- `docs/adr/0070-print-in-the-browser.md` and its index row.
- `apps/web/features/help/help-text.tsx`: one sentence in the export answer.

## Task 10: gate and commit

- `npm test`, `npm --prefix apps/web run build`, the Go gate with static checks, and the sqlc diff.
- Commit in logical steps with the verification evidence.
