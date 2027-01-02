# Print view

Use this page to look up how the print pane picks days, what the print view shows, and how it paginates.
The decision is [ADR 0070](../adr/0070-print-in-the-browser.md).

## Choosing the days

- The Settings pane "Print or save as PDF" (`#print`, `features/settings/print-pane.tsx`) holds a "Which days" radio group: This year (the default, its year as a hint), Last year, Another year (a Year field of four digits, not after this year) and Choose dates (From and To groups of Day, Month and Year fields read by `partsDate`, so each is a real date not after today, and To not before From).
- "Open print view", the pane's one primary, checks the choice with `printChoiceRange` in `lib/print.ts`, shows each error under its group (`role="alert"`, `aria-invalid`) and focuses the first field in error, or navigates to `printHref(range)`; the pane loads and saves nothing.

## The view

- The print view is `/print?from=YYYY-MM-DD&to=YYYY-MM-DD` (`app/(authenticated)/print/page.tsx`, `features/print/print-page.tsx`), inside `AppShell` like every signed-in page, and its title is "Nowment journal – `<range>`" (`printTitle`), which Chrome offers as the PDF file name.
- `parsePrintRange` takes the first of a repeated parameter and needs both dates real and `from` not after `to` (`to` may be after today); otherwise the page shows why with "Choose the days" (`/settings#print`) and fetches nothing.
  It reads `GET /api/backup?markdown=1&from=&to=`, which answers only the days of the range, through `loadMarkdownDocument` ("Gathering your pages…", or the error with Retry, which moves focus to the h1) and `printBook` keeps the days of the inclusive range that have words (`countWords`), oldest first, each with its `place`.
  Another range in the same page drops the days it holds and reads again.
- On screen a "Print options" region (sticky from 768px) holds Back (`router.back()`, or `/settings#print` when the tab has no history), the range, and once there are days the "Start each day on a new page" checkbox (off, not remembered), a status ("Preparing N days…", then "Ready to print." once every day has rendered and the photos have loaded) and the primary "Print or save as PDF", which calls `window.print()`.
- The document is one leaf: a title page (h1 "Nowment journal", focused on arrival, the range through `dateSpan`, and "N days · M words") and each day as a section with an h2 `fullDay` heading, the day's place (`placeLine`) when it has one, and its text through `Markdown` with `linkAddresses`; an empty range says "Nothing written in 2025." (or on a day, or from a range) with "Choose other days" and no Print button.
  It renders the first `PRINT_FIRST` (40) days, then `PRINT_BATCH` (80) more per `setTimeout` inside `startTransition`, with `content-visibility: auto` on each day on screen; the Print button and `beforeprint` first render every day with `flushSync` (ADR 0070).
- Once the book is ready the view reads `GET /api/media?from=&to=` through `plainApi`, opens each photo of a printed day and shows the day's photos after its text as figures (`next/image` with `unoptimized`, at most 9 cm high, never split across pages) with their captions; audio is left out, and a photo or list that fails to load is left out without an error.

## On paper

- On paper the toolbar is hidden, the leaf loses its chrome, the title page sits about a third down the first sheet and ends with a page break, days follow with their headings kept with their text, and with the checkbox every day after the first starts a new sheet; text is Literata at 11pt and headings Figtree.
- Printing any signed-in page hides the shell's sidebar, top bar, tab bar, account menu, update banner, unsaved-writing note (`styles.drafts`), skip link and toast, and takes the light tokens in every theme (`@media print` in `globals.css` and `app-shell.module.css`).
- `@page` in `globals.css` sets margins of 18 mm top, 16 mm sides and 20 mm bottom for A4 and Letter paper, leaves the paper size to the print dialog, and prints the page number at the bottom centre in browsers with margin boxes, except on the first page.
