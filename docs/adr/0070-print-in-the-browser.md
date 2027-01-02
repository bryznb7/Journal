# 0070. Print and PDF are laid out by the browser from the journal-only read

Status: Accepted.
Recorded: 2026-12-07, spec `docs/superpowers/specs/2026-12-07-print-export-design.md`.
Related: [0022](0022-backup-round-trip.md), [0032](0032-markdown-react-only.md), [0038](0038-react-render-rules.md), [0061](0061-feature-css-modules.md).

## Context

People want a stretch of their journal on paper or as a PDF, for a chosen date range.
A server-side renderer or a PDF library would see journal text in a second place, add a dependency to audit, and give the API a slow, memory-hungry route.
Every browser already prints, and Chrome, Edge, Firefox and Safari all offer "Save as PDF" in their print dialog.
`GET /api/backup?markdown=1` already returns the journal alone, compact, uncached and bounded by the 56 MiB account cap, for the Markdown export.
Ten years of daily entries is about 3,650 days; rendering all of them as React elements in one commit blocks the page for seconds, but paper needs every day in the DOM when the print dialog takes its snapshot.
The app's dark theme makes light text, which prints almost invisibly on white paper, because browsers leave backgrounds out by default.

## Decision

The print view `/print?from=YYYY-MM-DD&to=YYYY-MM-DD` is an ordinary signed-in page that reads the days of its range with `GET /api/backup?markdown=1&from=&to=` through `loadMarkdownDocument`, keeps the written days of the inclusive range in the browser (`printBook`), and renders them with `Markdown` as React elements; the PDF is the browser's own Print → "Save as PDF", and no route or dependency is added.
`from` and `to` narrow the days-only form and nothing else: both are needed, a date that is not real or a `from` after `to` answers 400 `invalid_date`, and without them the answer is the whole journal, which the Markdown export uses.
`printBook` keeps its own filter, because an API from before the range ignores `from` and `to` and answers the whole journal.
An answer belongs to the range it was asked for, so a change of range drops it and reads again.
The range is validated in `parsePrintRange` (both dates real, `from` not after `to`), and anything else shows a message and fetches nothing.
A written day and its words follow ADR 0019's blank set and Go's word count, so the title page and the year review agree.
The view renders the first `PRINT_FIRST` (40) days at once and `PRINT_BATCH` (80) more per task inside `startTransition`, and screen sections use `content-visibility: auto`; the Print button and the `beforeprint` event first render every remaining day with `flushSync`, so paper always holds the whole range.
Each day is a `memo` component, so a batch renders its own days and leaves the earlier ones alone; without it the work grows with the square of the days.
On paper (`@media print` in `globals.css`) every theme takes the light tokens, and the shell's sidebar, top bar, tab bar, menu, update banner, unsaved-writing note, skip link and toast are hidden, on every signed-in page, not only the print view.
`@page` in `globals.css` sets 18 mm, 16 mm and 20 mm margins, which suit A4 and US Letter, leaves the paper size to the print dialog, and numbers pages at the bottom centre through a margin box, except the first.
Links print with their address after the text (`linkAddresses` on `Markdown`, `linkAddress` in `lib/markdown.ts`) when the text is not the address.

## Consequences

Before 2027-01-02 every range downloaded the whole journal, so one week of a ten-year journal took about 97 s on slow 4G.
Now the wait follows the days printed, and printing everything costs what it did.

A ten-year range downloads the whole journal once (about 9 MiB of JSON for 3,653 days of 300 words) and renders it in 46 batches.
Measured in two runs on 2026-12-07 and 2026-12-08 in headless Chrome 158 against the production build: the first day showed 0.45 to 0.8 s after navigation, the other days arrived over 1.7 to 2.6 s at about 55 frames a second with one long frame of 50 to 150 ms (parsing and filtering the document), and the Print button's `flushSync` of the 3,300 to 3,500 days not yet shown took about 0.3 s.
In Node, `printBook` took 78 ms for the same document, the first 40 days 16 ms of React rendering and each later batch of 80 about 17 ms.
A test harness that scans the page's text while the batches arrive (Playwright's `getByText` polling) slows each batch about tenfold; the e2e tests use a one-day fixture.
Browsers without `@page` margin boxes (Firefox, Safari) print no page numbers; nothing else depends on them.
Printing any other signed-in page also drops the chrome and uses the light tokens and these margins, which is intended.
The print tokens repeat the light tokens; `styles.test.ts` fails when the two blocks differ, so a token change updates both.
Removing the `flushSync` before `window.print()` or the `beforeprint` listener would let paper miss the days not yet rendered.

## Code

- `apps/web/app/(authenticated)/print/page.tsx`: `PrintRoute`, `generateMetadata`
- `apps/web/features/print/print-page.tsx`: `PrintPage`, `PrintDocument`, `PrintProblemView`
- `apps/web/lib/print.ts`: `parsePrintRange`, `printHref`, `printBook`, `countWords`, `printChoiceRange`, `PRINT_FIRST`, `PRINT_BATCH`
- `apps/web/lib/backup.ts`: `loadMarkdownDocument`
- `apps/api/internal/daily/daily.go`: `ParseRange`
- `apps/api/internal/postgres/backup.go`: `Store.ExportJournal`
- `apps/web/components/markdown.tsx`: `Markdown` (`linkAddresses`)
- `apps/web/app/globals.css`: `@page` and the `@media print` block
- `apps/web/components/app-shell.module.css`: the `@media print` block
- `apps/web/test/print.test.ts`, `apps/web/test/print-view.test.ts`, `apps/web/test/styles.test.ts`
