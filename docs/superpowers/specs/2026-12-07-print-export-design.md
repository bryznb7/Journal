# Print or save as PDF

Status: decided by the orchestrator under the owner's delegation; the owner may override any item under "Decisions".
ADR: [0070](../../adr/0070-print-in-the-browser.md).

## Problem

Dearo can export a JSON backup and Markdown (`features/settings/settings-page.tsx`, `BackupPane` and `MarkdownPane`), but it cannot put a stretch of the journal on paper or into a PDF.
Day One, Journey, Apple Journal and Daylio all print or export PDF, and reviewers ask for it "by date range" (`docs/superpowers/reports/2026-12-07-competitive-landscape.md`, opportunity 2).
People want a year, or the weeks of a trip, as something they can hand over, archive or read away from a screen.

## Users

A signed-in writer who wants a chosen range of their own journal on paper or as a PDF file, on a desktop browser or a phone.
Nobody else: there is no sharing, no public link and no server-side copy.

## Scope

- A Settings pane, "Print or save as PDF" (`#print`), with a range picker and an "Open print view" primary action.
- A signed-in print view, `/print?from=YYYY-MM-DD&to=YYYY-MM-DD`, that lays the range out for paper: a title page, then each written day under its date with its text read as Markdown.
- A "Print this year" link on the year review (`features/review/year-page.tsx`).
- Print styles for every signed-in page: the shell's sidebar, top bar, tab bar, skip link and toast never reach paper, and paper always takes the light tokens.

## Non-goals

- No server-side renderer, PDF library or new npm dependency: the PDF is the browser's own Print → "Save as PDF".
- No thoughts, wishlist or version history in the print view; it is the journal, as the Markdown export is.
- No API change and no migration.
- No themes, covers, fonts or paper sizes to choose from; no remembered print preferences.
- No printed book ordering.

## Behaviour

### Settings pane

`SettingsFrame` (`features/settings/settings-frame.tsx`) gains a "Print or save as PDF" row after "Export as Markdown" in "Writing space", with the key `print` in `settings-model.ts`, so `/settings#print` opens it.
The pane (`features/settings/print-pane.tsx`) holds one form:

- A radio group, "Which days", with four choices: This year (the current year shown as a hint), Last year (its year as a hint), Another year and Choose dates.
  This year is chosen when the pane opens.
