# Journal import design

Supersedes `docs/superpowers/specs/2026-11-07-journal-import-design.md`, which was never built and predates the storage counter, version previews, the Day Leaf settings panes and migrations `000010` to `000017`.
The task plan is `docs/superpowers/plans/2026-12-07-journal-import.md`, and the decision record is ADR 0069.

## Problem

Dearo has no way to bring in past writing.
The only way to add data is Settings, Backup and restore, whose `POST /api/restore` replaces the whole account and clears version history (`Store.RestoreBackup` in `apps/api/internal/postgres/backup.go`).
Lock-in is the third complaint people have about journal apps, and every competitor sells on import (`docs/superpowers/reports/2026-12-07-competitive-landscape.md`, "What people complain about" and "Import formats").
Someone who has kept a Day One or Journey journal for years, or a folder of dated Markdown notes, cannot move to Dearo without leaving that history behind.

## Users

- A signed-in person leaving Day One, with a JSON export (`.json` or the export `.zip`).
- A signed-in person leaving Journey, with its export `.zip` (one JSON file per entry).
- A signed-in person with one Markdown or text file per day: an Obsidian daily-notes folder, a jrnl folder journal, or any folder of `2024-01-05.md` files.
- A Dearo user who wants the days from an older Dearo (or Daybook) backup added to the account without replacing what is there now.

The person may be on a phone, may use a keyboard or a screen reader, and may already have days written in Dearo.

## Scope

- Reading Day One, Journey, Markdown and text files, and Dearo backups in the browser, and sending only dated text.
- A preview that writes nothing, then one confirmed import, in batches when it is large.
- A policy for days that already have writing: Skip (the default), Add below, or Replace.
- One API route, `POST /api/import`, with a dry run.
- An "Import" pane in Settings, under "Writing space", after "Backup and restore".
- A privacy page sentence, docs, an ADR, Go tests against the real database, web unit tests and an e2e spec.

## Non-goals

- Photos, audio, video, PDFs, drawings, location, weather, mood, music, starred flags and titles held outside the text. Only text and fitting tags are imported; the preview counts the entries whose media was left out.
- Day One's `richText` field; the `text` field already holds the same writing as Markdown.
- Keeping the source app's timestamps: a new day gets the import time as `created_at` and `updated_at`, and an existing day keeps its `created_at`.
- Many days in one Markdown file (Dearo's own Markdown export, jrnl's single-file journal); the Dearo JSON backup is the source for Dearo's own days.
- Thoughts and wishlist items from a Dearo backup (counted in the preview, left out).
- Diaro, Daylio, Evernote, Notion, Apple Journal and CSV, and file-name dates other than `YYYY-MM-DD` (to avoid the `03-12` versus `12-03` ambiguity).
- Choosing a policy per day, undoing a whole import (Download a backup first, then Restore, is the full undo), an import history, and resuming an interrupted import from where it stopped on another device.
- Uploading a zip to the server, a new table, a migration, a new npm or Go dependency, and any change to the backup schema (it stays v4).

## Current code this builds on

