Superseded by docs/superpowers/specs/2026-12-07-journal-import-design.md

# Journal Import Design

## Goal and boundary

**Problem:** Daybook has no way to bring in past writing. The only way to add data is Settings > Restore (`POST /api/restore`). It replaces the whole account and clears version history (`apps/api/internal/postgres/backup.go:129-168`), so it cannot add a Day One journal, a folder of dated notes, or an old Daybook backup to the days a user has already written.

**For:** an invited, signed-in user moving from Day One or from a folder of one-file-per-day Markdown or text notes, or adding the days from an older Daybook backup without replacing the account.

**Base:** branch `feature/journal-version-history` (commit `0d61275`). The design depends on its `journal_versions` table and the `snapshot` save rule. The task plan follows in `docs/superpowers/plans/2026-11-07-journal-import.md`.

**In scope:**
- **Sources.** The browser reads a Day One JSON export, either the `.json` file or the export `.zip`. It reads the `dailyEntries` of a Daybook JSON backup (schema 1 to 4). It also reads `.md`, `.markdown` and `.txt` files chosen one by one, chosen as a folder, or packed in a `.zip`. Each text file is one day, dated by a front-matter `date:` line or by the first `YYYY-MM-DD` in the file name.
- **Preview.** A dry-run call to `POST /api/import` sorts every date into new, identical or already written, and writes nothing. The preview lists which files fed which dates. The user then chooses what happens to days that already have writing: skip them (the default), add the imported text below, or replace (the current text is kept in version history).
- **Commit.** The same route runs once more in one locked transaction. It sorts the dates again, then writes through the existing version rule, so replaced and merged text always lands in `journal_versions`. It refuses an import that would make the account's backup too large to restore.
- **Limits.** At most 5000 days per request; more dates are imported in batches of the oldest 5000. Each day must fit the editor's save body (`PUT /api/journal/{date}`, 2 MiB). The body cap is 50 MiB. Browser-side read caps are listed under Behavior. Previews have a rate limit of 20 per user per 15 minutes and commits 10, and one user can run only one import or restore request at a time.
- **Also covered:** the privacy page and `LEGAL_COPY`, `ConfirmDialog` (its `description` becomes `ReactNode`), `docs/CODEBASE.md`, `test/docs.test.ts`, and Go, web-unit and e2e tests.

**Non-goals:**
- Keeping the source app's timestamps. A new row gets `created_at = updated_at =` import time. An existing row (blank, merged or replaced) keeps its `created_at`, and its `updated_at` becomes the import time, clamped so it never moves backwards (`journal.go:66-68`).
- Photos, audio, video, tags, location, weather, titles, rich text, or Day One's `richText` field. Only text is imported.
- Importing many days from one Markdown file, including Daybook's own Markdown export. Its JSON backup is the import source for Daybook's own days.
- Thoughts and wishlist items, including those in a Daybook backup. They are counted in the preview note and left out.
- Other apps' formats (Journey, Diaro, Evernote, Notion), and the `DD-MM-YYYY`, `YYYYMMDD` or `YYYY_MM_DD` file-name formats.
- Choosing a different action for each day or file, an undo for a whole import (Export backup, then Restore, is the full undo), an import history, or resuming a failed import.
- Uploading a zip to the server, a migration, a new table, or a change to the backup schema (it stays v4).

## Current evidence

- **Write path.** `Store.SaveDailyEntry` (`apps/api/internal/postgres/journal.go:38-110`) begins a transaction, runs `LockBackupUser` and `GetDailyEntry`, and clamps `now` to the old `updated_at`. It copies non-blank, changed old text when the save is due (`snapshot` forces it), runs `InsertJournalVersion` and `PruneJournalVersions` to 20 (`:17`), then the upsert (`apps/api/db/queries/journal.sql:6-12`), which on conflict updates only `content` and `updated_at`. `trimEntry` (`:155-157`) is the blank predicate, an inline closure (`unicode.IsSpace` or U+FEFF), and `timestampString` (`:211`) formats timestamps.
- **Validation helpers.** `apps/api/internal/backup/backup.go`: `exactKeys`, `objectValue`, `array` and `stringValue` (`:273-328`), `maxTextLength = 2*1024*1024` (`:17`), `utf16Length` (`:391`), `trim` (`:399`), and `invalid()`, which wraps `ErrInvalidBackup` (`:19-24`, `:412`). `backup.Parse` does not cap dates at today. `daily.Date` (`apps/api/internal/daily/daily.go`) is the strict YYYY-MM-DD check. Nothing on the write path rejects U+0000, which Postgres `text` refuses.
- **Routes.** `handler.go:14` has `maxBodyBytes = 2 MiB`, which `PUT /api/journal/{date}` uses (`journal_routes.go:139`) for a body of `content`, `base` and `snapshot`. `backup_routes.go:14` (`maxRestoreBodyBytes = 50 MiB`) and `:21-67` serve as the route template. `GET /api/backup` writes through `writeIndentedJSON` (`response.go:40`: two-space indent, HTML escaping on). `readJSONObject` is in `response.go`. `Options` and the `store` interface are in `handler.go:21-39`, `New` is at `:41`, and registration is at `handler.go:82-87`. Eleven test files build `Options`. `postgres` already imports `readmodels` (`postgres/read_models.go:9`), whose `countWords` (`readmodels/readmodels.go:524`) is unexported. `ExportBackup` (`postgres/backup.go:73`) reads through `gen.New(s.db)`.
- **Rate limiter.** `auth.Service.limited(key, max)` (`apps/api/internal/auth/auth.go:169-188`) uses 15-minute windows and is process-local. The service is built in `cmd/api/main.go:58` and handed to `httpapi.Options` at `:69-70`. No product route has a limit.
- **Search.** `SearchJournal` computes `to_tsvector` per row at query time, with `-- shortcut: ... add expression GIN indexes ... if one account's search passes ~200 ms` (`db/queries/read_models.sql:23`). Multi-parameter queries there use `sqlc.arg(...)` throughout.
- **Web.** In `features/settings/settings-page.tsx` the restore card (`:122-131`) uses `selectFile`, `settingsLocked` and `restoring`, the backup link is `<a className="button-link" href="/api/backup">Export backup</a>` (`:124`), and the restore confirm says current data is replaced and version history cleared (`:150`). `ReminderCard({restoring})` (`:120`, `reminder-card.tsx:23`) is the self-contained card pattern. `ConfirmDialog` (`components/confirm-dialog.tsx`, `description: string` at `:8`) handles pending, error and focus return. `useDaybook()` provides `api`, `setStatus` and `setTodayWritten` (`components/app-shell.tsx:45-47`); the nav shows visually hidden ", not written yet" while `todayWritten === false` (`:395`). `localDateString` and `isValidDate` are in `lib/dates.ts:1,11`. Dates are turned into `Date` objects as `new Date(`${date}T12:00:00`)` (`lib/search.ts:36`, `lib/memories.ts:8`). The e2e restore fixture `e2e/fixtures/daybook-backup.json` has text only on `2026-09-02`.
- **Runtime.** `DecompressionStream("deflate-raw")` exists in current browsers and in Node 24, which runs the web unit tests (`tsx --test`, no pinned TZ). `package.json` has no zip library and gets none.
- **Legal.** `apps/web/app/privacy/page.tsx:40-47` ("Your choices"), `LEGAL_UPDATED = "Last updated 7 November 2026"` (`features/legal/legal-page.tsx:5`), and `LEGAL_COPY` (`apps/web/test/landing.test.ts:143`).

