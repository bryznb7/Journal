# API and storage

## API process and background jobs

`apps/api/cmd/api/main.go` loads configuration, opens a pgx pool, creates the account service and product store, then serves HTTP with ReadHeaderTimeout 5s, ReadTimeout 5m (bounds request bodies, sized for a 50 MiB restore) and IdleTimeout 120s, set in `newServer`, which also sets `ErrorLog` to the JSON logger at error level so a handler panic writes one `"level":"ERROR"` line.
`apps/api/internal/httpapi/` owns product routes and API response handling; `apps/api/internal/postgres/` owns tenant-scoped storage using queries in `apps/api/db/queries/` and generated code in `internal/postgres/gen/`.
The Go API checks every private request against an internal numeric user ID attached by `apps/api/internal/auth/`.
The old Node server and vanilla browser have been removed.
SQLite is not part of the running app.
`main.go` also handles the `vapid-keys` argument (prints the keys and exits) and, when the `VAPID_*` values are set, starts the `internal/push` scheduler, which ticks every minute (`push.TickInterval`) and sends through a pool of eight workers; on shutdown `main` waits for it, within the shutdown timeout, so it can release the claims it did not finish.
It always starts `auth.Service.RunPurge` on an hourly tick: `PurgeUnverified` deletes never-verified local accounts (no `email_verified_at`, a password hash, `created_at` older than `unverifiedLifetime`, 7 days) with `app_settings` and the rest going by cascade; signing up again resets `created_at`, so the 7 days restart, an account with an unexpired `verify` token is skipped (a resent link keeps it for that link's 24 hours), and verified accounts and legacy rows without a password hash are never touched.
Each tick then runs `PurgeExpired`, which deletes expired sessions, account tokens and passkey ceremonies and the daily mail counts (`mail_daily_counts`, no user data) of days before yesterday in UTC; each purge logs its own error and the tick carries on.
It also starts `auth.Service.RunPrune`, which deletes expired rate-limit entries from memory every 30 seconds until the server context ends (see Accounts and security).
`apps/api/internal/reminder/` parses and validates the `PUT /api/reminder` body, and the reminder and push-subscription queries are in `apps/api/db/queries/reminders.sql`.
The cross-tenant statements are `ClaimDueReminders` and `UpsertPushSubscription` (in `reminders.sql`; the upsert moves an existing endpoint to the signed-in account, since an endpoint belongs to one browser), `PurgeUnverified` and the three expired-row deletes in `PurgeExpired` (ADR 0015).
After bumping the postgres image, run the stored-zone check: `UPDATE app_settings SET reminder_time = NULL, reminder_time_zone = NULL WHERE reminder_time_zone NOT IN (SELECT name FROM pg_timezone_names)`.

## Health and product routes

`GET /api/health` is public and answers `{"ok":true}`, plus `"mailNearLimit":true` while the daily email count is at 80% of its limit.
It pings the database through `Options.DBPing` (`pool.Ping` in `main.go`) with a 1 s timeout and shares one result for 5 s; when the ping fails it answers 503 `{"ok":false}` with no detail and writes no log line.
The private API includes settings, dated journal entries (`PUT /api/journal/{date}` takes optional `base` and `snapshot` and returns `otherDevice` when it kept another writer's text) with version history (`/api/journal/versions/{date}`, below) and month/status/streak views, thoughts and thought types, wishlist, dashboard, global search, memories, backup export, restore, and journal import (`POST /api/import`, below).
All product endpoints run behind `auth.Service.Middleware` and use the session's internal user ID.
`apps/api/internal/httpapi/handler.go` registers account routes before the private catch-all route.
`GET /api/thoughts?from=…&to=…` takes RFC3339 instants (half-open on `createdAt`) and cannot be combined with `q` or `typeId`; `/journal/{date}` uses it for the thoughts under "This day" in its margin, and `/week` for the week's thoughts.
`GET /api/memories/on-this-day?date=&timeZone=` returns `{items}`: at most the 20 newest earlier-year entries and thoughts on the same month and day as `date` (a Feb 28 request in a non-leap year also matches Feb 29), a thought's day being its `createdAt` in `timeZone`; `timeZone` must be `UTC` or contain `/`.
It looks up that day in each year between the account's first and last entry or thought instead of scanning the account (ADR 0063).
Home's memory part and the Memories page (for the chosen `?date=`, its "Earlier years" rail and reading leaf) use it.
`GET /api/memories?timeZone=&cursor=&before=` returns `{items, nextCursor}`, 20 entries and thoughts at a time, newest first, a thought's day being its `createdAt` in `timeZone`; `nextCursor` is an opaque cursor bound to `timeZone`.
Without `cursor`, `before=YYYY-MM-DD` starts the first page at the day before it (`readmodels.MemoriesCursor` turns it into a cursor: entries dated before it, thoughts created before its midnight in `timeZone`), an invalid `before` answers 400 `invalid_input` "Invalid date", and with `cursor` it is ignored; the Memories page's "Other days" sends it so the last seven days stay out.
`GET /api/review/year/{year}` returns aggregates (`daysWritten`, `totalWords`, `longestEntry`, `busiestWeekday`, `longestStreak`, each stat null when the year is empty) and `days`, a `{date, words}` entry for each written day of that year oldest first (empty for an empty year), for any four-digit year; the dashboard `activity` covers only 370 days, so the year view uses this endpoint for its totals and its month calendars.
`GET /api/review/written-days` returns `{dates}`, the date of every non-blank journal entry of the account, oldest first (`ListWrittenDates`, one range of the `daily_entries` primary key with the blank list of ADR 0019), about 13 bytes per written day; Life in weeks (`/life`) reads it (ADR 0072).
`GET /api/dashboard` includes an `activity` array of `{date, words}` for every non-empty entry from 370 days before `today` through `today`, oldest first; Home and `/week` read it.
The week review also reads `GET /api/journal/{date}` for up to eight days (the week's written days and the year-ago day) for first lines and an excerpt, and leaves out any that fails.

## Version history routes

`GET /api/journal/versions/{date}/previews` returns the day's copies newest first, at most 20, as `{id, savedAt, words, excerpt}`, never `null`.
`words` and `excerpt` follow the memories rules (`daily.Preview`, checked against `readmodels.Excerpt`): whitespace collapsed and at most 320 characters, so 20 copies of the largest texts answer in under 48 KiB.
`Store.ListJournalVersionPreviews` lists the ids (`ListJournalVersionIDs`) and then reads one copy at a time (`GetJournalVersion`), so a request holds at most one full text; a copy pruned in between is left out.
`GET /api/journal/versions/{date}/{id}` returns one copy as `{id, savedAt, content}`, at most one stored text (about 4 MiB of JSON for a saved text, 12 MiB for a restored one), and answers 404 `NOT_FOUND` when the id is not a positive integer or not this account's copy of that day (`daily.ErrVersionMissing`).
`GET /api/journal/versions/{date}` still returns every copy in full as `[{content, savedAt}]`, up to about 88 MiB, for open tabs of web builds from before the previews; it writes one copy at a time (`writeJSONList` in `response.go`) instead of encoding the whole list first, and the current web never calls it (see the contract step under the version handshake).
`DELETE /api/journal/versions/{date}` erases the day's history and answers 204.

## Reminders

`GET`, `PUT` and `DELETE /api/reminder` and `POST` and `DELETE /api/reminder/device` manage the reminder; `GET` returns `{time,timeZone,devices,thisDevice,publicKey}`.
A reminder is sent within a 60-minute window after the set time, at most once per local day for a given time (moving to a new time re-arms today; moving back to a time already reminded that day, turning reminders off and on, or saving the same time from a device in another zone does not), and not when that day's entry is non-blank.
The reminder's day is the local date at the set time, so a window that crosses local midnight (for example 23:30 to 00:30) still claims, and checks the entry of, the day it started.
The scheduler claims a user before sending; each claim is a `reminder_claims` row keyed by user, reminder day and reminder time, holding when it was taken (`claimed_at`) and whether it is `done`.
`ClaimDueReminders` (an `INSERT ... ON CONFLICT DO UPDATE`) takes a due time that has no row, or retakes one that is not done and was claimed at least the 5-minute lease ago (`claimLease` in `internal/push/scheduler.go`), so a crash or deploy between claim and send is retried by a later tick inside the window, and concurrent claimers on several API instances get each claim once.
It takes a key-share lock on each due account's `users` row with `SKIP LOCKED`, so an account whose row a write, a restore or a deletion holds at that moment is skipped and claimed on a later tick inside the window, and the tick never waits for it or fails on it.
Claiming a user also deletes that user's rows from before the previous reminder day, which keeps a window that crosses midnight covered.
The scheduler marks the claim done (`CompleteReminderClaim`) as soon as one device accepts, or when nothing is left to retry (no devices, every device gone, or only permanent refusals).
When listing devices fails, or no device accepts and at least one send failed with a network error, timeout, 429 or 5xx, it releases the claim (`ReleaseReminderClaim` deletes a row that is not done) so the next tick retries; a done claim is never released or retaken.
Completion and release act only on the claim that tick took (the user and its `claimed_at`), so a late release cannot undo a newer claim.
Eight workers (`poolSize`) share a tick's claimed users, and each sends to one user's devices one at a time in list order.
A tick stops starting sends 3 minutes after it began (`sendBudget`, which with the 10-second `sendTimeout` ends inside the lease), cancels sends still in flight, releases the users it did not reach, and logs a `reminder tick overran` warning with counts only when it took longer than a minute.
A shutdown cancels the tick the same way, and releases and completions run on a context detached from it (5 s each).
A claim lost to a crash in the last five minutes of its window is not retaken, because the window closes first, and a crash between a device accepting and the completion being stored sends that reminder again after the lease.

## Request conventions

Every web API request also carries `X-Daybook-Time-Zone` (the browser's IANA zone, `browserTimeZone` in `apps/web/lib/api.ts`); `Options.today` (`internal/httpapi/today.go`) uses it for "today" in wishlist state, the streak, the dashboard month summary, search dates, the birth-date check, restore, the import's future-date check and the export file name, and falls back to `Options.Today` (the date in Asia/Taipei) when it is missing or not `UTC` or an Area/City name.
A thought create or update whose type another device deleted after the type check gets the same 400 as an unknown type.
PostgreSQL text cannot store NUL, so journal content, thought type names, thought title and content, wishlist title, notes and category, the reminder's push endpoint, and the `q` of `GET /api/search` and `GET /api/thoughts` reject a NUL character before any store call, with the 400 an invalid value of that field already gets (`invalid_entry` for journal content, `invalid_input` otherwise; the thoughts `q` answers "Invalid search.").
`writeJSON` (`internal/httpapi/response.go`) encodes without HTML escaping, so `<`, `>` and `&` stay one byte each.
Request and response shapes are defined by route handlers and web types; keep them synchronized.
`TestResponseShapes` in `apps/api/internal/httpapi/shapes_test.go` writes one JSON fixture per response type to `testdata/shapes/`: the type a store method returns and the handler writes unchanged, or the handler's own `reminderResponse`.
`apps/web/test/api-shapes.test.ts` type-checks each fixture against the type in `lib/types.ts` that mirrors it, so a removed, renamed or retyped field fails `npm test`; a field the API adds does not.
After changing a response type, delete its fixture and run `bash scripts/test-api.sh`: the test writes the missing file and fails that run, and it passes on the next.
The account responses of `internal/auth` have no fixture.
`apps/web/.dockerignore` keeps that web test out of the web image build, whose context holds no API files.

## Migrations

Migrations in `apps/api/db/migrations/` are applied in order by Compose before the API starts.
Migration `000008` adds the reminder columns (`reminder_time`, `reminder_time_zone`, `reminder_sent_on`) on `app_settings` and the `push_subscriptions` table (endpoint, owner, `created_at`).
Migration `000009` adds `journal_versions` with a composite FK to `daily_entries` and `ON DELETE CASCADE`; its down (`DROP TABLE`) is a safe rollback because the table holds only derived data.
Migration `000010` truncates `thoughts.created_at` to milliseconds, and `CreateThought` stores it truncated, so the memories cursor (millisecond `createdAt` plus id) matches stored values exactly; its down is a no-op.
Migration `000011` adds `reminder_sent_time`, the reminder time the day's claim was for, backfilled from `reminder_time` where `reminder_sent_on` is set.
Migration `000012` adds `id`, `created_at`, `last_seen_at` and `device_label` to `sessions` (existing rows get `expires_at` minus 30 days and an empty label) and an index on `sessions.user_id`; its down drops them.
Migration `000013` adds the two-factor columns on `users` and the `recovery_codes` table (see Accounts and security); its down drops them.
Migration `000014` creates the `pg_trgm` extension, which the database image must ship (the official PostgreSQL images do), adds the stored generated `search_vector` columns on `daily_entries` and `thoughts`, and indexes them and the lowercased text for search (ADR 0063); it rewrites both tables, and its down drops the indexes, the columns and the extension.
It rewrites both tables under their locks, about half a second per MB of entry and thought text, so the release that carries it is deployed with the api and web stopped (README "Deploy" step 5) once the database holds more than a few MB of text.
Migration `000015` creates `reminder_claims` (cascading from `users`) and backfills a done claim from each `reminder_sent_on` and `reminder_sent_time` pair; the API no longer reads or writes those two columns, which a later contract release drops.
Its down copies each user's latest claim back into the two columns before dropping the table, so a rollback by `down` keeps today's reminders sent and forgets only the earlier times of a day.
An API from before `000015` running against the new schema (the seconds of an additive deploy, or an additive rollback) does not see `reminder_claims`, so a user inside their window then can get a second reminder.
Migration `000016` adds `mail_daily_counts` (`day` date primary key, `sent` above 0), the daily mail count (see Operations); its down drops it, losing only the current day's count.
Migration `000017` adds `users.storage_bytes`, the `count_storage_bytes` function and its insert, update and delete triggers on the five counted tables, and backfills every account (see Storage cap); its down drops them, a safe rollback because the column holds only derived data.
Migration `000018` adds `users.passkey_handle` and the `passkeys` and `passkey_ceremonies` tables (see Accounts and security); its down drops them, losing every passkey, so a rollback means everyone adds their passkeys again.
Old data is kept as read-only archives under ignored `data/` (and in the separate `daybook-local` volume where one still exists); the app does not use them.

## Releases and the version handshake

Releases follow expand-then-contract: the new API must accept the previous web build's requests, and a contract step (dropping a column or table, removing a route or field) ships at least two releases and 30 days after its expand step.
Open tabs keep running old web code, and the service worker gives them no new code, so an old tab can send a request the new API refuses (it shows "Not saved" and keeps the draft) or be forced to reload by Next on a missing chunk (untested).
Every web request carries `X-Daybook-Contract` (`API_CONTRACT` in `apps/web/lib/api.ts`).
A POST, PUT, PATCH or DELETE on the protected routes whose header is below `max(Options.MinWebContract, minWebContract)` (`handler.go`; a missing or unparseable header counts as 0) gets 426 `client_outdated` ("Dearo has been updated. Reload to continue."), after the Origin and session checks; health, auth and account routes and every read are never refused.
Bump `minWebContract`, `API_CONTRACT` and `CONTRACT` in `scripts/load-test.mjs` together, in the release that stops accepting the previous web build's writes; all three are 0 today.
`test/load-test.test.js` fails `npm test` when `minWebContract` differs from `API_CONTRACT` or the load test's journal writes send another number.
The client's `onOutdated` drives `UpdateBanner`.
Tabs from before the handshake send no header, so after the first bump they get a generic "Not saved".
Expand-then-contract still applies to response shapes, because reads are never refused.
Pending contract step: the full-text version list `GET /api/journal/versions/{date}` serves only tabs of web builds from before `/previews` and `/{id}`.
At least two releases and 30 days after the release that added them, remove that route with `Store.ListJournalVersions` and its query, `writeJSONList`, `daily.JournalVersion`, the `journal-versions.json` fixture with its `JournalVersion` type and `api-shapes.test.ts` entry, and its place in the `heavyReads` list; such an old tab then gets 404 and shows "Unable to load versions." instead of reading a shape it does not know.

## Backup, export and restore

Settings exports and restores are scoped to one account and exclude account records.
`POST /api/restore` accepts at most 50 MiB (`maxRestoreBodyBytes`), so `GET /api/backup` (downloaded as `dearo-<date>.json`) builds the indented document first and returns 413 `backup_too_large` instead of a file when it is larger; every exported backup is therefore restorable.
`ExportBackup` reads settings, entries, thought types, thoughts and wishlist in one read-only REPEATABLE READ transaction, so a write from another device during the export cannot leave a thought whose type is missing.
Restore rejects a NUL character in any text field with 400 `invalid_backup` ("Backup contains invalid text."), since PostgreSQL text cannot store it.
Settings also exports a year or all entries as Markdown (`dearo-journal-<year|all>.md`, headed `# Dearo journal`), built in the browser from `GET /api/backup?markdown=1` (`loadMarkdownDocument` in `lib/backup.ts`, whose error text the Markdown card shows): that form returns the journal only (`ExportJournal`, schema v4, no thoughts or wishlist), as compact unescaped JSON with `Cache-Control: no-store`, no `Content-Disposition` and no size guard, so an account whose backup is too large to download can still export its text; the file is plain text and cannot be restored.
The print view (`/print`, ADR 0070) reads the same form and keeps the requested date range in the browser; no API route takes a range.
`GET /api/backup` (both forms), `POST /api/restore`, `POST /api/import`, `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews` share one in-flight slot per account (`heavyReads` in `heavy_reads.go`): a second request waits up to `heavyReadWait` (10 s) for the slot, then gets 429 `rate_limited` without a store call, so another device's export does not break conflict recovery or the plain-link Export backup (a client that disconnects while waiting is dropped silently).
A restore or an import also takes one of `maxConcurrentRestores` (2) server-wide slots, waiting up to `heavyReadWait` and then answering 503 `busy`; it takes both slots before reading its body, because buffering and decoding up to 50 MiB is what uses the memory.
`GET /api/journal/versions/{date}/{id}` reads one text, like `GET /api/journal/{date}`, and takes no slot, so an export never delays opening a version.
Known input for the security review: the plain backup's indented, escaped JSON can be several times the stored size.
Reminder settings and subscriptions are excluded from the per-account export and untouched by restore; journal versions are excluded from the export and cleared by restore (the cascade from `ClearBackupDailyEntries`); the backup schema stays v4.

## Journal import

`POST /api/import` (`internal/httpapi/import_routes.go`) takes `{entries: [{date, content}], policy, dryRun}`: 1 to 5000 days (`journalimport.MaxEntries`), `policy` `skip`, `merge` or `replace`, and at most 50 MiB (`maxRestoreBodyBytes`).
The browser reads every source file and sends only dated text (ADR 0069); the API never receives a file.
`journalimport.Parse` answers 400 `invalid_import` with one message per rule: an invalid or repeated date, a date after tomorrow in the request's zone (`Options.today`), a blank day, a NUL character, or a day whose save body (`daily.SaveBodyBytes`, the JSON string the editor sends) passes `daily.MaxDayBytes`, so every imported day can still be saved from the editor.
The limiter (`importLimiter`) allows 30 requests per account in 15 minutes (`maxImportsPerWindow`, `importWindow`) and answers 429 `rate_limited` before taking a slot or reading the body; it lives in the API process, so it resets on a restart and is per instance.
A dry run (`Store.PreviewImport`) reads the account's counter and the stored text of the sent dates and writes nothing; it answers `{skip, merge, replace, conflicts, used, cap}`, one plan per policy with the counts and the bytes it would add (pruned copies not subtracted), so the web changes the policy without another request.
A commit (`Store.ImportDailyEntries`) checks every date first, then writes the days in order in chunks of at most 256 KiB of imported text and 250 days (`importChunkBytes`, `importChunkDays`), each chunk in its own `beginCapped` transaction, and answers the sum of the chunks as `{created, merged, replaced, skipped, identical, tooLong}`.
A chunk holds the user's row lock for well under a second of ordinary text, so a journal save on another device waits for one chunk at most, not for the whole batch, which took 11 to 17 s for 5000 days of 8 KB of text in one transaction (ADR 0069).
`journalimport.Classify` decides each day: a missing or blank stored day is created, the same text after trimming is identical, `skip` leaves a written day alone, `replace` writes the import and keeps the old text as a version copy, and `merge` writes the old text, a blank line and the import, counts the day identical when the stored text already contains the import, writes the import alone when it contains the stored text, and lists in `tooLong` a join that would pass `daily.MaxDayBytes`.
A chunk's writes are four statements whatever its size: `ListDailyEntriesByDates`, then for replaced and merged days `CopyJournalVersionsForDates` and `PruneJournalVersionsForDates` (keep 20), then `ImportDailyEntries`, an upsert that never moves `updated_at` back, so the statement-level counter triggers run once per statement.
Each chunk then checks the cap like a journal save: a chunk that leaves the account over 40 MiB and larger than before answers 413 `storage_full` and writes nothing of that chunk, and its version copies are not exempt.
A chunk that fails (the cap, a lock wait that answers 503 `busy`, a lost connection) keeps the chunks committed before it, and resending the batch is safe because those days come back identical.
`TestPreviewImportWritesNothingAndMatchesTheCommittedGrowth` holds the preview's bytes equal to the counter growth of the commit for each policy.

## Storage cap

Each account is capped at 40 MiB (`maxUserStorageMiB` in `postgres/storage.go`, which `NewStore` sets as the store's `storageCap`; a test lowers the cap on its own store).
An account's size is `users.storage_bytes`: the byte length of `daily_entries.content`, `journal_versions.content`, thought title and content, wishlist title, notes and category, and thought type names, plus 256 bytes per row.
The statement-level triggers of `count_storage_bytes` (migration `000017`) on those five tables add each insert, update and delete to the counter in the writer's transaction, cascades included (ADR 0067).
`UserStorageBytes` in `db/queries/storage.sql` computes the same sum from the rows, and `TestStorageBytesCounterMatchesTheSum` compares the two after every step of a randomized run of every write kind, restores and account deletions included.
Restore sets `daybook.recount_storage` for its transaction, so the triggers skip its row-by-row inserts, and then sets the counter once from `UserStorageBytes`.
Every write to those tables takes the user's row lock before its rows (capped writes and the journal import in `beginCapped`, the thought, thought type and wishlist deletes and `DeleteJournalVersions` in `withUserLock`, restore with `LockBackupUser`, account deletion by deleting the user row), so the trigger's update of the user row cannot deadlock with another write of the account.
The eight covered writes (journal save, journal import, thought type create and rename, thought create and update, wishlist create and update) run in a transaction under the user's row lock, read the counter before and after the write, and return 413 `storage_full`, with a message built from the constant, when they leave the account over the cap and larger than it was; a write that does not grow the account always succeeds, and deletes and restore are not checked.
In a journal save the 10-minute interval copy is skipped when `before + len(content) + 256` passes the cap, `other` and growing `snapshot` copies are refused, and copies for clear, halving and a `snapshot` whose text is not longer than the old are exempt (so undo works at the cap) only up to twice the cap, with the overshoot bounded by 20 versions per day.
The transaction sets `lock_timeout` to 3 s, and a lock wait that times out returns 503 `busy` with the transaction rolled back, so autosave retries it, a new thought's first POST included.
`TestStorageCapFixture` writes the cap in MiB and the 413 message to `postgres/testdata/storage-cap.json` and fails while that file is missing or stale; `help.test.ts` and `docs.test.ts` (this section and ADR 0020) compare their copy of the number with the file, and the handler test and the `storage_full` e2e test build the message from `ErrStorageFull` or the file, so changing the constant fails every stale copy.