- **Journal writes.** `Store.SaveDailyEntry` (`apps/api/internal/postgres/journal.go`) runs in `beginCapped`'s transaction, copies the replaced text into `journal_versions` under the version rules of ADR 0021, prunes each day to `maxJournalVersions` (20), and upserts with `SaveDailyEntry` in `apps/api/db/queries/journal.sql`; `updated_at` never moves backwards.
- **Blank text.** `daily.TrimBlank` (`apps/api/internal/daily/daily.go`) is the Go side of the blank rule (ADR 0019); `daily.Preview` counts words with the same whitespace rule.
- **Storage cap.** `beginCapped` and `checkCap` (`apps/api/internal/postgres/storage.go`) lock the user row with `lock_timeout` 3 s, read `users.storage_bytes`, and refuse growth past `Store.storageCap` (40 MiB, `maxUserStorageMiB`) with `ErrStorageFull`, which `writeStorageError` (`internal/httpapi/handler.go`) answers as 413 `storage_full`; a lock wait that times out is 503 `busy` (ADR 0020).
- **Storage counter.** Migration `000017` keeps `users.storage_bytes` with statement-level triggers on the five counted tables, so a set-based write fires one trigger per statement (ADR 0067); every writer takes the user's row lock first.
- **Request bounds.** `maxRestoreBodyBytes` (50 MiB) and `registerBackupRoutes` are in `internal/httpapi/backup_routes.go`; `heavyReads.acquire` (the per-account slot) and `heavyReads.acquireRestore` (two server-wide slots) are in `internal/httpapi/heavy_reads.go` (ADR 0016); `maxBodyBytes` (2 MiB) bounds `PUT /api/journal/{date}` (`internal/httpapi/handler.go`, `journal_routes.go`).
- **Today.** `Options.today(request)` (`internal/httpapi/today.go`) is the date in the request's `X-Daybook-Time-Zone` zone (ADR 0018).
- **Response fixtures.** `TestResponseShapes` (`internal/httpapi/shapes_test.go`) and `apps/web/test/api-shapes.test.ts` check every response type against `apps/web/lib/types.ts` (ADR 0028).
- **Settings.** `SettingsFrame`, `Pane`, `Row` and `frameStyles` (`apps/web/features/settings/settings-frame.tsx`) draw the panes; the row list is `writingRows` and the keys are `settingsKeys` in `settings-model.ts`; `SettingsPage` (`settings-page.tsx`) picks the pane by hash and holds `restoring`.
- **Shell.** `useDaybook()` (`components/app-shell.tsx`) gives `api`, `setStatus` (the `#status` toast) and `setTodayWritten`; `ConfirmDialog` (`components/confirm-dialog.tsx`) takes a string `description` and a `tone`, and returns focus to its invoker.
- **Web helpers.** `isTagWord` (`lib/tags.ts`) is the hashtag rule that `apps/api/internal/readmodels/testdata/hashtags.json` pins; `safeHref` (`lib/markdown.ts`) allows only `http:`, `https:` and `mailto:`; `isValidDate`, `localDateString` and the display formatters are in `lib/dates.ts`; `useClientValue` (`components/use-client-value.ts`) reads browser-only values (ADR 0038).
- **Runtime.** `DecompressionStream("deflate-raw")`, `Blob.stream()`, `TextDecoder` and `Intl.DateTimeFormat` with `timeZone` exist in current browsers and in the Node that runs the web unit tests; `apps/web/package.json` has no zip library and gets none.

## Behaviour

### Reading files (browser only)

1. The pane offers **Choose files** (several at once; `.json`, `.zip`, `.md`, `.markdown`, `.txt`) and, where the browser supports `webkitdirectory`, **Choose a folder**. Each pick replaces the previous one and clears the preview.
2. `readImportFiles` (`lib/journal-import.ts`) reads each file by its extension, case-insensitive: `.zip` through `readZip` (`lib/zip.ts`), `.json` as a Day One, Journey or Dearo file, `.md`, `.markdown` and `.txt` as one day each. Other files (photos, attachments) are not read and only counted ("12 other files, such as photos, were not read").
3. A path (`webkitRelativePath`, or the name inside a zip) with a segment that starts with `.` or equals `__MACOSX` is skipped silently, so `.obsidian/`, `.trash/` and `.git/` are never read.
4. Nothing leaves the device while reading; zips are never uploaded.