## Behavior

**Flow 1: preview.**
1. In Settings > "Import entries", the user picks files with **Choose files** (multiple; `.json`, `.zip`, `.md`, `.markdown`, `.txt`) or a folder with **Choose a folder**. Each pick replaces the selected files, clears the other input, and resets the preview. Picks never add up.
2. `readImportFiles(files)` (`lib/import.ts`) reads each file by its extension, case-insensitive: `.zip` through `readZip` (`lib/zip.ts`), `.json` as Day One or Daybook backup, `.md`/`.markdown`/`.txt` as text files. Any other file is ignored and not listed. A file whose path (`webkitRelativePath`, or the name inside a zip) has a segment starting with `.` or equal to `__MACOSX` is ignored and not listed, so a folder pick skips `.obsidian/`, `.trash/` and `.git/`.
3. `combineByDate` makes one text per date: JSON items first (Day One in `creationDate` order, then Daybook backup entries), then text files in path order, joined with `"\n\n"`. Blank results are dropped. Dates after `localDateString()` are left out as "Dated after today", and a day over the save-body cap (below) as "Too long for one day".
4. Nothing is sent when no dated entry remains. The card shows "No dated entries found in these files." and the not-imported list.
5. Otherwise `nextBatch` takes the oldest dates, up to 5000 dates and a request body of at most 50 MiB. The card POSTs `{entries, policy, dryRun: true}` for that batch and shows the counts, the imported-files list, the already-written days, the not-imported list, the left-out note and the policy radios.
6. Changing the radio recomputes the counts in the browser with `importSummary(preview, policy)`. Nothing is uploaded again.

**Flow 2: commit.**
1. **Import entries** opens `ConfirmDialog`.
2. On confirm the card POSTs the same batch with `dryRun: false` and the chosen policy.
3. The server sorts every date again under `LockBackupUser`, so the result can differ from the preview if a tab saved in between, and writes in one transaction.
4. `setStatus(message, "success")` reports the actual result (wording under UI > Done). When today's date was in the batch and the day was created, merged or replaced, `setTodayWritten(true)` runs.
5. When dates remain after this batch, the card shows "{r} more days to import." and a **Continue import** button, which runs Flow 1 step 5 on the remaining dates, and focus moves to that button. Otherwise the card resets and focus moves to **Choose files**.
6. A failed commit (including 429) shows its message inside the dialog. Closing the dialog keeps the preview, so the user can confirm again later.

**Server classification.** Each date is compared against the stored row by `trimEntry`. Created and replaced dates store the content exactly as sent; merged dates store the merged text below.
- **No row, or blank existing text** gives `created`: a plain write, with no version because the old text is blank.
- **`trimEntry(existing) == trimEntry(imported)`** gives `identical`, and nothing is written.
- **Anything else is a conflict:**
  - **`skip`** gives `skipped`, and nothing is written.
  - **`merge`:**
    - When `strings.Contains(trimEntry(existing), trimEntry(imported))` the result is `identical` and nothing is written (the preview flags it `contained`).
    - When `strings.Contains(trimEntry(imported), trimEntry(existing))` the imported text is written as sent and the date is `merged`; the old text goes to `journal_versions`. This keeps a re-import of a longer entry from repeating the existing text.
    - Otherwise the merged text is `strings.TrimRightFunc(existing, blankRune) + "\n\n" + trimEntry(imported)`. When it fails `daily.FitsSaveBody`, the date goes to `tooLarge` and is not written. Otherwise the date is `merged`.
  - **`replace`** gives `replaced`, written with the imported text.
- **`blankRune(r rune) bool`** (`unicode.IsSpace(r) || r == 0xFEFF`) is extracted from `trimEntry`'s closure in `postgres/journal.go`; `trimEntry` and the merge both use it.
- **Writes.** Created, merged and replaced dates are written through `saveDailyEntryTx(..., base=nil, snapshot=true, now)`. Replaced and merged text is therefore always copied to `journal_versions`, and pruned to 20 per day.
- **Account size.** After the writes and before commit, `ImportDailyEntries` builds the account's export inside the transaction and encodes it exactly as `GET /api/backup` does (two-space indent, HTML escaping on) into a counting writer. Over `postgres.MaxBackupExportBytes` (49 MiB, 1 MiB under the 50 MiB restore cap) it rolls back and returns `ErrImportTooLarge`. So the user's backup can always be restored.

