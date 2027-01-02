# Journal import in the app

Use this page to look up which files the Import pane reads, how it turns them into days, and how it sends them.
The decision is [ADR 0069](../adr/0069-journal-import.md).

## Choosing files

- The Import pane (`features/settings/import-pane.tsx`, ADR 0069) reads files in the browser and sends only sealed dated text to `POST /api/import`.
- Choose files takes `.json`, `.zip`, `.md`, `.markdown` and `.txt` files, and Choose a folder shows where the browser has `webkitdirectory` (read through `useClientValue`); both are buttons that open hidden file inputs, and each pick replaces the last.

## Reading files

- `readImportFiles` (`lib/journal-import.ts`) reads a Day One export (`entries` with `creationDate`, the day in the entry's `timeZone`), a Journey entry or export zip (`date_journal` in its `timezone`, HTML through `htmlToMarkdown`), a Markdown or text file (the front matter `date:`, then the first real `YYYY-MM-DD` in the file name, then a jrnl `YYYY/MM/DD.txt` path), and a Nowment backup (its `dailyEntries` only).
  It skips paths with a segment that starts with `.` or is `__MACOSX`, and counts files of other kinds without reading them.
- `listZip` and `zipReader` in `lib/zip.ts` read the central directory (zip64 included) with `Blob.slice` and inflate with `DecompressionStream("deflate-raw")`, counting inflated bytes as they stream: a zip with more than 50,000 entries, a pick past 200 MiB of text, or a file that is not a zip refuses the whole pick, and an unsafe name, a nested zip, an encrypted entry, an unknown method, a damaged entry, a text file over 8 MiB or a JSON file over 200 MiB is listed as not imported.
- `zipReader` reads small neighbouring entries from the file in one piece of at most 256 KiB, because a browser answers each read of a file separately and an export can hold thousands of entries.
  Entries share a read only when they follow each other in both the archive's list and the file with at most 64 KiB between them, and an entry too large for a shared read is streamed on its own, so photos are not read and only one piece is held at a time.
- An entry's buffer starts at 64 KiB and grows with the inflated bytes up to the declared size (`collect`), so a declared size costs nothing until its bytes arrive.
- `htmlToMarkdown` (`lib/html-to-markdown.ts`) tokenizes Journey HTML into a tree and writes paragraphs, line breaks, bold, italic, lists, headings and `safeHref` links as Markdown text; it never builds DOM nodes or page HTML.
  It and `looksLikeHtml` run in time linear in the text (`tagEnds` remembers where an unclosed tag failed), the tree nests at most 64 elements (`MAX_DEPTH`), and text directly inside a list becomes an item, so a malformed entry loses no text and cannot freeze the tab or overflow the stack.

## Building days

- Entries of one day are joined with a blank line, timed entries first in time order; Day One and Journey tags that pass `isTagWord` become a last line of `#tags`, and the others are listed as tags Nowment cannot keep.
- A day after tomorrow (the server also takes tomorrow, for an entry written in a time zone ahead of the device), a day whose save body (`saveBodyBytes`, the UTF-8 size of `JSON.stringify`) passes `MAX_DAY_BYTES`, and a blank day are left out, and NUL characters are removed.

## Preview

- Once the files are read, the pane opens the journal with `loadJournal` (`lib/snapshot.ts`) and sends one sealed sample day as a dry run for the account's used bytes and cap, and `previewImport` (`lib/import-plan.ts`) decides every day in the browser for each policy with `classify`.
- `classify` creates a missing or blank stored day and counts the same text after trimming as identical; otherwise Skip them skips the day, Replace writes the import, and Add below counts the day identical when the stored text already contains the import, writes the import alone when it contains the stored text, and else writes the stored text, a blank line and the import, listing a join whose save body passes `MAX_DAY_BYTES` as too long.
  Its byte estimate (`storedBytes`, the envelope sizes of a text and its excerpt, plus 256 bytes per new row and a version copy of each replaced day with words) is what the pane compares with the cap, and `previewImport` measures each text once for all three choices.
- The preview shows the sources, the days found, what was left out, the counts, and, when written days differ, the Skip them, Add below and Replace radios and up to 100 of those days.
- When the chosen policy would pass the storage cap, the pane says how much more it needs and disables the Import button.

## Import

- Import asks in a neutral `ConfirmDialog`, then cuts the chosen days, oldest first, into batches of at most 5000 days and 48 MiB of estimated sealed text (`writeBatches`), seals each batch (`importBody`) and sends them one at a time with focus on the progress status; a failed batch stops the import with an alert and Continue import, which resends from that batch, and the result, the browser's own counts, moves focus to its sentence, shows the same sentence in the `#status` toast, and marks today written when today was imported.
- The alert never says that nothing was imported, because the server commits a batch in chunks and keeps the chunks before a failure (`stoppedText`).