**Zip reader** (`readZip`, using `Blob.slice` and `DecompressionStream("deflate-raw")`):
- It finds the end-of-central-directory record in the last 65,557 bytes, follows the zip64 locator when a field is saturated, and reads zip64 extra fields, so a Day One export with videos over 4 GiB still opens.
- It refuses the whole pick (an alert, nothing read) when the central directory is missing or damaged ("This file is not a zip archive Dearo can read."), or holds more than 50,000 entries ("This zip holds more than 50,000 files.").
- It skips silently: folders, hidden and `__MACOSX` paths, and files of a kind it does not read (counted as other files).
- It lists as not imported, with the reason: a name with a `..` segment, a leading `/`, a `\` or a drive letter ("Unsafe file name"); a nested `.zip` ("Archives inside archives are not read"); a method other than stored (0) or deflate (8) ("Compressed in a way Dearo cannot read"); an encrypted entry ("Encrypted"); an entry that is damaged or inflates past its declared size ("Damaged").
- Zip-bomb caps are counted on the inflated bytes as they stream, never trusted from the header: 8 MiB per text file, 200 MiB per JSON file ("Larger than 8 MiB" or "Larger than 200 MiB", listed), and 200 MiB read in total across the pick, past which the pick is refused ("These files hold more than 200 MiB of text. Choose fewer files."). An entry whose declared size is already over its cap is listed without being inflated. The stream is cancelled as soon as a cap is passed.
- The same per-file and total caps apply to loose files, by `File.size`.

### Sources

**Day One** (`parseDayOne`): a JSON object with an `entries` array whose items have a string `creationDate`.
- The day is `creationDate` (ISO 8601 UTC) in the entry's IANA `timeZone`, through `dayInZone` (`lib/dates.ts`, `Intl.DateTimeFormat` with `en-CA` parts); a missing or unknown zone uses the device's zone.
- Only `text` is read. `![…](dayone-moment:…)` media references are removed, CommonMark backslash escapes are removed (`\.` becomes `.`, `\\` becomes `\`), CRLF becomes LF, and the result is trimmed.
- An entry with non-empty `photos`, `videos`, `audios` or `pdfAttachments`, or a `dayone-moment` reference, counts as an entry with media left out.
- An entry without a valid `creationDate` is listed as "Entry {n}: no valid date"; an entry with no text left is dropped (and counted with media when it had media).

**Journey** (`parseJourney`): a JSON object with a numeric `date_journal` and a string `text` (one entry per file, as in the export zip), or an array of such objects.
- The day is `date_journal` (Unix milliseconds) in the entry's `timezone` (or `timeZone`), with the device zone as the fallback.
- `text` that holds an HTML tag goes through `htmlToMarkdown` (`lib/html-to-markdown.ts`); plain text is kept as it is.
- Non-empty `photos`, `audios` or `videos` count as media left out; location, weather, mood and music are not read.

**HTML to Markdown** (`htmlToMarkdown`): a small tokenizer and tree builder in TypeScript that never creates DOM nodes or HTML strings for the page.
- Paragraphs and `div`s become blank-line-separated paragraphs, `br` a line break, `strong`/`b` `**bold**`, `em`/`i` `*italic*`, `ul`/`ol` `- ` and `1. ` items (nested items indented two spaces), `h1` to `h6` `#` to `######`, and `a` `[text](href)` only when `safeHref` accepts the address and it holds no space or parenthesis (otherwise the link text alone).
- `script`, `style`, `head`, `template` and `noscript` content is dropped; every other tag keeps only its text; entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, `&apos;`, `&nbsp;`, decimal and hex) are decoded; whitespace collapses as HTML does; runs of three or more line breaks become two.
- The output is stored as plain text and rendered later by the in-house Markdown renderer as React elements only (ADR 0032), so nothing from an export is ever injected as HTML.

**Tags** (Day One `tags`, Journey `tags`): a tag is kept when `isTagWord("#" + tag)` holds, the rule `hashtags.json` pins for Go and the web.
- Kept tags of a day, in first-seen order and without case-insensitive repeats or tags the day's text already holds (`parseTags`), become its last line: `#work #travel`, so search and tag filters find them.
- Tags that do not fit ("Work Life", "2024") are listed once under "Tags Dearo cannot keep".