**Save-body cap.** A day must stay editable, so every imported or merged text must fit a `PUT /api/journal/{date}` body. `daily.SaveBodyBytes(content)` is the UTF-8 size of `content` as a JSON string: UTF-8 bytes, plus 2 for the quotes, plus 1 for each `"`, `\`, `\n`, `\r`, `\t`, `\b`, `\f`, plus 5 for each other character below U+0020. `daily.FitsSaveBody(content)` is `SaveBodyBytes(content) <= daily.MaxDayBytes`, where `MaxDayBytes = 2*1024*1024 - 1024` leaves room for the other keys and `base`. The web copy, `saveBodyBytes` in `lib/import.ts`, counts the same way (it matches `JSON.stringify` without HTML escaping). The cap also keeps every day under `maxTextLength` in UTF-16 units, because no character takes fewer UTF-8 bytes than UTF-16 units.

**Day One** (`parseDayOne`):
- **Recognising the export.** A JSON object with an `entries` array. Each entry needs a string `creationDate` (ISO UTC) and may have `text` and `timeZone`.
- **Dating.** The local date is `creationDate` formatted with `Intl.DateTimeFormat("en-CA", {timeZone, year:"numeric", month:"2-digit", day:"2-digit"}).formatToParts`. When the zone is missing or invalid (a `RangeError`), the device zone is used.
- **Cleaning the text.** `![…](dayone-moment:…)` references are stripped, CommonMark backslash escapes (`\.` becomes `.`, `\\` becomes `\`) are removed, and CRLF becomes LF.
- **Counted, not imported.** An entry with `photos`, `videos`, `audios`, `pdfAttachments`, `tags` or `location` counts toward the note: "Only text is imported. N Day One entries had photos, tags or other details that were left out."
- **Entry reasons.** An entry with a bad `creationDate` is listed as "Entry with no valid date". An entry whose text contains U+0000 is listed as "Contains a NUL character".

**Daybook backup** (`parseDaybookBackup`):
- **Recognising it.** A JSON object with an integer `schemaVersion` from 1 to 4 and a `dailyEntries` array.
- **Entries.** Each item with a string `date` that passes `isValidDate` and a string `content` becomes an entry as is. Other items are listed as "Entry with no valid date"; content with U+0000 as "Contains a NUL character".
- **Counted, not imported.** "Only journal days are imported from a Daybook backup. N thoughts and M wishlist items were left out." (shown when N + M > 0).
- **Any other JSON** is listed as "Not a Day One export or Daybook backup".

**Text files** (`parseTextFile`):
- **Decoding.** `TextDecoder("utf-8", {fatal: true})`. A failure, or a decoded U+0000 (a UTF-16 file without a BOM decodes as NUL-filled "UTF-8"), is listed as "Not UTF-8 text". A leading U+FEFF is stripped and CRLF becomes LF.
- **Front matter.** Only when the file starts with `---\n` **and** a later line is exactly `---` or `...`, the lines up to and including that line are front matter and are removed. Without a closing line there is no front matter and the whole file is body text. Within the block, the first `date:` line, quotes stripped, gives the date when its first 10 characters pass `isValidDate`. A block without a valid date is still removed, and the date then comes from the file name. A block with keys other than `date` counts toward the note: "N files had front-matter fields other than date that were left out."
- **File name.** Otherwise the date comes from the first `\d{4}-\d{2}-\d{2}` in the basename that passes `isValidDate`.
- **No date.** Otherwise the file is listed as "No date found".

**Zip reader** (`readZip`, pure, using `Blob.slice`):
- **Finding the central directory.** It finds the end-of-central-directory signature in the last 65,557 bytes.
- **Archives it refuses** (pick-level): zip64 (a `0xFFFF`/`0xFFFFFFFF` field or a zip64 locator): "Zip64 archives are not supported."; multi-disk: "This zip is split into parts."; a central directory over 16 MiB: "This zip has too many files."; any entry with flag bit 0: "Encrypted zips are not supported."; an entry inflating past its declared size: "This zip is damaged."
- **Entries it skips silently:** names ending in `/`, and the hidden and `__MACOSX` paths of Flow 1 step 2.
- **Entries it lists as not imported:** "Unsafe path" for a `..` segment, a leading `/`, a `\` or a drive letter; "Archives inside archives are not read" for nested `.zip`; "Unsupported compression" for a method other than 0 (stored) or 8 (deflate); and the size caps below.
- **Media.** Only `.json`, `.md`, `.markdown` and `.txt` entries are read, so media is never read and does not count toward any limit.
- **Inflating.** It reads the local header, then inflates through `DecompressionStream("deflate-raw")` with a running byte count, and cancels the stream past the declared size, past the per-file cap, or past the total cap. CRCs are not checked; strict UTF-8 decoding and `JSON.parse` catch corrupt text.

**Browser limits** (constants in `lib/import.ts`). There is no cap on the number of files; only read bytes and dates count.

| Cap | Kind | Message |
|---|---|---|
| A `.md`/`.markdown`/`.txt` over 8 MiB (by `File.size`, or inflated) | per file | `path: Larger than 8 MiB` |
| A `.json` over 200 MiB (by `File.size`, or inflated) | per file | `path: This export file is larger than 200 MiB` |
| Over 200 MiB read in total (decoded `.json` and text together) | pick-level, nothing sent | "These files hold more than 200 MiB of text. Choose fewer files." |
| Over 5000 dates, or a body over 50 MiB | batches | the oldest dates go first; see Flow 1 step 5 and Flow 2 step 5 |

`.json` files count toward the total but not the 8 MiB cap. A batch always fits the 50 MiB body because one day is under 2 MiB.

**Shapes** (`lib/import.ts`, `lib/zip.ts`):
- `readZip(blob: Blob, name: string): Promise<{ files: { path: string; bytes: Uint8Array }[]; skipped: NotImported[] }>`. It throws `Error(message)` for a pick-level refusal. `path` is `"{zip name}/{entry name}"`.
- `NotImported = { label: string; reason: string }`, shown as `label: reason`. The label is the file path for file reasons, `"{path} entry {n}"` (1-based) for a Day One or Daybook backup entry, and the date (`2024-01-05`) for date reasons ("Dated after today", "Too long for one day").
- `ImportItem = { date: string; content: string; source: string }`, where `source` is the file path.
- `readImportFiles(files: File[]): Promise<{ items: ImportItem[]; skipped: NotImported[]; notes: string[]; sources: { path: string; dates: string[] }[] }>`. It throws `Error(message)` for a pick-level refusal.
- `parseDayOne(json: unknown, path: string)` and `parseDaybookBackup(json: unknown, path: string)` return `{ items: ImportItem[]; skipped: NotImported[]; leftOut: number } | null` (`null` when the JSON is not that format). `parseTextFile(path: string, bytes: Uint8Array): { item: ImportItem | null; skipped: NotImported | null; extraFrontMatter: boolean }`.
- `combineByDate(items: ImportItem[], today: string): { entries: ImportEntry[]; skipped: NotImported[] }`.
- `nextBatch(entries: ImportEntry[]): { batch: ImportEntry[]; rest: ImportEntry[] }`, oldest first.
- `importSummary(preview: ImportPreview, policy: ImportPolicy): ImportResult` and `canImport(summary: ImportResult): boolean` (created + merged + replaced > 0).
- `saveBodyBytes(content: string): number` and `formatDay(date: string): string`, which returns `new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {dateStyle: "medium"})`.

**Edge cases:**
- **Empty.** A text that is blank after combining is dropped, and the server also rejects blank content. A preview with nothing to write (`canImport` false under the chosen policy) shows "Nothing new to import." and keeps **Import entries** disabled.
- **Duplicates.** Several items for one date are joined in the browser, so a request never repeats a date. The server rejects a repeated date with 400. Re-importing the same files is a no-op: every date is identical, or contained when merging. A replace with equal text is identical.
- **Long text.** `daily.FitsSaveBody` is applied in the browser, in `ParseImport` and to the merged text, so an imported day can always be saved again from the editor.
- **NUL characters.** Rejected in the browser (listed per file or entry) and in `ParseImport` (400), so a commit never fails on a Postgres `text` write.
- **Dates and time zones.** Day One days use the entry's own zone. The browser leaves out dates after the device's today. The server allows up to `options.Today()` + 1 day (`Today` is Asia/Taipei), so a device up to UTC+14 is never rejected. Days are displayed with `formatDay`, so a date never shows as the day before west of UTC.
- **Deleted items.** A day that was cleared to blank counts as empty and gets a plain write. Deleted history, or a restore between preview and commit, changes only the commit's fresh classification.
- **Concurrent tabs.** The import moves `updated_at` for every day it writes. An open tab on such a day sends a stale `base` on its next save. That save copies the imported text into history and shows the other-device note with "Load the other text". A local draft for that day shows the existing conflict notice when it is loaded again. Drafts are not removed, so nothing typed on a device is lost. Each save waits on the user lock while a commit runs.
- **Overlap with restore.** Import controls are disabled while `settingsLocked` or `restoring`. Restore controls are disabled while an import request is in flight (`importing` lifted to `SettingsPage`). The server's in-flight guard enforces the same across tabs.

## Data model

- **No migration.** The latest migration stays `000009`, and the design adds no table or column. Imported days are ordinary `daily_entries` rows (PK `(user_id, date)`). Kept text uses the existing `journal_versions` table, still capped at 20 per day by `PruneJournalVersions`. One import adds at most one version per day.
- **New query** in `apps/api/db/queries/journal.sql`. Regenerate `internal/postgres/gen`.
  ```sql
  -- name: ListDailyEntriesByDates :many
  SELECT date, content, created_at, updated_at FROM daily_entries
  WHERE user_id = sqlc.arg(user_id) AND date = ANY(sqlc.arg(dates)::date[]);
  ```
- **Store refactor** (`postgres/journal.go`, `postgres/backup.go`):
  - The body of `SaveDailyEntry` after `GetDailyEntry` moves into `saveDailyEntryTx(ctx, q *gen.Queries, userID int64, day pgtype.Date, old *gen.GetDailyEntryRow, content string, base *string, snapshot bool, now time.Time) (gen.SaveDailyEntryRow, bool, bool, error)`. It holds the clamp, the copy, the prune and the upsert, and returns the row, `copied` and `other`. The behaviour of `SaveDailyEntry` does not change.
  - `blankRune` is extracted as described under Server classification.
  - The body of `ExportBackup` moves into `exportBackup(ctx, q *gen.Queries, userID int64, now time.Time)`, so the import can build the export inside its transaction. The behaviour of `ExportBackup` does not change.
  - A new file, `postgres/import.go`, holds `PreviewImport(ctx, userID, entries []ImportEntry) (ImportPreview, error)`. It reads through `gen.New(s.db)`, takes no lock and writes nothing.
  - It also holds `ImportDailyEntries(ctx, userID, entries []ImportEntry, policy string, now time.Time) (ImportResult, error)`. That method uses `transactionStarter`, `LockBackupUser`, then `ListDailyEntriesByDates`, then the classifier, then `saveDailyEntryTx` for each write, then the account-size check, then one commit. It returns `errTransactionsUnavailable` when the database cannot start a transaction, and `ErrImportTooLarge` from the size check. `MaxBackupExportBytes` is a package `var` so a test can lower it.
  - Both methods call one `classifyImport` function.
- **Shared helpers.** `utf16Length` moves from `backup` to `daily.UTF16Length`, used by `backup` and `postgres`. `daily.SaveBodyBytes`, `daily.FitsSaveBody` and `daily.MaxDayBytes` are new. `readmodels.countWords` is exported as `CountWords` and its callers are updated.
- **Tenant scoping.** Every statement filters `user_id = sqlc.arg(user_id)` (or `$1` in existing queries), the session user from `auth.UserID`. The request carries no user, entry or version id.
- **Backup format.** No change. Imported days export as plain v4 `dailyEntries` `{date, content, createdAt, updatedAt}`. Versions stay excluded and a restore still clears them. `backup.Parse` is untouched.
- **Search.** No index is added. An import can take one account to 5000 days in one step, so verification times `GET /api/search` at that size (see Verification).

## API contract

**`POST /api/import`** (authenticated through `auth.Service.Middleware`, which also checks for the exact `Origin`; the route is on the `protected` mux)
- **Order of checks.** The handler takes the user from `auth.UserID`. **Before** reading the body it checks the limit. The body's `dryRun` is not known yet, so the URL tells the two apart: the browser calls `POST /api/import?dryRun=1` for a preview and `POST /api/import` for a commit. A preview checks `options.Limit("import:"+id, 20)`, a commit `options.Limit("import-commit:"+id, 10)`. It then takes the in-flight guard, then runs `readJSONObject(request, maxRestoreBodyBytes)`, then `backup.ParseImport(object, options.Today())`, which also requires the body's `dryRun` to match the URL, then `PreviewImport` or `ImportDailyEntries(..., options.Now())`.
- **In-flight guard.** A process-local `sync.Map` keyed by user id is shared by `/api/import` and `/api/restore`. A request that finds the key taken returns 429 `busy`, "Another import or restore is still running.", without reading the body. The key is released when the handler returns.
- **Request:** `{"entries":[{"date":"2024-01-05","content":"Walked to the harbour."}],"policy":"skip","dryRun":true}`. The keys are exactly these three. `policy` is required on every call and must be `"skip"`, `"merge"` or `"replace"`; a dry run ignores it. `dryRun` must be a boolean. Each entry has exactly the keys `date` and `content`.
- **Validation** (`backup/import.go`, errors through `invalid()`), one message per case:

| Case | Message |
|---|---|
| Top-level keys not exactly `entries`, `policy`, `dryRun` | "Import must have entries, policy and dryRun." |
| `policy` not one of the three strings (including non-string) | "Import policy must be skip, merge or replace." |
| `dryRun` not a boolean, or not matching the URL | "Import dryRun must be true or false." |
| `entries` not an array, or 0 or over 5000 items (`maxImportEntries`) | "Import must have 1 to 5000 entries." |
| An entry that is not an object, has keys other than exactly `date` and `content`, or a non-string `date` or `content` | "Import contains an invalid entry." |
| A `date` string failing `daily.Date` | "Import contains an invalid date." |
| A date after today + 1 | "Import contains a date after tomorrow." |
| A repeated date | "Import contains duplicate dates." |
| Content blank by `trim` | "Import contains an entry with no text." |
| Content with U+0000 | "Import contains text with a NUL character." |
| Content failing `daily.FitsSaveBody` | "Import contains a day over the 2 MiB text limit." |

- **200 for a dry run:** `{"created":312,"identical":4,"conflicts":[{"date":"2024-01-05","existingWords":120,"importedWords":80,"contained":false,"mergeTooLarge":false}]}`. `conflicts` is sorted by date and is never null. `mergeTooLarge` is true only when the merge would build joined text that fails `FitsSaveBody` (never when either text contains the other).
- **200 for a commit:** `{"created":312,"identical":4,"merged":0,"replaced":0,"skipped":9,"tooLarge":[]}`. `tooLarge` lists dates and is never null.
- **Errors**, all as `{"error":{"code","message"}}`:
  - 400 `invalid_import` with the parser message above.
  - 400 `import_too_large`, "This import would make your backup too large to restore. Import fewer days." (from `ErrImportTooLarge`; nothing is written).
  - 400 `invalid_json` / `invalid_content_type`, 413 `request_too_large`.
  - 401 `UNAUTHENTICATED`, 403 `FORBIDDEN_ORIGIN`.
  - 429 `rate_limited`, "Try again later.", and 429 `busy` as above.
  - 500 `storage_error`.
- **Go plumbing:**
  - `httpapi.Options` gains `Limit func(key string, max int) bool`. It is required: `New` panics with "httpapi: Options.Limit is required" when it is nil, so production cannot lose the limit silently. The eleven test constructors pass `Limit: noLimit`, a test helper returning false.
  - `auth.Service` gains `func (s *Service) Limited(key string, max int) bool { return s.limited(key, max) }`, and `main.go` passes `Limit: accounts.Limited`.
  - `importStore` (with `PreviewImport` and `ImportDailyEntries`) joins the `store` interface, and `fakeSettingsStore` gets stubs.
  - The types are `postgres.ImportEntry{Date, Content}`, `ImportPreview{Created, Identical int; Conflicts []ImportConflict}`, `ImportConflict{Date string; ExistingWords, ImportedWords int; Contained, MergeTooLarge bool}` and `ImportResult{Created, Identical, Merged, Replaced, Skipped int; TooLarge []string}`, with camelCase JSON tags.
- **TypeScript** (`apps/web/lib/types.ts`): `ImportPolicy = "skip" | "merge" | "replace"`, `ImportEntry = { date: string; content: string }`, `ImportConflict = { date: string; existingWords: number; importedWords: number; contained: boolean; mergeTooLarge: boolean }`, `ImportPreview = { created: number; identical: number; conflicts: ImportConflict[] }`, and `ImportResult = { created: number; identical: number; merged: number; replaced: number; skipped: number; tooLarge: string[] }`.
- **Shortcut comments in the handler:**
  - `// shortcut: one transaction holds the user lock for up to 5000 days and re-encodes the export for the size check; chunk before opening sign-up beyond the invite list`.
  - `// shortcut: reads up to 50 MiB into memory with no read timeout, and the limiter and in-flight guard are process-local; revisit before opening sign-up or running more than one API process`.

