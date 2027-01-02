# 0069. Journal import reads files in the browser and sends only dated text through one bounded route

Status: Accepted.
Recorded: 2026-12-07, from the journal import spec (`docs/superpowers/specs/2026-12-07-journal-import-design.md`); amended 2026-12-08 to commit in chunks and to bound the HTML tokenizer, 2026-12-09 for end-to-end encryption (ADR 0076): the browser now classifies each day against its decrypted journal and sends each day's final encrypted text with its action (`create`, `merge`, `replace`); the server writes them in its chunks, copies versions and keeps the cap, and the dry run only reports bytes, used and cap; and 2027-01-02 so that small neighbouring zip entries share one read of the file.
Related: [0015](0015-tenant-isolation.md), [0016](0016-request-resource-bounds.md), [0020](0020-storage-cap.md), [0021](0021-journal-version-history.md), [0032](0032-markdown-react-only.md), [0067](0067-storage-counter.md).

## Context

People leaving Day One, Journey or a folder of dated Markdown notes need their past writing in Nowment, and an older Nowment backup should add its days without replacing the account the way restore does.
Exports hold photos, videos, locations and HTML, can pass several gigabytes, and arrive as zips that could be crafted to inflate without bound or to name paths outside a folder.
The API runs on one small server, every account is capped at 56 MiB, and the storage counter is kept by statement-level triggers.

## Decision

The browser reads every file: `readImportFiles` (`apps/web/lib/journal-import.ts`) parses Day One, Journey, Markdown and text files and Nowment backups, and `listZip` and `zipReader` (`apps/web/lib/zip.ts`) read zips with `Blob.slice` and `DecompressionStream("deflate-raw")`, with no npm dependency.
Only `{date, content}` per day leaves the device; files, file names, media, locations and tags that do not fit the hashtag rule never do.
The zip reader counts inflated bytes as they stream and never trusts a header: 8 MiB per text file, 200 MiB per JSON file, 200 MiB per pick and 50,000 entries per zip, and it lists unsafe names, nested zips, encrypted entries and unknown methods instead of reading them.
It grows an entry's buffer as the inflated bytes arrive, from 64 KiB up to the declared size, because allocating a declared 200 MiB up front let a few kilobytes of zip with thousands of lying entries keep the tab busy for minutes.
Small entries that follow each other share one read of the file, at most 256 KiB, because the browser answers each read separately and two reads for each of 3,650 entries took most of the wait.
A larger share is hardly faster, and it freezes the page: at 4 MiB the page stopped answering for over 4 s on a slowed computer, because everything in one share is inflated and parsed without a pause.
An entry that does not fit a share is streamed on its own, and entries listed out of order get no share, so a crafted list cannot make the reader fetch the same bytes over and over.
Journey HTML becomes Markdown text through a small tokenizer (`htmlToMarkdown`) that never builds DOM nodes or page HTML, and the text is rendered later as React elements like any entry (ADR 0032).
The tokenizer finds a tag's end with a walk that remembers where an unclosed tag failed, instead of a regular expression that rescans to the end of the text from every `<`, and nests at most 64 elements, so a malformed or hostile entry costs time in proportion to its length and cannot overflow the stack: the regular expression took 2.7 s for 80 KB of `<a`, and 5000 nested `<div>` threw `RangeError` and failed the whole pick.
A day joins its entries with a blank line, keeps fitting tags as a last line of `#tags`, and must fit one journal save (`daily.MaxDayBytes`, 2 MiB less 1 KiB of JSON), so every imported day can still be edited.
`POST /api/import` takes at most 5000 sealed days in a body of at most 72 MiB, each with its date, action, envelope, excerpt and word count, re-validates them in `internal/journalimport`, and answers a dry run with the growth in bytes and the account's used bytes and cap; the browser works out all three policies from the decrypted journal, so the preview changes policy without another request.
The browser and the server both refuse only days after tomorrow in the device's zone, so an entry written just after midnight in a time zone ahead of the device is kept; the browser first left out every day after today, which dropped those entries as "dated after today" though the server would take them.
A commit classifies every day again under the user's row lock, so a save from another device between preview and commit is respected: a blank or missing day is created, the same text is identical, and a written day is skipped, replaced or added to, with the replaced text copied into its version history and pruned to 20.
Add below never repeats text: it does nothing when the stored text holds the import and writes the import alone when the import holds the stored text, so importing the same files again changes nothing.
The commit writes the batch in chunks of at most 256 KiB of imported text and 250 days, each in its own transaction that takes the user's row lock first (ADR 0067), writes in four set-based statements, so the counter's triggers fire per statement and not per day, and checks the cap like a journal save with no exemption for version copies, so a chunk that would pass the cap writes nothing.
One transaction for a whole batch held the user's row lock for 11 to 17 s for 5000 days of 8 KB of ordinary text, and over a minute for text with many distinct trigrams, on PostgreSQL 16 with the search indexes of migration `000014`; every journal save, thought and wishlist write of that person waited 3 s for the lock and answered 503 `busy` until the import finished, and a sign-in waited for it.
A chunk takes well under a second of ordinary text, so another write waits for one chunk at most.
The route counts 30 requests per account in 15 minutes in process memory before it reads the body, and shares the per-account slot and the two server-wide large-body slots with restore (ADR 0016).

## Consequences

Nowment never stores or scans an uploaded archive, and a crafted zip can cost the person's own tab at most 200 MiB of text.
The browser needs memory for the text it reads, which a small phone may not have for a very large export; the person can pick fewer files.
A large import is several requests of several chunks each, so a failure can stop inside a batch and keep the chunks before it; the pane offers Continue import, and resending a batch is safe because its committed days come back identical, though the final sentence then counts those days as already in Nowment.
A chunk whose text has many distinct trigrams, or that flushes the pending list of a GIN search index, can still hold the lock for a few seconds.
The preview's growth ignores pruning, so it can say an import does not fit when pruning would have made room; the commit's check decides.
The rate limit resets when the API restarts and a second API process would keep its own count; that is acceptable while Nowment runs one API process.
A new source format is a parser in `lib/journal-import.ts` and needs no API change.

## Code

- `apps/web/lib/journal-import.ts`: `readImportFiles`, `combineDays`, `importBatches`, `saveBodyBytes`
- `apps/web/lib/zip.ts`: `listZip`, `zipReader`, `collect`
- `apps/web/lib/html-to-markdown.ts`: `htmlToMarkdown`, `looksLikeHtml`, `tagEnds`, `MAX_DEPTH`
- `apps/web/features/settings/import-pane.tsx`: `ImportPane`
- `apps/api/internal/journalimport/journalimport.go`: `Parse`, `Chunks`, `Plan`; the browser side is `apps/web/lib/import-plan.ts`
- `apps/api/internal/daily/daily.go`: `MaxDayBytes`, `SaveBodyBytes`
- `apps/api/internal/postgres/import.go`: `Store.PreviewImport`, `Store.ImportDailyEntries`, `importChunkBytes`, `importChunkDays`
- `apps/api/db/queries/journal.sql`: `ListDailyEntriesByDates`, `CopyJournalVersionsForDates`, `PruneJournalVersionsForDates`, `ImportDailyEntries`
- `apps/api/internal/httpapi/import_routes.go`: `importLimiter`, `registerImportRoutes`