- Another year shows a Year field: four digits, not after the current year.
- Choose dates shows a From and a To group, each with Day, Month and Year fields like the birth date (`LifePane`), read by the same `partsDate` (a real date, not after today), and To must not be before From.
- "Open print view" (the pane's one `.primary`) checks the choice; on an error it shows the message under the group it belongs to (`role="alert"`, `aria-invalid` on its fields) and moves focus to the first field in error; otherwise it navigates to the print view with the range in the URL.

Nothing is loaded and nothing is saved by the pane.

### The URL contract

`/print?from=YYYY-MM-DD&to=YYYY-MM-DD` (`printHref`, `parsePrintRange` in `lib/print.ts`):

- Both are required, inclusive, and must be real calendar dates (`isValidDate`), with `from` not after `to`.
- `to` may be after today, because the year choices end on 31 December.
- A repeated parameter uses its first value.
- A missing, unreal or reversed range shows a message in place of the document, with a "Choose the days" link to `/settings#print`; nothing is fetched.
- The route sets the document title to "Dearo journal – <range in words>", which Chrome and Edge offer as the PDF file name.

### The print view

`app/(authenticated)/print/page.tsx` renders `PrintPage` (`features/print/print-page.tsx`) inside `AppShell`, so the session check, the API client and `today` work as on every signed-in page.

On screen:

- A toolbar region, "Print options", above the document: a Back button (the browser's history back, or `/settings#print` when the tab has no history), the range in words, a "Start each day on a new page" checkbox (off by default, not remembered), and the primary "Print or save as PDF" button, which calls `window.print()`.
- From 768px the toolbar stays at the top while the document scrolls.
- The document is one leaf (`.leaf`) as wide as a page column, following the app theme on screen.

On screen and on paper:

- A title page: the h1 "Dearo journal" (`PageHeading`, focused on arrival like every page h1), the range in words (`dateSpan`), and "N days · M words".
- Then each written day in date order, as a section headed by an h2 with its full date, "Wednesday 2 September 2026" (`fullDay` in `lib/dates.ts`, always with the year, since paper outlives "this year"), and its text through `Markdown` (`components/markdown.tsx`, React elements only, ADR 0032), whose own headings start at h3.
- A link whose text is not its address is followed by the address in brackets ("(https://example.com)", a `mailto:` link by the bare address), so the paper keeps where it pointed; a bare address prints once.
- With "Start each day on a new page", every day after the first starts a new sheet.

On paper only (`@media print`):

- The toolbar, the shell's sidebar, top bar, tab bar, account menu, update banner, unsaved-writing note, skip link and the `#status` toast are hidden.
- Every theme takes the light tokens, so text is near-black on white even in dark mode, and the leaf loses its border, shadow, radius and padding.
- The title page sits about a third of the way down the first sheet and ends with a page break.
- `@page` sets margins of 18 mm at the top, 16 mm at the sides and 20 mm at the bottom, which suit A4 and US Letter alike, and leaves the paper size to the print dialog.
- Page numbers are printed at the bottom centre through `@page` margin boxes, except on the title page; a browser without margin boxes prints none, and nothing else changes.
- A day heading is kept with the start of its text (`break-after: avoid`).
- Literata (`--reading`) sets the text at 11pt with 1.5 line height; headings use Figtree (`--ui`).

States:

- While the journal loads: "Gathering your pages…" (`role="status"`).
- On failure: the server's message (for example the 429 while another export holds the account's heavy-read slot) with Retry, which moves focus to the h1.
- An empty range: "Nothing written between 3 March and 9 June 2026." with a "Choose other days" link, and no Print button.

### Large ranges

Ten years is about 3,650 entries and, at the 40 MiB cap, up to 40 MiB of text.
The view renders the first 40 days at once and then 80 more per task inside `startTransition`, so the page stays responsive while the rest arrives; a status line in the toolbar reads "Preparing N days…" until every day is in, then "Ready to print."
On screen each day section has `content-visibility: auto`, so the browser skips layout and paint for sections out of view.
The Print button and the browser's own Print (the `beforeprint` event, for Ctrl+P or the menu) first render every remaining day synchronously (`flushSync`), so paper always holds the whole range; `@media print` sets `content-visibility: visible`.

## API

None changes.
The view reads `GET /api/backup?markdown=1` through `loadMarkdownDocument` (`lib/backup.ts`, which gains an optional abort signal), the journal-only form the Markdown export uses (`ExportJournal`, schema v4, compact JSON, `Cache-Control: no-store`, one heavy-read slot per account; `docs/codebase/api.md`, "Backup, export and restore"), and filters by range in the browser.
A ranged read is not clearly needed: the account cap bounds the response at 40 MiB of text, the Markdown export already reads the same document, and the heavy-read slot already bounds the cost per account.
If one is needed later, `from` and `to` on the markdown form are an expand-compatible addition: older web builds never send them and keep the whole journal.

## Data

No table, column, setting or `localStorage` key is added.
A written day is one whose text is not blank under ADR 0019's set (JavaScript's `\s` plus U+0085, which equals `unicode.IsSpace` plus U+FEFF), and words are counted as Go's `countWords` counts them (`readmodels.go`), so "Print this year" and the year review agree on days and words.

## Security and privacy

- Journal text goes from the API to the signed-in browser exactly as for the Markdown export; no new request carries it anywhere else, and no server renders or stores a PDF.
- Text renders only as React elements (ADR 0032); a typed `<script>` prints as text; only `http:`, `https:` and `mailto:` links are links (`safeHref`).
- The range sits in the URL, as dates already do on `/journal/{date}` and `/memories?date=`; it is not journal text.
- Nothing is logged (ADR 0051).
- The privacy text is unchanged: data handling is the same as the Markdown export, and the PDF is made by the user's own browser on their device.
  Help's export answer gains one sentence about printing.

## Accessibility