## UI

**`ImportCard({ disabled, onBusy })`** (`features/settings/import-card.tsx`) renders right after "Backup and restore". `SettingsPage` passes `disabled={settingsLocked || restoring}` and `onBusy={setImporting}`. The restore input and button also check `importing`.

**Structure.** The card is `<section className="settings-card" aria-labelledby="import-heading">` with `<h2 id="import-heading">Import entries</h2>`, followed by this text: "Bring in past entries from a Day One export (.json or .zip), a Daybook backup, or Markdown or text files, one file per day. The date comes from a `date:` line at the top of the file or from YYYY-MM-DD in its name. Nothing is saved until you confirm." It holds a `.backup-controls` block with:
- `<label htmlFor="import-files">Choose files</label><input id="import-files" type="file" multiple accept=".json,.zip,.md,.markdown,.txt">`;
- `<label htmlFor="import-folder">Choose a folder</label><input id="import-folder" type="file" webkitdirectory="">`.

A pick on either input replaces the selection, clears the other input's value and resets the preview.

**States:**
- **Reading:** `<p role="status">Reading files…</p>`, then `Checking your journal…` while the dry run runs.
- **Nothing found:** `<div role="alert"><p>No dated entries found in these files.</p></div>`, plus the not-imported list.
- **Read error:** for a pick-level refusal, `<div role="alert"><p>{message}</p></div>`. Picking again is the retry.
- **Preview error:** for a network failure, 429 or 400, `<div role="alert"><p>{error.message}</p><button type="button">Retry import</button></div>`. Retry re-sends the same body.
- **Preview ready:**
  - **Counts.** `<p aria-live="polite">`, built from `importSummary`. Under skip: "312 new days, 4 identical, 9 already written will be skipped." Under merge: "… 7 will get the imported text added below, 2 already include it, 0 are too long to add." Under replace: "… 9 will be replaced." "day"/"days" follows the count (1 is singular). When dates remain after this batch, it adds " This import holds the oldest {b} of {t} days; the rest follow after you confirm."
  - **Imported files.** `<details><summary>{k} files will be imported</summary><ul>`, one `<li>` per source in path order: `path → 2024-01-05` for a text file, `path → 37 entries` for a JSON file.
  - **Days list.** When there are conflicts, `<details><summary>9 days already have writing</summary><ul>`, with one `<li>` per day: `<time dateTime={date}>{formatDay(date)}</time>`, then ": yours 120 words, imported 80 words", plus " (already included)" or " (too long to add)".
  - **Not imported.** `<details><summary>3 files were not imported</summary>`, with `label: reason` items, and the left-out notes.
  - **Policy.** Only when there are conflicts: `<fieldset><legend>Days that already have writing</legend>` with the radios "Skip them" (checked by default), "Add the imported text below" and "Replace (current text kept in version history)".
  - **Button.** `<button className="primary">Import entries</button>`, disabled when `canImport` is false.