**Markdown and text files** (`parseTextFile`):
- Bytes are decoded as UTF-8 (fatal), or UTF-16 when the file starts with a UTF-16 byte-order mark; a decoding failure or a NUL character is listed as "Not a text file". A leading BOM is removed and CRLF becomes LF.
- Front matter is a first line `---` and a later line `---` or `...`; it is removed, and its first `date:` value, quotes removed, gives the day when its first ten characters are a real date.
- Otherwise the day is the first real `YYYY-MM-DD` in the file name, then a `YYYY/MM/DD.ext` ending of the path (jrnl's folder journal); otherwise the file is listed as "No date in the file name or front matter".
- The rest of the file, trimmed, is the day's text.

**Dearo or Daybook backup** (`parseDearoBackup`): a JSON object with an integer `schemaVersion` from 1 to 4 and a `dailyEntries` array.
- Each item with a valid `date` and a string `content` becomes that day's text, merged under the chosen policy rather than replacing the account.
- Thoughts, thought types and wishlist items are counted and left out ("Only journal days are imported from a Dearo backup; 14 thoughts and wishlist items were left out.").

Any other JSON file is listed as "Not a Day One, Journey or Dearo file", and a file that is not valid JSON as "Not valid JSON".

### Combining days

- Items are grouped by day. Within a day, items with a time (Day One, Journey) come first in time order, then the others in path order, joined with one blank line; this is Day One's "several entries on one day are joined in creation order".
- NUL characters, which PostgreSQL text cannot store, are removed from imported text.
- A day whose text is blank is dropped.
- A day after the device's today (`localDateString()`) is left out and listed under "Dated after today" with the count.
- A day whose text would not fit one journal save is left out and listed as "Too long for one day": `saveBodyBytes(content)` (the UTF-8 size of `JSON.stringify(content)`) must be at most `MAX_DAY_BYTES`, 2 MiB less 1 KiB, the same bound as Go's `daily.MaxDayBytes`, so every imported day can still be edited and saved (`PUT /api/journal/{date}` reads at most 2 MiB).
- Days are sorted oldest first and cut into batches of at most 5,000 days and a request body of at most 50 MiB (`maxRestoreBodyBytes`), counted exactly from the JSON the browser sends.

### Preview

- After reading, the pane sends each batch with `dryRun: true` (one request at a time) and sums the answers.
- The preview shows:
  - what was found: one line per source kind ("Day One: 1 file, 840 entries", "Journey: 312 files", "Markdown or text: 52 files", "Dearo backup: 1 file, 120 days") and the number of days to import;
  - the counts under the chosen policy: new days, days already the same, and what happens to days already written;
  - a radio group, only when some days already have different writing: **Skip them** (keep mine, the default), **Add below** (the imported text goes under mine), **Replace** (mine stays in that day's version history); changing it needs no new request, because every dry run answers for all three policies;
  - a `<details>` list of those days (date, "yours 120 words, imported 80 words"), at most 100 shown, then "and 12 more";
  - a `<details>` "What was left out" with the media count, other files, tags Dearo cannot keep, backup thoughts and wishlist items, days after today, days too long, and each file or entry not imported with its reason;
  - storage, when the chosen policy would pass the cap: "This import needs about 12.3 MiB more and your Dearo has 4.1 MiB free." The Import button is then disabled, and Skip may still fit.
- Nothing to import (every day the same, or skipped) shows "Nothing new to import." and no Import button.
- A failed dry run (network, 429, 400) shows its message in an alert with **Try again**, which re-sends the batch.

### Commit and progress

1. **Import N days** (the one ink primary of the pane) opens a neutral `ConfirmDialog`: "Import 312 new days and replace 9 days you have already written? The text you replace stays in each day's version history." (wording follows the policy and counts), confirm label "Import".
2. On confirm the dialog closes, the pickers and the button are disabled, and a status with a `<progress>` takes focus: "Importing 312 days…", or "Importing part 2 of 3…" for several batches.
3. Each batch is sent with `dryRun: false` and the chosen policy. The server classifies every day again under the user's row lock, so a save from another device between preview and commit is respected.
4. When every batch is done, the shell toast reports the result ("Imported 312 new days and replaced 9 days. 4 days were already in Dearo."), the pane shows the same sentence with **Import more**, and focus moves to that sentence. When today's date was in a committed batch, `setTodayWritten(true)` runs, so the nav drops ", not written yet".
5. When a batch fails (413 `storage_full`, 429, 503 `busy`, network), the import stops; the pane says how many parts were imported and shows the server's message in an alert with **Continue import**, which re-sends the failed batch and then the rest. Batches already committed stay; re-sending one is safe because a re-import is identical.
6. Drafts on the device are not removed. An open tab on an imported day sends a stale `base` on its next save, which keeps the imported text in history and shows the other-device note (ADR 0021, ADR 0034).
7. The import controls are disabled while a restore runs (`restoring`), and the server's per-account slot serializes an import with an export, a restore or a version list on any device.

## API

**`POST /api/import`** on the protected mux, behind `auth.Service.Middleware` (session and exact `Origin`) and the contract check.

- **Request:** `{"entries":[{"date":"2024-01-05","content":"Walked to the harbour."}],"policy":"skip","dryRun":true}` with exactly these keys; each entry has exactly `date` and `content`.
- **Order of checks:** the session user; the per-user import limit (before the body is read); the per-account slot (`heavyReads.acquire`); one of the two server-wide large-body slots (`heavyReads.acquireRestore`, shared with restore); `readJSONObject(request, maxRestoreBodyBytes)`; `journalimport.Parse(object, options.today(request))`; then the store.
- **Validation** (`internal/journalimport`, 400 `invalid_import`, one message per case):

| Case | Message |
|---|---|
| Keys other than exactly `entries`, `policy`, `dryRun` | "Import must have entries, policy and dryRun." |
| `policy` not `skip`, `merge` or `replace` | "Import policy must be skip, merge or replace." |
| `dryRun` not a boolean | "Import dryRun must be true or false." |
| `entries` not an array, empty, or over 5,000 | "Import must have 1 to 5000 days." |
| An entry that is not an object with exactly a string `date` and a string `content` | "Import contains an invalid day." |
| A `date` that is not a real `YYYY-MM-DD` | "Import contains an invalid date." |
| A date after tomorrow in the request's zone | "Import contains a date in the future." |
| A date given twice | "Import contains the same date twice." |
| Blank content (`daily.TrimBlank`) | "Import contains a day with no text." |
| Content with U+0000 | "Import contains text Dearo cannot store." |
| `daily.SaveBodyBytes(content) > daily.MaxDayBytes` | "Import contains a day longer than one journal page can hold." |

- **Classification** (`journalimport.Classify`, shared by the dry run and the commit), per date, comparing with the stored row by `daily.TrimBlank`:
  - no row, or blank stored text: **created**, written as sent, no version copy;
  - the same text: **identical**, nothing written;
  - otherwise a conflict:
    - `skip`: **skipped**;
    - `replace`: **replaced**, written as sent, the old text copied to `journal_versions`;
    - `merge`: when the stored text contains the imported text, **identical**; when the imported text contains the stored text, **merged**, written as sent; otherwise the stored text with trailing blanks removed, a blank line, then the imported text with leading blanks removed, **merged**, unless that fails `daily.MaxDayBytes`, which is **tooLong** and not written; merged days copy the old text to `journal_versions`.
- **Dry run, 200:** `{"skip":{…},"merge":{…},"replace":{…},"conflicts":[{"date":"2024-01-05","existingWords":120,"importedWords":80}],"used":1048576,"cap":41943040}`, where each policy is `{"created":312,"merged":0,"replaced":0,"skipped":9,"identical":4,"tooLong":[],"bytes":523301}`.
  `bytes` is the growth of the account's size if that policy were committed now: the change in entry bytes, 256 per new row, and each version copy with its 256, ignoring pruning (so it never under-counts).
  `conflicts` is sorted by date, never null; `tooLong` lists dates, never null; `used` is `users.storage_bytes` and `cap` the store's `storageCap`.
  The dry run reads the stored rows (`ListDailyEntriesByDates`) without a lock and writes nothing.
- **Commit, 200:** `{"created":312,"merged":0,"replaced":9,"skipped":0,"identical":4,"tooLong":[]}`.
- **Errors:** 400 `invalid_import`, `invalid_json`, `invalid_content_type`; 401 `UNAUTHENTICATED`; 403 `FORBIDDEN_ORIGIN`; 413 `request_too_large` (body over 50 MiB); 413 `storage_full` with the `ErrStorageFull` message, nothing written; 426 `client_outdated`; 429 `rate_limited` from the import limit ("You have imported a lot in a short time. Try again in a few minutes.") or from the per-account slot; 503 `busy` from the server-wide slot or a lock wait; 500 `storage_error`.
- **Rate limit:** `importLimiter` in `internal/httpapi/import_routes.go` allows 30 import requests (dry runs and commits) per user per 15 minutes, in process memory; a second API process would keep its own count, and a restart resets it (recorded in ADR 0069).
- **Expand-then-contract:** the route and its types are new, so older tabs are unaffected; the per-account slot's 429 message gains "import".

## Data

- **No migration.** Imported days are ordinary `daily_entries` rows and kept text uses `journal_versions`; the latest migration stays `000017`.
- **New queries** in `apps/api/db/queries/journal.sql`, each filtered by `user_id = sqlc.arg(user_id)`:
  - `ListDailyEntriesByDates`: `date, content` of the user's rows whose date is in a `date[]`.
  - `CopyJournalVersionsForDates`: one `INSERT … SELECT` that copies each listed day's current text into `journal_versions` with `saved_at` = its `updated_at` and `created_at` = the import time.
  - `PruneJournalVersionsForDates`: one `DELETE` that keeps the 20 newest copies of each listed day (`row_number() OVER (PARTITION BY date ORDER BY id DESC)`).
  - `ImportDailyEntries`: one `INSERT … SELECT FROM unnest(date[], text[]) ON CONFLICT (user_id, date) DO UPDATE` that sets `content` and `updated_at = GREATEST(daily_entries.updated_at, EXCLUDED.updated_at)`, so `updated_at` never moves backwards and a new row gets the import time for both timestamps.
- **Store** (`apps/api/internal/postgres/import.go`):
  - `PreviewImport(ctx, userID, entries) (journalimport.Preview, error)` reads the counter (`StorageBytes`) and the rows, and runs `Classify` for each policy.
  - `ImportDailyEntries(ctx, userID, entries, policy, now) (journalimport.Result, error)` runs in `beginCapped`: list the rows, `Classify`, copy and prune versions for the replaced and merged days, write every created, merged and replaced day in one statement, `checkCap(before, 0)`, commit. Four statements whatever the batch size, so the counter's statement-level trigger fires a handful of times instead of once per day (ADR 0067).
  - Version copies made by an import are never exempt from the cap: an import that leaves the account over the cap and larger than before returns `ErrStorageFull`, and the transaction rolls back, so nothing is written.
- **Backup format:** unchanged; imported days export as plain v4 `dailyEntries`.
- **Search:** imported text is indexed by the stored `search_vector` columns of migration `000014` like any save.

## Security and privacy

- **Tenant isolation (ADR 0015):** the user id comes only from the session; every query filters by it; the commit holds that user's row lock; the request names no user, row or version id, and the response holds only the caller's dates, word counts and sizes.
- **Trust boundary:** browser checks are a convenience; Go re-validates keys, dates (up to tomorrow), duplicates, blanks, NUL, the per-day bound, the 5,000 days and the 50 MiB body, classifies again under the lock, and checks the cap before commit.
- **Abuse and resources (ADR 0016):** 30 requests per user per 15 minutes, checked before the body is read; one heavy request per account; two large bodies across the server; the 5-minute `ReadTimeout` already bounds a trickled body.
- **What leaves the device:** only `{date, content}` per day. File names, the not-imported list, Day One and Journey metadata (location, weather, tags that do not fit), media and the zip itself stay in the browser; hidden folders are never read.
- **Logs (ADR 0051):** the route logs only through `writeStorageError` (error codes and types); no text, date or file name is logged.
- **HTML:** Journey HTML is converted by string parsing to Markdown text; no exported markup is ever rendered or assigned to the DOM.
- **Privacy page:** "Your choices" gains: "Import past writing from Day One, Journey, Markdown or text files, or a Dearo backup. The files are read in your browser, and only the dated text is sent to Dearo; photos, other media and the files themselves stay on your device." (`features/legal/privacy-text.tsx`, checked by `test/legal.test.ts`).

## Accessibility and layout

- Real buttons open hidden native file inputs; every control is reachable by keyboard and labelled.
- Reading, checking and importing are announced through `role="status"`; failures through `role="alert"` with a named retry button.
- The policy radios sit in a `<fieldset>` with a `<legend>`; the lists are native `<details>`.
- Focus moves on purpose (ADR 0044): to the progress status when the import starts, to the result sentence when it ends, and to **Continue import**'s alert when a batch fails.
- Counts are words and numbers, never colour alone (ADR 0045); dates show through `lib/dates.ts` (`shortDay`).
- The pane uses `Pane`, `Row` and the shared primitives; long paths wrap (`overflow-wrap: anywhere`); it fits 360px and works in light and dark.

## Acceptance criteria

- **AC-1 (Go, store):** with `skip`, a conflicting day keeps its text, `updated_at` and versions and counts as skipped; a missing day is created with the text byte-equal to what was sent, `created_at = updated_at = now` and no version.
- **AC-2 (Go, store):** with `replace`, a conflicting day holds the imported text, keeps `created_at`, and gains exactly one version holding the old text with `savedAt` equal to the old `updatedAt`; the version previews route lists it.
- **AC-3 (Go, store):** with `merge`, stored `"A\n"` plus imported `"B"` stores `"A\n\nB"` and keeps `"A\n"` as a version; stored text that contains the import is identical; stored `"A"` plus imported `"A\n\nB"` stores `"A\n\nB"`; a joined text over `MaxDayBytes` is listed in `tooLong` and nothing changes for that day.
- **AC-4 (Go, store):** importing the same entries twice (each policy) returns only identical (and skipped for skip) the second time, adds no version and leaves every `updated_at` unchanged.
- **AC-5 (Go, store):** a blank stored day (the whitespace set of ADR 0019) is created with no version and keeps its `created_at`; `updated_at` never moves backwards.
- **AC-6 (Go, store):** Alice's import, under every policy, leaves Bob's row, `updated_at`, versions and counter byte-identical, and Alice's preview does not see Bob's day.
- **AC-7 (Go, store):** with the store's cap lowered, an import that would pass it returns `ErrStorageFull` and leaves rows, versions and `storage_bytes` unchanged; one that fits commits; the counter equals `UserStorageBytes` afterwards, and the import is a write kind in `TestStorageBytesCounterMatchesTheSum`.
- **AC-8 (Go, store):** `PreviewImport` returns the three policy plans, date-sorted conflicts with word counts, `used` and `cap`, and writes nothing; its `bytes` for each policy is at least the counter's real growth when that policy is committed.
- **AC-9 (Go, store):** an import that replaces a day with 20 versions keeps 20, the newest being the replaced text.
- **AC-10 (Go, domain):** `journalimport.Parse` returns each validation message above, wrapped in `ErrInvalidImport`; accepts tomorrow, 5,000 days and a day of exactly `MaxDayBytes`; `daily.SaveBodyBytes` equals the length of `json.Marshal` without HTML escaping for ASCII, quotes, backslashes, control characters, CJK and emoji.
- **AC-11 (Go, route):** `POST /api/import` passes the session user id and the policy to the store; a dry run calls only `PreviewImport`; 400 `invalid_import` carries the parser message; 413 `storage_full` and 503 `busy` come from the store errors; the 31st request in 15 minutes gets 429 `rate_limited` without reading the body or calling the store; a held restore makes an import of the same account wait for the slot; a body over 50 MiB gets 413; the largest importable day saves through `PUT /api/journal/{date}` with `base` and `snapshot`.
- **AC-12 (web, zip):** `readZip` reads stored and deflated entries; lists `../x.md`, `/x.md`, `C:x.md`, a nested zip, an encrypted entry and method 12 with their reasons; skips `__MACOSX/` and `.hidden/` paths silently; stops a deflated entry that inflates past 8 MiB (a zip bomb of a few kilobytes) without reading the rest; refuses a pick past 200 MiB in total; refuses a zip with more than 50,000 entries and one with no central directory; reads a zip64 archive.
- **AC-13 (web, Day One):** a real-shaped export with `richText`, `tags`, `photos` and two entries on one day joins them in creation order with a blank line, removes the `dayone-moment` image and the backslash escapes, ends the day with the fitting tags, lists "Work Life" as a tag Dearo cannot keep, counts the media, and puts `2024-01-01T04:30:00Z` in `America/New_York` on `2023-12-31` and `2024-01-01T05:00:00Z` in the same zone on `2024-01-01`.
- **AC-14 (web, Journey):** a Journey zip of two entry JSON files with HTML text produces Markdown (paragraphs, a line break, bold, italic, a list, a safe link, a heading), drops a `javascript:` link and a `script` element's text, decodes entities, keeps fitting tags, counts photos, and dates `date_journal` in its `timezone`.
- **AC-15 (web, Markdown folder):** a folder with front matter `date:` (quoted and with a time), dates in file names, a jrnl `2024/01/05.txt` path, `.obsidian/` and `.trash/` files, an image, a file with no date, a UTF-16 file and an invalid UTF-8 file gives the right days, skips the hidden folders silently, counts the image and lists the rest with reasons.
- **AC-16 (web, combining):** a day after today is left out as dated after today; a day over `MAX_DAY_BYTES` is left out as too long; batches hold at most 5,000 days and 50 MiB and are oldest first; a Dearo backup's `dailyEntries` become days and its thoughts and wishlist items are counted; `saveBodyBytes` matches `JSON.stringify` byte lengths.
- **AC-17 (web, copy):** the plan, confirm and result sentences follow the counts and the policy, singular and plural.
- **AC-18 (web, legal and docs):** the privacy text holds the import sentence; `docs/codebase/api.md` and `web.md` document `/api/import` and the Import pane.
- **AC-19 (e2e, `apps/web/e2e/import.spec.ts`):** after the fixture restore, a Markdown pick with a conflict on `2026-09-02` and new days shows the preview, Skip keeps "Synthetic journal search marker.", Replace puts the import on the day and its version history lists the old text, a re-import says "Nothing new to import.", a Day One zip shows its source line and media count, the pane fits a phone width, and a routed 413 `storage_full` shows the server message with **Continue import**.

## Risks

- **Large transactions:** 5,000 days in one transaction hold the user's row lock while they write; autosave on another device waits up to 3 s and then retries on `busy`. Set-based statements keep a full batch to a few hundred milliseconds of writes.
- **Memory:** a batch is up to 50 MiB of body plus the stored rows it is compared with (at most the 40 MiB cap) on the server, and up to 200 MiB of decoded text in the browser, which a small phone may not have; the server-wide slot bounds the server to two such requests.
- **Growth estimate:** the preview's `bytes` ignores pruning, so it can say an import does not fit when pruning would have made room; the commit's real check is authoritative.
- **Formats change:** Day One and Journey exports are documented only by open-source importers; unknown fields are ignored and unknown shapes are listed as not a known file.
- **Process-local limit:** a second API process doubles the allowance; acceptable while Dearo runs one API process.

## Decisions (owner may override)

1. Sources, dating, tags, media and the browser-only reading are as the owner decided (Day One `.json`/`.zip`, Journey `.zip`, Markdown and text files, Dearo backups; tags that fit the hashtag rule kept as a last line).
2. Journey `text` without any HTML tag is kept as plain text (older Journey versions stored plain text).
3. A jrnl folder journal's `YYYY/MM/DD.txt` path is read as a date when the file name has none; jrnl's single-file journal is not read.
4. Loose Journey `.json` files (an unzipped export) and a JSON array of Journey entries are read too.
5. Zip64 archives are read, because a Day One export with videos can pass 4 GiB.
6. Caps: 50,000 zip entries, 8 MiB per text file, 200 MiB per JSON file and 200 MiB read per pick.
7. A day must fit one journal save (`daily.MaxDayBytes`, 2 MiB less 1 KiB of JSON), so imported days stay editable.
8. The server accepts dates up to tomorrow in the request's zone, a day of slack for a device clock; the browser leaves out every day after its today.
9. Policy names in the API are `skip`, `merge` and `replace`; the UI says Skip them, Add below and Replace.
10. Add below writes the imported text alone when it already contains the stored text, and does nothing when the stored text contains it, so a re-import never repeats text.
11. Version copies made by an import count toward the cap with no exemption, and a commit that passes the cap writes nothing.
12. The dry run answers for all three policies at once, so the radio needs no new request.
13. All batches are previewed first, then committed one after another after one confirmation; a failed batch stops the import with **Continue import**.
14. NUL characters are removed from imported text rather than leaving the day out.
15. The rate limit is 30 import requests per user per 15 minutes, process-local, shared by dry runs and commits.
16. The import shares the per-account slot and the server-wide large-body slot with restore.
17. Already-written days list at most 100 days in the preview.