- One h1 per page (the document title), h2 per day, and the entries' own headings from h3.
- The toolbar is a labelled region before the document in reading order; every control is a native button, link or checkbox at least 44px high, reachable by Tab.
- The Print button is named "Print or save as PDF".
- The range picker is a fieldset with a legend; the conditional fields sit inside it under their radio; errors are linked with `aria-describedby`, announced by `role="alert"`, and focus moves to the first field in error (ADR 0044).
- Nothing relies on colour alone (ADR 0045); paper is near-black on white.
- Works at 360px wide and on desktop, in light and dark.

## Acceptance criteria

1. Settings → "Print or save as PDF" offers This year, Last year, Another year and Choose dates, and "Open print view" opens `/print?from=…&to=…` for the chosen range.
2. Invalid choices (an empty or two-digit year, a year after this one, an unreal date, a date after today, To before From) show a message by the field, mark it invalid and focus it; nothing navigates.
3. The print view shows the title page (h1 "Dearo journal", the range in words, days and words) and every written day of the range in date order with its full date as an h2 and its text as Markdown.
4. Blank days, days outside the range and days of other accounts never appear; leap days (29 February) are valid in a leap year and refused otherwise.
5. A missing, unreal or reversed range shows a message and a link back to Settings, and fetches nothing.
6. An empty range shows "Nothing written between …" and no Print button.
7. "Print or save as PDF" calls `window.print()` after every day is rendered; Ctrl+P does the same through `beforeprint`.
8. In print media the toolbar and the shell's chrome are hidden and the text is dark on white in every theme.
9. "Start each day on a new page" puts a page break before every day after the first.
10. The year review links "Print this year" to `/print?from=<year>-01-01&to=<year>-12-31` when the year has written days.
11. A ten-year range keeps the page responsive while it renders, and printing includes every day.
12. `bash scripts/ci.sh`'s parts pass: `npm test`, the Go gate, the sqlc diff and the web build.

## Risks

- Browsers differ in print: Firefox and Safari ignore margin boxes (no page numbers), and Safari's `beforeprint` support is recent; the Print button path does not depend on `beforeprint`.
- `flushSync` of thousands of days at print time can take a few seconds on a slow phone; the browser's print preview takes longer than that for such a document anyway.
- The `@page` rule and the print tokens live in `globals.css`, so they also apply when someone prints any other page; that is intended (clean paper everywhere) and recorded in ADR 0070.
- Chrome names the PDF after the document title; other browsers may ignore it.

## Decisions (owner may override)

1. A sibling pane, "Print or save as PDF" (`#print`), after "Export as Markdown", rather than merging both into one "Export" pane: the Markdown pane stays as it is, each pane keeps one primary action, and the change stays small for parallel work in `features/settings/`.
2. The choices are This year (default), Last year, Another year and Choose dates; there is no "All entries" choice, since Choose dates covers it.
3. Typed dates may not be after today and a typed year may not be after this year, like the birth date; the URL itself accepts any real range, because the year choices end on 31 December.
4. No API change: the view reuses `GET /api/backup?markdown=1` and filters in the browser (reasons under API).
5. On screen the shell stays (sidebar or tab bar), so the view is an ordinary signed-in page; only paper drops the chrome.
6. On screen the document follows the theme (a dark leaf in dark mode is easier on the eyes); paper is always light.
7. The print styles for the shell, the light tokens on paper and the `@page` margins and numbers apply to every signed-in page, not only the print view.
8. Day headings always carry the year; whole years read "2026" and whole runs of years "2016 to 2025" on the title page and in the toolbar.
9. A link prints with its address after it only when its text differs from the address.
10. "Start each day on a new page" is off by default and not remembered; it is not in the URL.
11. Back is the browser's history back, or Settings when the tab has no history.
12. "Print this year" sits at the foot of the year review's summary leaf and only for a year with written days; on a past year's page "this year" means the year shown.
13. Progressive rendering (40 days, then 80 per task) with `content-visibility: auto`, rather than a virtualised list, because paper needs every day in the DOM anyway.
14. The privacy text is not changed; Help gains a sentence.
15. No print-specific analytics, logging or server event.