- **Confirm.** `ConfirmDialog` uses the title "Please confirm" and `confirmLabel="Import entries"`. `n` is created + merged + replaced from `importSummary`. Its description is: "Import into {n} days? {counts sentence} Text that is replaced or added to stays in that day's version history (up to 20 per day), which is not included in backups." When the policy is merge or replace and merged + replaced > 0, it adds: "To undo the whole import later, " + `<a className="button-link" href="/api/backup">Export backup</a>` + " first." `ConfirmDialog`'s `description` prop widens from `string` to `ReactNode`; its other callers are unchanged. A failed commit shows inside the dialog through ConfirmDialog's role=alert.
- **Done.** `setStatus(message, "success")` with `message` built from the commit's `ImportResult`: "Imported {created} new days", then ", {merged} added to", ", {replaced} replaced", ", {skipped} skipped", ", {identical} identical" for each non-zero count in that order, then ".". "day"/"days" follows `created`. Examples: "Imported 1 new day, 1 skipped." and "Imported 312 new days, 9 replaced, 4 identical." When `tooLarge` is non-empty it adds " 2 days were too long to add to: 2024-01-02, 2024-03-04." Then Flow 2 step 5: both inputs are cleared and focus moves to `#import-files` in `requestAnimationFrame`, or to **Continue import** when dates remain.

