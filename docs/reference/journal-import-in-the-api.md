# Journal import in the API

Use this page to look up what `POST /api/import` accepts, how it writes the days, and what it answers.
The decision is [ADR 0069](../adr/0069-journal-import.md).

## Request and checks

- `POST /api/import` (`internal/httpapi/import_routes.go`) takes `{entries: [{date, action, content, excerpt, words}], dryRun}`: 1 to 5000 days (`journalimport.MaxEntries`), `action` `create`, `merge` or `replace`, and at most 72 MiB (`maxRestoreBodyBytes`).
- The browser reads every source file, compares it with the opened journal, decides each day and sends only the sealed text to write (ADR 0069); the API never receives a file or plain text, and the action only names the count the day adds to.
- `journalimport.Parse` answers 400 `invalid_import` with one message per rule: an invalid or repeated date, a date after tomorrow in the request's zone (`Options.today`), a day whose `content`, `excerpt` or `words` is not a valid sealed day (`daily.SealedEntry`, "Import contains a day Nowment cannot store."), or `words` 0 ("Import contains a day with no text.").
- The limiter (`importLimiter`) allows 30 requests per account in 15 minutes (`maxImportsPerWindow`, `importWindow`) and answers 429 `rate_limited` before taking a slot or reading the body; it lives in the API process, so it resets on a restart and is per instance.

## Dry run

- A dry run (`Store.PreviewImport`) reads the account's counter and the stored sizes of the sent dates and writes nothing; it answers `{bytes, used, cap}`, the bytes the days would add (pruned copies not subtracted), the counter and the cap.
- `TestPreviewImportWritesNothingAndMatchesTheCommittedGrowth` holds the preview's bytes equal to the counter growth of the commit.

## Commit

- A commit (`Store.ImportDailyEntries`) checks every date first, then writes the days in order in chunks of at most 256 KiB of sealed text and 250 days (`importChunkBytes`, `importChunkDays`), each chunk in its own `beginCapped` transaction, and answers the sum of the chunks as `{created, merged, replaced}`.
- A chunk holds the user's row lock for well under a second of ordinary text, so a journal save on another device waits for one chunk at most, not for the whole batch, which took 11 to 17 s for 5000 days of 8 KB of text in one transaction (ADR 0069).
- `journalimport.Plan` writes every sent day and keeps the stored text as a version copy when the stored day has words.
- A chunk's writes are four statements whatever its size: `ListDailyEntriesByDates` (sizes and words only), then for the copied days `CopyJournalVersionsForDates` and `PruneJournalVersionsForDates` (keep 20), then `ImportDailyEntries`, an upsert that never moves `updated_at` back, so the statement-level counter triggers run once per statement.
- Each chunk then checks the cap like a journal save: a chunk that leaves the account over 56 MiB and larger than before answers 413 `storage_full` and writes nothing of that chunk, and its version copies are not exempt.
- A chunk that fails (the cap, a lock wait that answers 503 `busy`, a lost connection) keeps the chunks committed before it; resending the batch writes those days again and adds a version copy of each.