**Accessibility.** Both file inputs are native and labelled, and work from the keyboard. Counts are announced politely, and errors use `role="alert"` with a named "Retry import". The radio group has a legend, and `<details>` is native. Nothing moves focus except the reset after a commit. Every control is disabled while `disabled` is set or an import request is in flight. The card uses the existing `.backup-controls` grid, so it fits at 390 px. Long paths wrap with `overflow-wrap: anywhere` on the lists, which is one CSS rule.

## Security and privacy

- **Tenant isolation.** The user id comes only from `auth.UserID`. Both store methods filter every statement by that `user_id`, and the commit holds that user's `LockBackupUser` row lock. The request carries no ids, and the response carries only the caller's dates and word counts.
- **Auth and origin.** The route sits behind `Middleware`, so it needs a verified session and, because it is a POST, the exact `Origin`. The invite gate (`DAYBOOK_SIGNUP_ALLOWLIST`) stays registration-only, so every invited account can import, and nobody else can.
- **Trust boundary.** The browser checks are a convenience. Go re-validates the keys, dates, duplicates, blanks, NUL characters, the save-body cap per day, the 5000 entries and the 50 MiB body, sorts the dates again under the lock, and checks the account's export size before commit.
- **Abuse.** Previews are limited to 20 and commits to 10 per user per 15 minutes, checked before the body is read. The in-flight guard keeps each user to one import or restore body in memory at a time. Abuse is bounded by invite-only sign-up, and both `shortcut:` notes are listed in Open questions.
- **Archives.** Zip archives are never sent and never written to disk. Names are only displayed, as text escaped by React. A zip bomb is bounded by streaming counts, not by declared sizes.
- **What could leak.** Only `{date, content}` leaves the browser. File names, the not-imported list, Day One metadata (location, weather, tags) and media stay on the device. Hidden folders (`.trash/`, `.obsidian/`) are never read. The dry run sends the text of dated files before the user sees the imported-files list, but stores nothing. Imported text is stored like any entry, appears in search, memories and exports, and may contain other people's information. Text it replaces stays in version history until it is pruned, its history is deleted, the day is restored over, or the account is deleted.
- **Privacy page.** "Your choices" gains: "Import entries from Day One, a Daybook backup, Markdown or text files. Files are read in your browser and only the dated text is sent." `LEGAL_COPY` gains the same sentence. `LEGAL_UPDATED` is already "Last updated 7 November 2026". If the change ships on a later day, the date is bumped and `LEGAL_COPY` with it.

## Acceptance criteria

- **AC-1 (go):** Alice and Bob both have text on 2026-09-01. Alice's `ImportDailyEntries` with `replace` changes only Alice's row and versions. Bob's row, `updated_at` and versions are byte-identical afterwards, and Bob's `PreviewImport` reports that date as a conflict with his own word count.
- **AC-2 (go):** With `skip`, a conflicting day keeps its content and `updated_at`, gets no version, and counts in `skipped`. A missing date is created with content byte-equal to the sent string (including leading and trailing whitespace), `created_at == updated_at == now`, has no version, and counts in `created`.
- **AC-3 (go):** With `replace`, a conflicting day holds the imported text byte-equal to the sent string, keeps its `created_at`, and gets exactly one new version. That version holds the old text, with `savedAt` equal to the old `updatedAt`, and `replaced` is 1.
- **AC-4 (go):** With `merge`, existing `"A\n"` plus imported `"B"` stores `"A\n\nB"` and keeps `"A\n"` as a version. Running the same merge again returns `identical: 1`, adds no version and leaves `updated_at` unchanged. Imported text already contained in the existing text is identical. Existing `"A"` plus imported `"A\n\nB"` stores `"A\n\nB"`, keeps `"A"` as a version and counts in `merged`; running it again returns `identical: 1`.
- **AC-5 (go):** A merge whose joined text fails `daily.FitsSaveBody` returns the date in `tooLarge`, and the row and its versions are unchanged. This includes an existing CJK day of 400,000 characters plus imported CJK text of 400,000 characters (under the UTF-16 cap, over 2 MiB of UTF-8). A table test of `daily.SaveBodyBytes` matches `len` of `json.Marshal` with HTML escaping off for ASCII, quotes, backslashes, newlines, a control character and CJK.
- **AC-6 (go):** An existing day made only of the whitespace set at `journal_test.go:40`, ending in U+FEFF, is `created` with no version, keeps its original `created_at`, and has `updated_at == now`. Imported text that is equal to the existing text after `trimEntry` is `identical`, and nothing is written. `trimEntry` and the merge both use `blankRune`.
- **AC-7 (go):** `PreviewImport` returns `created`, `identical` and date-sorted `conflicts` with `existingWords`, `importedWords`, `contained` and `mergeTooLarge`. Afterwards the user's row count, every `updated_at` and the version count are unchanged.
- **AC-8 (go):** All existing `SaveDailyEntry` version tests and `ExportBackup` tests pass unchanged after the `saveDailyEntryTx` and `exportBackup` extractions.
- **AC-9 (go):** `ParseImport` returns, for each row of the Validation table, that row's exact message with `errors.Is(err, ErrInvalidBackup)`. The cases are: wrong top-level keys; policy `"overwrite"` and policy `1`; `dryRun: "yes"`; `entries: {}`; 0 entries; 5001 entries; an entry with an extra key; `date: 20240105`; `content: 5`; `2023-02-30`; today + 2; a repeated date; content that is only whitespace and U+FEFF; content `"a\u0000b"`; and ASCII content of `daily.MaxDayBytes - 1` bytes. It accepts today + 1, content of `daily.MaxDayBytes - 2` ASCII bytes, and 5000 valid entries.
- **AC-10 (go):** `POST /api/import` returns 403 with no `Origin` and 401 without a session; 413 for a body over 50 MiB; 400 `invalid_import` with the parser message; 400 `import_too_large` when the store returns `ErrImportTooLarge`. With a stub `Limit` returning true, `POST /api/import?dryRun=1` with an invalid body and an oversized body both return 429 `rate_limited` (not 400 or 413), the stub is called with `("import:<id>", 20)`, and the store is not called; a commit calls it with `("import-commit:<id>", 10)`. While a stub store blocks one import for a user, a second import or restore for that user returns 429 `busy` and a request from another user succeeds. `dryRun: true` calls `PreviewImport` and `dryRun: false` calls `ImportDailyEntries`, each with the session user id. Empty `conflicts` and `tooLarge` encode as `[]`. `New(Options{Limit: nil, ...})` panics with "httpapi: Options.Limit is required".
- **AC-11 (go):** Import a day dated `Today()` + 1 and a day of `daily.MaxDayBytes - 2` ASCII bytes. `ExportBackup`, encode it as `writeIndentedJSON` does, `backup.Parse` it, and `RestoreBackup` into a fresh user; that user's `dailyEntries` equal the first export byte for byte, including `createdAt` and `updatedAt`. With `MaxBackupExportBytes` lowered to just above the account's current export size, an import that would push the export past it returns `ErrImportTooLarge` and leaves rows and versions unchanged; an import that keeps the export under the limit commits, and its export passes `POST /api/restore` through the handler with the limit at 50 MiB.
- **AC-12 (web-unit):** `readZip` (`test/zip.test.ts`, fixtures built with `node:zlib` `deflateRawSync`) reads stored and deflated entries; returns `../x.md`, `/x.md` and `a.zip` in `skipped` with their reasons; leaves `__MACOSX/x.md`, `.hidden.md` and `dir/` out of both `files` and `skipped`; ignores 6000 `.jpg` entries; lists an entry inflating past 8 MiB as `"{zip}/big.md": "Larger than 8 MiB"`; throws "This zip is damaged." for an entry inflating past its declared size; and throws the Behavior messages for a zip64 end record and an encrypted-flag entry. `readImportFiles` given `File`s with `webkitRelativePath` `vault/.trash/2024-01-05.md` and `vault/.obsidian/app.json` returns no items and no skipped entries for them; given a loose 9 MiB `.md` it lists "Larger than 8 MiB"; given files over 200 MiB in total it throws "These files hold more than 200 MiB of text. Choose fewer files."
- **AC-13 (web-unit):** `parseDayOne` (`test/import.test.ts`) maps `2024-01-01T02:30:00Z` in `America/New_York` to `2023-12-31`, and maps `2024-06-15T12:00:00Z` with `Mars/Base` to `2024-06-15` (the same date in every zone, so the device-zone fallback is deterministic); strips `![](dayone-moment://abc)`; turns `\.` into `.`; joins two same-day entries in time order with `"\n\n"`; counts entries with `photos` or `tags` in the note; and lists an entry with text `"a\u0000"` as "Contains a NUL character". `parseDaybookBackup` turns a v4 backup's `dailyEntries` into items with the same dates and content and counts its thoughts and wishlist items in the note. Other JSON gives "Not a Day One export or Daybook backup".
- **AC-14 (web-unit):** `parseTextFile` and `combineByDate`: front matter `date: "2024-02-03T10:00"` gives `2024-02-03` and the block is removed; `journal 2024-02-04 notes.md` gives `2024-02-04`; `2024-02-05.md` starting `---\nbody` with no closing line keeps the whole text, `---` included, dated `2024-02-05`; `2024-02-06.md` with front matter `title: x` and no date is dated `2024-02-06`, the block is removed and `extraFrontMatter` is true; `2024-02-30.md` and `notes.md` give "No date found"; invalid UTF-8 and UTF-16LE bytes without a BOM both give "Not UTF-8 text"; a BOM is stripped and CRLF becomes LF; two files for one date join in path order; a blank result is dropped; tomorrow is left out with label = the date and "Dated after today"; a day over `MAX_DAY_BYTES` is left out as "Too long for one day".
- **AC-15 (web-unit):** `importSummary(preview, policy)` returns the exact `ImportResult` counts for skip, merge (contained counts as identical, `mergeTooLarge` as tooLarge) and replace, and `canImport` is false when created + merged + replaced is 0. `nextBatch` given 7300 dates returns the oldest 5000 and the rest; given entries whose body would pass 50 MiB it cuts before the entry that crosses it. `saveBodyBytes` matches the table in AC-5. `formatDay("2026-09-02")` under `TZ=America/Los_Angeles` contains "2".
- **AC-16 (web-unit):** `test/docs.test.ts` requires `/api/import` in `docs/CODEBASE.md`. `test/landing.test.ts` `LEGAL_COPY` contains the new "Your choices" sentence.
- **AC-17 (e2e, `timezoneId: "America/Los_Angeles"`):** After the fixture restore, choosing buffers `2026-09-02.md` ("Synthetic imported text") and `2026-09-03.md` ("Synthetic imported day") shows "1 new day, 0 identical, 1 already written will be skipped.", the imported-files list shows `2026-09-02.md → 2026-09-02`, and the days list shows a `<time dateTime="2026-09-02">` whose text is "Sep 2, 2026". Confirming with the default shows status "Imported 1 new day, 1 skipped." `/journal/2026-09-02` still shows "Synthetic journal search marker.", and `/journal/2026-09-03` shows "Synthetic imported day". After the commit `document.activeElement.id` is `import-files`.
- **AC-18 (e2e):** The same pick with "Replace (current text kept in version history)" shows the "Export backup" link in the confirm dialog, then status "Imported 1 new day, 1 replaced." It puts "Synthetic imported text" on `/journal/2026-09-02`, and its Version history lists "Synthetic journal search marker.".
- **AC-19 (e2e):** When the dry-run POST is routed to a 429, the card shows "Try again later." with a "Retry import" button, and Retry sends the request again. At 390 px the preview card passes `fits(page, …)`.
- **AC-20 (e2e):** After AC-17's commit, picking the same two files again shows "Nothing new to import.", **Import entries** is disabled, and no request to `POST /api/import` without `dryRun=1` is sent.
- **AC-21 (e2e):** Picking two files, then picking only `2026-09-03.md`, shows counts for that one file only. While the dry-run request is held by a route handler, the restore file input and button are disabled. Importing a file dated today on an account with no entry for today removes ", not written yet" from the nav.

## Alternatives considered

- **Data-first: a `journal_imports` table and migration `000010`, a database-backed limiter, and keeping source timestamps.** It needs a second insert path next to the version helper and a rollback-unsafe down, for an unrequested "last import" line.
- **User-first: an `/import` page with a choice per row, chunked commits and a progress screen.** It is the largest UI diff for a one-time task, chunks allow partial imports, and its default ("add below mine") changes existing days unless the user opts out.
- **A preview built in the browser from `GET /api/backup`.** It downloads the whole account and copies the trim, identical and contains rules into TypeScript, where they can drift from the commit.
- **A loop of `PUT /api/journal/{date}` with `snapshot`.** It makes up to 5000 requests, is not atomic, gives a partial import on failure, and still has no limit.
- **Reusing `POST /api/restore`.** It wipes the account and its version history.
- **Rejecting Daybook backups with a pointer to Restore.** It sends a user who wants to add old days to the one action that replaces their current writing.
- **Raising the restore body cap instead of checking export size.** Several imports add up, so any fixed ratio still lets the account outgrow its own restore.
- **Adding `fflate` or JSZip, or uploading the zip to Go.** The first adds a dependency for about 150 lines. The second needs a new content type and puts zip-bomb handling on the server.

## Open questions

- **What should already-written days default to?** **Default:** "Skip them". Merge and replace are opt-in.
- **Should Day One's Markdown escapes be removed?** **Default:** yes, CommonMark backslash escapes only.
- **Should source timestamps be kept?** **Default:** no (non-goal). New rows get the import time; existing rows keep `created_at`.
- **Should other file-name date formats be read?** **Default:** no. Only `YYYY-MM-DD`, to avoid the `03-12` versus `12-03` ambiguity.
- **Should front-matter fields other than `date` (such as `title`) be kept?** **Default:** no. The whole block is removed, and the preview note counts the files that had other fields.
- **Should the imported-files list be shown before the dry run sends any text?** **Default:** no. The dry run stores nothing and the list appears with the counts; a separate "Check against my journal" step would add a click to every import. Revisit if users pick broad folders.
- **Should files be deselectable in the preview?** **Default:** no. Re-picking is the way to change the selection.
- **Over 5000 dates: batches of the oldest 5000 with Continue import.** **Default:** yes. Each batch is its own preview and commit, so a stop between batches leaves earlier batches imported; re-picking the same files later is a no-op for those days.
- **Is 200 MiB per JSON file and in total the right browser read cap?** **Default:** yes. It covers a long Day One history including `richText`; a phone may run out of memory before that.
- **Should the export-size check also run on the dry run?** **Default:** no. It costs an export encode per preview; the commit refuses with `import_too_large` inside the confirm dialog and writes nothing.
- **Are 5000 days in one locked transaction, 20 previews and 10 commits per 15 minutes, a process-local limiter and in-flight guard, and a 50 MiB in-memory body acceptable?** **Default:** yes while sign-up is invite-only and there is one API process, recorded in `shortcut:` comments. Revisit, and chunk, before opening sign-up.
- **Is the search `to_tsvector` shortcut acceptable at maximum import size?** **Default:** measure first (see Verification). If `GET /api/search` passes about 200 ms on 5000 imported days, add the GIN expression indexes in a migration as part of this change.
- **Should "Last updated" change?** **Default:** it is already 7 November 2026. Bump both legal pages only if the change ships on a later date.

## Verification and documentation

**Commands:**
- Probe `docker info` first. If Docker is unreachable, report the Go and sqlc checks as blocked, not passed.
- `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`, then the same command with `diff`.
- `bash scripts/test-api.sh` runs `go vet` and all Go tests, and fails if any database test skips.
- `npm test` from the repository root.
- `npm --prefix apps/web run build`.
- Playwright AC-17 to AC-21 on the live stack, with a throwaway account and the web image rebuilt first.
- Search timing: on a throwaway account, import 5000 days of about 2 KB each, then time `GET /api/search?q=harbour` five times. Over about 200 ms median, add the GIN expression indexes named in the `read_models.sql:23` shortcut.

**`docs/CODEBASE.md` facts that change.** Grep for every occurrence of each fact before editing.
- **Line 11 (web):** Settings has an "Import entries" card (`features/settings/import-card.tsx`, with helpers in `lib/import.ts` and `lib/zip.ts`). Files are parsed in the browser (Day One `.json` or `.zip`, a Daybook JSON backup's `dailyEntries`, and one-file-per-day `.md`/`.markdown`/`.txt` dated by front-matter `date:` or `YYYY-MM-DD` in the file name; hidden folders are skipped). The card previews, then imports in batches of up to 5000 days, with the skip/merge/replace policy. Drafts are not removed. `ConfirmDialog` takes a `ReactNode` description.
- **Line 25 (limits):** add "journal import previews 20 and commits 10 per user; one import or restore request per user at a time".
- **Line 31 (private API):** add `POST /api/import` (`?dryRun=1` preview or commit; at most 5000 days, each fitting a journal save body, no NUL characters, a 50 MiB body, dates up to today + 1). It is one transaction under the user lock, replaced or merged text is kept in version history, and it refuses an import that would push the account's export past 49 MiB. `httpapi.Options.Limit` is required.
- **Line 35 (backup):** an import adds days and is not a restore. Imported days export as ordinary `dailyEntries`, the schema stays v4, and an account's export always stays under the restore cap. `/api/restore` shares the per-user in-flight guard.
