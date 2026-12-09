# API and storage

## API process and background jobs

`apps/api/cmd/api/main.go` loads configuration, opens a pgx pool, creates the account service and product store, then serves HTTP with ReadHeaderTimeout 5s, ReadTimeout 5m (bounds request bodies, sized for a 72 MiB restore) and IdleTimeout 120s, set in `newServer`, which also sets `ErrorLog` to the JSON logger at error level so a handler panic writes one `"level":"ERROR"` line.
`apps/api/internal/httpapi/` owns product routes and API response handling; `apps/api/internal/postgres/` owns tenant-scoped storage using queries in `apps/api/db/queries/` and generated code in `internal/postgres/gen/`; `apps/api/internal/media/` owns the limits and the files of photos and audio (see Photos and audio).
The Go API checks every private request against an internal numeric user ID attached by `apps/api/internal/auth/`.
The old Node server and vanilla browser have been removed.
SQLite is not part of the running app.
`main.go` also handles the `vapid-keys` argument (prints the keys and exits) and, when the `VAPID_*` values are set, starts the `internal/push` scheduler, which ticks every minute (`push.TickInterval`) and sends through a pool of eight workers; on shutdown `main` waits for it, within the shutdown timeout, so it can release the claims it did not finish.
It always starts `auth.Service.RunPurge` on an hourly tick: `PurgeUnverified` deletes never-verified local accounts (no `email_verified_at`, a password hash, `created_at` older than `unverifiedLifetime`, 7 days) with `app_settings` and the rest going by cascade; signing up again resets `created_at`, so the 7 days restart, an account with an unexpired `verify` token is skipped (a resent link keeps it for that link's 24 hours), and verified accounts and legacy rows without a password hash are never touched.
Each tick then runs `PurgeExpired`, which deletes expired sessions, account tokens and passkey ceremonies and the daily mail counts (`mail_daily_counts`, no user data) of days before yesterday in UTC; each purge logs its own error and the tick carries on.
It also starts `auth.Service.RunPrune`, which deletes expired rate-limit entries from memory every 30 seconds until the server context ends (see Accounts and security).
When `DAYBOOK_MEDIA_DIR` is set, `main.go` builds the `media.Files` for that directory, passes it to the handler as `Options.Media` and starts `runMediaSweep`, which runs `media.Files.Sweep` once at start and then every hour until the server context ends.
The sweep reads each numeric user folder under the directory, asks `Store.KnownMediaIDs` for that user's `media` ids, deletes every file older than `media.OrphanAge` (one hour) that has no row, staged `.tmp-` files included, and removes the folder of an account that no longer exists once it is empty; it logs `sweep media files` at Error when it fails and `swept media files` with a count when it removed something.
When `DAYBOOK_MEDIA_DIR` is unset, `main.go` logs the warning `DAYBOOK_MEDIA_DIR is not set: photos and audio are turned off`, starts no sweep, and the media routes that touch files answer 503 `media_unavailable`.
`apps/api/internal/reminder/` parses and validates the `PUT /api/reminder` body, and the reminder and push-subscription queries are in `apps/api/db/queries/reminders.sql`.
The cross-tenant statements are `ClaimDueReminders` and `UpsertPushSubscription` (in `reminders.sql`; the upsert moves an existing endpoint to the signed-in account, since an endpoint belongs to one browser), `PurgeUnverified` and the three expired-row deletes in `PurgeExpired` (ADR 0015).
After bumping the postgres image, run the stored-zone check: `UPDATE app_settings SET reminder_time = NULL, reminder_time_zone = NULL WHERE reminder_time_zone NOT IN (SELECT name FROM pg_timezone_names)`.

## Health and product routes

`GET /api/health` is public and answers `{"ok":true}`, plus `"mailNearLimit":true` while the daily email count is at 80% of its limit.
It pings the database through `Options.DBPing` (`pool.Ping` in `main.go`) with a 1 s timeout and shares one result for 5 s; when the ping fails it answers 503 `{"ok":false}` with no detail and writes no log line.
The private API includes settings, dated journal entries (`PUT /api/journal/{date}` takes optional `base` and `snapshot` and returns `otherDevice` when it kept another writer's text) with version history (`/api/journal/versions/{date}`, below) and month/status/streak views, thoughts and thought types, wishlist, dashboard, memories, backup export, restore, journal import (`POST /api/import`, below), the encryption routes (`/api/encryption/*`, below) and photos and audio (`/api/media`, below); there is no search route, because search runs in the browser (ADR 0076).
All product endpoints run behind `auth.Service.Middleware` and use the session's internal user ID.
`apps/api/internal/httpapi/handler.go` registers account routes before the private catch-all route.
`GET /api/thoughts` lists every thought of the account, or of one type with `typeId`, newest change first, and takes no search; `GET /api/thoughts?from=…&to=…` takes RFC3339 instants (half-open on `createdAt`) and cannot be combined with `typeId`; `/journal/{date}` uses it for the thoughts under "This day" in its margin, and `/week` for the week's thoughts.
`GET /api/memories/on-this-day?date=&timeZone=` returns `{items}`: at most the 20 newest earlier-year entries and thoughts on the same month and day as `date` (a Feb 28 request in a non-leap year also matches Feb 29), a thought's day being its `createdAt` in `timeZone`; `timeZone` must be `UTC` or contain `/`.
It looks up that day in each year between the account's first and last entry or thought instead of scanning the account (ADR 0063).
Home's memory part and the Memories page (for the chosen `?date=`, its "Earlier years" rail and reading leaf) use it.
`GET /api/memories?timeZone=&cursor=&before=` returns `{items, nextCursor}`, 20 entries and thoughts at a time, newest first, a thought's day being its `createdAt` in `timeZone`; `nextCursor` is an opaque cursor bound to `timeZone`.
Without `cursor`, `before=YYYY-MM-DD` starts the first page at the day before it (`readmodels.MemoriesCursor` turns it into a cursor: entries dated before it, thoughts created before its midnight in `timeZone`), an invalid `before` answers 400 `invalid_input` "Invalid date", and with `cursor` it is ignored; the Memories page's "Other days" sends it so the last seven days stay out.
`GET /api/review/year/{year}` returns aggregates (`daysWritten`, `totalWords`, `longestEntry`, `busiestWeekday`, `longestStreak`, each stat null when the year is empty) and `days`, a `{date, words}` entry for each written day of that year oldest first (empty for an empty year), for any four-digit year; the dashboard `activity` covers only 370 days, so the year view uses this endpoint for its totals and its month calendars.
`GET /api/review/written-days` returns `{dates}`, the date of every written journal entry of the account (`words > 0`), oldest first (`ListWrittenDates`, one range of the `daily_entries` primary key), about 13 bytes per written day; Life in weeks (`/life`) reads it (ADR 0072).
`GET /api/dashboard` includes an `activity` array of `{date, words}` for every written entry from 370 days before `today` through `today`, oldest first; Home and `/week` read it.
The week review also reads `GET /api/journal/{date}` for up to eight days (the week's written days and the year-ago day) for first lines and an excerpt, and leaves out any that fails.

## Version history routes

`GET /api/journal/versions/{date}/previews` returns the day's copies newest first, at most 20, as `{id, savedAt, words, excerpt}`, never `null`.
`words` and `excerpt` are the copy's stored columns, the count and the sealed excerpt the browser sent with that text, so `Store.ListJournalVersionPreviews` reads them in one query (`ListJournalVersionPreviews`) without any full text, and 20 copies of the largest texts answer in under 48 KiB.
`GET /api/journal/versions/{date}/{id}` returns one copy as `{id, savedAt, content}`, at most one envelope (under 3 MiB of JSON), and answers 404 `NOT_FOUND` when the id is not a positive integer or not this account's copy of that day (`daily.ErrVersionMissing`).
`GET /api/journal/versions/{date}` still returns every copy in full as `[{content, savedAt}]`, up to about 54 MiB, for open tabs of web builds from before the previews; it writes one copy at a time (`writeJSONList` in `response.go`) instead of encoding the whole list first, and the current web never calls it (see the contract step under the version handshake).
`DELETE /api/journal/versions/{date}` erases the day's history and answers 204.

## Reminders

`GET`, `PUT` and `DELETE /api/reminder` and `POST` and `DELETE /api/reminder/device` manage the reminder; `GET` returns `{time,timeZone,devices,thisDevice,publicKey}`.
A reminder is sent within a 60-minute window after the set time, at most once per local day for a given time (moving to a new time re-arms today; moving back to a time already reminded that day, turning reminders off and on, or saving the same time from a device in another zone does not), and not when that day's entry has words (`words > 0`).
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

Every web API request also carries `X-Daybook-Time-Zone` (the browser's IANA zone, `browserTimeZone` in `apps/web/lib/api.ts`); `Options.today` (`internal/httpapi/today.go`) uses it for "today" in wishlist state, the streak, the dashboard month summary, the birth-date check, restore, the import's future-date check and the export file name, and falls back to `Options.Today` (the date in Asia/Taipei) when it is missing or not `UTC` or an Area/City name.
A thought create or update whose type another device deleted after the type check gets the same 400 as an unknown type.
PostgreSQL text cannot store NUL: the content fields take only envelopes, whose alphabet has none, and the reminder's push endpoint rejects a NUL character before any store call with 400 `invalid_input`.
`writeJSON` (`internal/httpapi/response.go`) encodes without HTML escaping, so `<`, `>` and `&` stay one byte each.
Request and response shapes are defined by route handlers and web types; keep them synchronized.
`TestResponseShapes` in `apps/api/internal/httpapi/shapes_test.go` writes one JSON fixture per response type to `testdata/shapes/`: the type a store method returns and the handler writes unchanged, or the handler's own `reminderResponse`.
`apps/web/test/api-shapes.test.ts` type-checks each fixture against the type in `lib/types.ts` that mirrors it, so a removed, renamed or retyped field fails `npm test`; a field the API adds does not.
After changing a response type, delete its fixture and run `bash scripts/test-api.sh`: the test writes the missing file and fails that run, and it passes on the next.
The account responses of `internal/auth` and the media responses (mirrored by `MediaItem` and `MediaList` in `apps/web/lib/media.ts`) have no fixture.
`apps/web/.dockerignore` keeps that web test out of the web image build, whose context holds no API files.

## Encryption and envelopes

Journal text, version copies, thought titles and text, thought type names and wishlist titles, notes and categories reach the API only as envelopes the browser sealed with the account's journal key, which the server never holds (ADR 0076; the keys and sign-in side are in Accounts and security).
An envelope is `e1.` plus unpadded base64url of a 12-byte IV, the AES-256-GCM ciphertext and its 16-byte tag, bound by its associated data `dearo/e1/<user id>/<field>[/<date>]` to one account, field and, for journal text, day.
`internal/envelope` checks only the shape: the prefix, the base64url alphabet, a length that decodes, and a plain size limit (`MaxDayBytes`, 2 MiB less 1 KiB, for journal, thought and wishlist note text; `MaxExcerptBytes` 1280 for excerpts; `MaxTitleBytes` 800 for thought and wishlist titles; `MaxNameBytes` 200 for type names and categories); `TestEnvelopeLimitsFitTheDatabaseChecks` checks that the title, name and category limits fit the column checks of migration `000019`.
`PUT /api/journal/{date}` takes `content` and `excerpt` envelopes and a `words` count (0 to `MaxWordsInDay`) besides `base` and `snapshot` (`daily.SealedEntry`, else 400 `invalid_entry` "Content must be encrypted text."); a thought save takes `content`, `excerpt`, `words` and an optional `title` envelope; a type name, a wishlist title and a category are envelopes, and wishlist notes an envelope or empty.
Those bodies may be 4 MiB (`maxSealedBodyBytes` in `handler.go`) and the other product bodies 2 MiB (`maxBodyBytes`).
`daily_entries`, `journal_versions` and `thoughts` keep `words` and `excerpt` beside the envelope: the browser counts the words (a thought's title and text together) and seals a 320-character excerpt with whitespace collapsed, and the server keeps both as sent.
A day or a thought counts as written when `words > 0`, which every query that used the blank characters of ADR 0019 now reads instead: the streak, the month, the dashboard, the written days, the year review, memories, On this day and the reminder claim.
Dates, word counts, timestamps, wishlist dates, progress and state, and settings stay plain.
`GET /api/thought-types` lists the types by id, which is creation order, because the server cannot sort names it cannot read, and two types may share a name; a thought or memory without a type still carries the plain `Uncategorized`.

`requireEncrypted` (`encryption_routes.go`), which `handler.go` puts inside the contract check, gates every POST, PUT, PATCH and DELETE under `/api/journal/`, `/api/thought` (thoughts and thought types), `/api/wishlist`, `/api/restore`, `/api/import` and `/api/media` (`writesContent`) on the session's `encryption_state`: `on` passes, `migrating` answers 409 `encryption_in_progress` and `none` 409 `encryption_required`, so a plain write never lands in a journal that should be sealed.
Reads, settings, reminders, push subscriptions and the encryption routes are never gated.
The encryption routes are `encryption_routes.go` over `postgres/encryption.go` and `db/queries/encryption.sql`; setup, begin, sealing and finish each run in one transaction that locks the user row first (`LockEncryptionState`) with a 3 s `lock_timeout`, so a lock wait answers 503 `busy`.
`GET /api/encryption/keys` answers `{version, password, recovery}`, the two wrapped journal keys, or 404 `no_keys`.
`POST /api/encryption/setup` (`{currentPassword, password, recovery, types}`) is for an account in `none` with no entries, thoughts or wishlist items: it replaces the thought types with the sealed `types` (at most 50), stores the keys and sets `on`, or answers 409 `journal_not_empty`.
`POST /api/encryption/begin` takes the same body without `types` and stores the keys with `migrating`, for an account that has writing to seal.
Both decode the body strictly (400 `invalid_input` "Send your password and both wrapped keys."), check the current password through `Options.CheckPassword` (`auth.Service.CheckPassword` in `main.go`, under the `manage:` limiter: 401 `invalid_credentials`, 429 `rate_limited`), answer 409 `encryption_state` in any other state, and answer 204.
While the account is `migrating`, `GET /api/encryption/plain?kind=&after=` (`kind` one of `entries`, `versions`, `thoughts`, `types`, `wishlist`; `after` a date for entries and an id otherwise) answers `{kind, rows, after, left, total}`: the next rows of that kind with a field that is not yet an envelope, at most 500 and, for entries, versions and thoughts, about 2 MiB of text (`PageBudget`), the cursor of the last row, the plain rows left in the account and all its rows.
`PUT /api/encryption/rows` (`{kind, rows}`, at most 500 rows in at most 8 MiB) seals what the browser sent, each row only while it is still plain and, for entries, thoughts and wishlist items, still has the `updatedAt` it was read with, and answers `{sealed}`, the number of rows written.
`POST /api/encryption/finish` sets `on` and answers 204 once no plain row is left, and 409 `plain_rows_left` otherwise; any of the three in another state answers 409 `encryption_state`.
A field counts as sealed when the SQL function `is_envelope` (migration `000019`) matches `^e1\.[A-Za-z0-9_-]{38,}$`, so plain text that happens to match stays as it is (ADR 0076).
`users.content_rev` grows with every write to the five content tables (in `count_storage_bytes`) and with a restore's recount (`SetStorageBytes`), and `GET /api/backup` answers it as its `ETag` (see Backup, export and restore); a media write does not move it.

## Photos and audio

A photo or an audio clip belongs to one day or one thought and reaches the API only as files the browser sealed with the journal key (ADR 0077; the browser side is in the web app's Photos and audio section).
Each item is a file `DAYBOOK_MEDIA_DIR/<user id>/<id>`, plus `<id>.thumb` for a photo's thumbnail, and one `media` row (migration `000020`) with the id, `kind` (`photo` or `audio`), the owner (`entry_date` or `thought_id`, exactly one), `bytes` and `thumb_bytes` (the sealed sizes), `meta` (the sealed details) and `created_at` (the server's time of the upload).
The id is 32 lowercase hex characters the browser picks at random, and the AAD of the file, the thumbnail and the details is `dearo/e1/<user id>/media`, `media-thumb` or `media-meta` followed by `/<id>`, so the server cannot swap files between items or accounts.
A sealed file or thumbnail is the 12-byte IV, the AES-256-GCM ciphertext and the 16-byte tag with no prefix or base64, and the server checks only its size; `meta` is an envelope.
`internal/media` holds the limits: `MaxFileBytes` (25 MiB) for a sealed file, `MaxThumbBytes` (512 KiB) for a sealed thumbnail, `MaxMetaBytes` (1 KiB) for the plain details inside `meta`, `MinCipherBytes` (28) as the smallest sealed file, and `MaxAccountBytes` (1 GiB) for all of an account's files and thumbnails together.
`media.Files` (`files.go`) keeps the files: `Stage` streams one part into a new `.tmp-<random>` file (mode 0600, in a user folder made with mode 0700) and fails with `ErrTooLarge` past its limit, leaving nothing; `Publish` links the staged files to their final names with `os.Link`, which never replaces an existing file (`ErrExists`); `Open` and `Remove` read and delete an item's files, and `Sweep` is the hourly job above.
The routes are in `internal/httpapi/media_routes.go`, over `postgres/media.go` and `db/queries/media.sql`.
`POST /api/media?id=&kind=&date=` (or `&thoughtId=` instead of `date`) takes a `multipart/form-data` body of at most `MaxUploadBytes` (the two file limits plus 64 KiB) with the parts `meta`, `file` and, for a photo only, an optional `thumb`, each at most once.
It stages each file part as it arrives, checks the details envelope and the sizes, publishes the files, then inserts the row in a transaction that locks the user row (`LockMediaBytes`), and answers 201 with the item `{id, kind, date, thoughtId, bytes, thumbBytes, meta, createdAt}` (`media.Item`).
It answers 400 `invalid_input` ("Send one encrypted photo or audio clip.") for an invalid id, kind, date or thought id, no owner or both, a missing, repeated or unknown part, an invalid `meta` or a file under 28 bytes; 400 `invalid_content_type` for a body that is not multipart; 413 `media_too_large` ("That file is too large. Photos and audio can be up to 25 MiB each.") for a part or a body over its limit, before reading anything when `Content-Length` is already over; 413 `media_full` when the files would take the account past 1 GiB; 409 `media_exists` when the id is already used; 404 `NOT_FOUND` for a thought that is not the account's; and 503 `media_unavailable` ("Photos and audio are not set up on this server.") without `DAYBOOK_MEDIA_DIR`.
Every refusal removes the files the request staged or published, and a file a crash leaves behind is removed by the sweep.
`GET /api/media` answers `{items, used, cap}`: the items of one day (`date`), of one thought (`thoughtId`) or of the days from `from` to `to` inclusive, each list oldest first, or with no filter every item of the account, days first; `used` is `users.media_bytes` and `cap` the 1 GiB; two filters at once or an invalid one answer 400 `invalid_input`.
`GET /api/media/{id}` and `GET /api/media/{id}/thumb` stream the sealed file or thumbnail as `application/octet-stream` with its `Content-Length` and `Cache-Control: private, max-age=31536000, immutable`, safe because an id is never reused; an invalid id, another account's id, a missing thumbnail or a missing file answers 404 `NOT_FOUND`.
`DELETE /api/media/{id}` deletes the row and then the files and answers 204, or 404 `NOT_FOUND` when the account has no such item.
`users.media_bytes` is the sum of `bytes` and `thumb_bytes` of the account's rows, kept by the statement-level triggers `media_bytes_insert` and `media_bytes_delete` (`count_media_bytes`); the upload checks it under the user row's lock, and it is separate from `users.storage_bytes`, so photos and audio never count toward the text cap.
A day's items have no foreign key to `daily_entries`, so they stay when the day's text is cleared or a restore replaces the day; a thought's items reference `thoughts(user_id, id)` (`thoughts_user_id_id_key`) with `ON DELETE CASCADE`, so deleting the thought or a restore, which replaces every thought, deletes them.
Erasing the journal on a password reset (`eraseJournal`) deletes every row, and account deletion cascades from `users`; the sweep then removes the files within two hours.

## Migrations

Migrations in `apps/api/db/migrations/` are applied in order by Compose before the API starts.
Migration `000008` adds the reminder columns (`reminder_time`, `reminder_time_zone`, `reminder_sent_on`) on `app_settings` and the `push_subscriptions` table (endpoint, owner, `created_at`).
Migration `000009` adds `journal_versions` with a composite FK to `daily_entries` and `ON DELETE CASCADE`; its down (`DROP TABLE`) is a safe rollback because the table holds only derived data.
Migration `000010` truncates `thoughts.created_at` to milliseconds, and `CreateThought` stores it truncated, so the memories cursor (millisecond `createdAt` plus id) matches stored values exactly; its down is a no-op.
Migration `000011` adds `reminder_sent_time`, the reminder time the day's claim was for, backfilled from `reminder_time` where `reminder_sent_on` is set.
Migration `000012` adds `id`, `created_at`, `last_seen_at` and `device_label` to `sessions` (existing rows get `expires_at` minus 30 days and an empty label) and an index on `sessions.user_id`; its down drops them.
Migration `000013` adds the two-factor columns on `users` and the `recovery_codes` table (see Accounts and security); its down drops them.
Migration `000014` creates the `pg_trgm` extension, adds the stored generated `search_vector` columns on `daily_entries` and `thoughts`, and indexes them and the lowercased text for search (ADR 0063), all of which `000019` drops again; its down drops the indexes, the columns and the extension.
It rewrites both tables under their locks, about half a second per MB of entry and thought text, so the release that carries it is deployed with the api and web stopped (README "Deploy" step 5) once the database holds more than a few MB of text.
Migration `000015` creates `reminder_claims` (cascading from `users`) and backfills a done claim from each `reminder_sent_on` and `reminder_sent_time` pair; the API no longer reads or writes those two columns, which a later contract release drops.
Its down copies each user's latest claim back into the two columns before dropping the table, so a rollback by `down` keeps today's reminders sent and forgets only the earlier times of a day.
An API from before `000015` running against the new schema (the seconds of an additive deploy, or an additive rollback) does not see `reminder_claims`, so a user inside their window then can get a second reminder.
Migration `000016` adds `mail_daily_counts` (`day` date primary key, `sent` above 0), the daily mail count (see Operations); its down drops it, losing only the current day's count.
Migration `000017` adds `users.storage_bytes`, the `count_storage_bytes` function and its insert, update and delete triggers on the five counted tables, and backfills every account (see Storage cap); its down drops them, a safe rollback because the column holds only derived data.
Migration `000018` adds `users.passkey_handle` and the `passkeys` and `passkey_ceremonies` tables (see Accounts and security); its down drops them, losing every passkey, so a rollback means everyone adds their passkeys again.
Migration `000019` is end-to-end encryption (ADR 0076): `auth_version`, `encryption_state`, `key_version`, `key_password`, `key_recovery` and `content_rev` on `users`, `pending_password_hash` and `pending_key_password` on `account_tokens`, and `words` and `excerpt` on `daily_entries`, `journal_versions` and `thoughts`, which it fills from each row's plain text (`plain_word_count` and `plain_excerpt`) and the browser replaces when it seals the row.
It also adds `is_envelope`, drops the search columns, their indexes and `pg_trgm` and the unique index on thought type names, widens the text checks of type names, thought and wishlist titles and categories to envelope lengths, and makes `count_storage_bytes` count excerpts and move `content_rev`.
Existing accounts start with `auth_version` 0, new ones with 1, and both with `encryption_state` `none`.
It drops columns the previous api reads, so it is not additive, and its down drops the wrapped keys, so once any account has keys a rollback by `down` leaves that journal unreadable for good.
Migration `000020` is photos and audio (ADR 0077): `users.media_bytes`, the unique constraint `thoughts_user_id_id_key` on `thoughts (user_id, id)`, the `media` table with its checks (the id's form, the kind, exactly one owner, a thumbnail on photos only, and `meta` an envelope of at most 4096 bytes), the partial indexes `media_user_date` and `media_user_thought`, and `count_media_bytes` with its insert and delete triggers.
It is additive, and its down drops all of them, which loses every item's row; an api with media then sweeps the files away an hour after it next runs, so a rollback by `down` loses every photo and recording.
Old data is kept as read-only archives under ignored `data/` (and in the separate `daybook-local` volume where one still exists); the app does not use them.

## Releases and the version handshake

Releases follow expand-then-contract: the new API must accept the previous web build's requests, and a contract step (dropping a column or table, removing a route or field) ships at least two releases and 30 days after its expand step.
Open tabs keep running old web code, and the service worker gives them no new code, so an old tab can send a request the new API refuses (it shows "Not saved" and keeps the draft) or be forced to reload by Next on a missing chunk (untested).
Every web request carries `X-Daybook-Contract` (`API_CONTRACT` in `apps/web/lib/api.ts`).
A POST, PUT, PATCH or DELETE on the protected routes whose header is below `max(Options.MinWebContract, minWebContract)` (`handler.go`; a missing or unparseable header counts as 0) gets 426 `client_outdated` ("Dearo has been updated. Reload to continue."), after the Origin and session checks; health, auth and account routes and every read are never refused.
Bump `minWebContract`, `API_CONTRACT` and `CONTRACT` in `scripts/load-test.mjs` together, in the release that stops accepting the previous web build's writes; all three are 1 today, raised with end-to-end encryption so that a tab from before it cannot write plain text.
`test/load-test.test.js` fails `npm test` when `minWebContract` differs from `API_CONTRACT` or the load test's journal writes send another number.
The client's `onOutdated` drives `UpdateBanner`.
Tabs from before the handshake send no header, so after the first bump they get a generic "Not saved".
Expand-then-contract still applies to response shapes, because reads are never refused.
Pending contract step: the full-text version list `GET /api/journal/versions/{date}` serves only tabs of web builds from before `/previews` and `/{id}`.
At least two releases and 30 days after the release that added them, remove that route with `Store.ListJournalVersions` and its query, `writeJSONList`, `daily.JournalVersion`, the `journal-versions.json` fixture with its `JournalVersion` type and `api-shapes.test.ts` entry, and its place in the `heavyReads` list; such an old tab then gets 404 and shows "Unable to load versions." instead of reading a shape it does not know.

## Backup, export and restore

Settings exports and restores are scoped to one account and exclude account records.
`GET /api/backup` answers the sealed schema 5 document (`BackupSchemaVersion`): every text is an envelope as stored, and each day also carries its sealed `excerpt` and plain `words`.
The backup holds no photos or audio; a restore keeps the items of days and deletes those of thoughts (see Photos and audio).
`POST /api/restore` accepts at most 72 MiB (`maxRestoreBodyBytes`), so `GET /api/backup` builds the indented document first and returns 413 `backup_too_large` instead of the document when it is larger; every exported backup is therefore restorable.
The document carries `ETag: "<content_rev>"`, and a request whose `If-None-Match` equals it gets 304 with `Cache-Control: no-store` and no body, after one counter read and without reading the rows; the 304 still takes the heavy-read slot.
`ExportBackup` reads settings, entries, thought types, thoughts and wishlist in one read-only REPEATABLE READ transaction, so a write from another device during the export cannot leave a thought whose type is missing.
`backup.Parse` accepts only schema 5 (400 `invalid_backup` "Unsupported backup schema." otherwise), with every text an envelope within its limit ("Backup contains invalid text."), each day's `words` present, and every wishlist item's `timeframe` `custom`.
The browser makes that document: Settings reads a plain schema 1 to 4 file (`readPlainBackup` in `lib/backup.ts`) and seals it with the journal key (`sealBackup`) before posting it, so a restore never sends plain text.
Settings also exports a year or all entries as Markdown (`dearo-journal-<year|all>.md`, headed `# Dearo journal`), built in the browser from `GET /api/backup?markdown=1` (`loadMarkdownDocument` in `lib/backup.ts`, whose error text the Markdown card shows): that form returns the sealed days only (`ExportJournal`, schema 5, no thoughts or wishlist), as compact unescaped JSON with `Cache-Control: no-store`, no `ETag`, no `Content-Disposition` and no size guard, which the sealed API client opens, so an account whose backup is too large to download can still export its text; the file is plain text and cannot be restored.
The print view (`/print`, ADR 0070) reads the same form and keeps the requested date range in the browser; no API route takes a range.
`GET /api/backup` (both forms), `POST /api/restore`, `POST /api/import`, `GET /api/journal/versions/{date}` and `GET /api/journal/versions/{date}/previews` share one in-flight slot per account (`heavyReads` in `heavy_reads.go`): a second request waits up to `heavyReadWait` (10 s) for the slot, then gets 429 `rate_limited` without a store call, so another device's export does not break conflict recovery or the backup download (a client that disconnects while waiting is dropped silently).
A restore or an import also takes one of `maxConcurrentRestores` (2) server-wide slots, waiting up to `heavyReadWait` and then answering 503 `busy`; it takes both slots before reading its body, because buffering and decoding up to 72 MiB is what uses the memory.
`GET /api/journal/versions/{date}/{id}` reads one text, like `GET /api/journal/{date}`, and takes no slot, so an export never delays opening a version.
Reminder settings and subscriptions are excluded from the per-account export and untouched by restore; journal versions are excluded from the export and cleared by restore (the cascade from `ClearBackupDailyEntries`).

## Journal import

`POST /api/import` (`internal/httpapi/import_routes.go`) takes `{entries: [{date, action, content, excerpt, words}], dryRun}`: 1 to 5000 days (`journalimport.MaxEntries`), `action` `create`, `merge` or `replace`, and at most 72 MiB (`maxRestoreBodyBytes`).
The browser reads every source file, compares it with the opened journal, decides each day and sends only the sealed text to write (ADR 0069); the API never receives a file or plain text, and the action only names the count the day adds to.
`journalimport.Parse` answers 400 `invalid_import` with one message per rule: an invalid or repeated date, a date after tomorrow in the request's zone (`Options.today`), a day whose `content`, `excerpt` or `words` is not a valid sealed day (`daily.SealedEntry`, "Import contains a day Dearo cannot store."), or `words` 0 ("Import contains a day with no text.").
The limiter (`importLimiter`) allows 30 requests per account in 15 minutes (`maxImportsPerWindow`, `importWindow`) and answers 429 `rate_limited` before taking a slot or reading the body; it lives in the API process, so it resets on a restart and is per instance.
A dry run (`Store.PreviewImport`) reads the account's counter and the stored sizes of the sent dates and writes nothing; it answers `{bytes, used, cap}`, the bytes the days would add (pruned copies not subtracted), the counter and the cap.
A commit (`Store.ImportDailyEntries`) checks every date first, then writes the days in order in chunks of at most 256 KiB of sealed text and 250 days (`importChunkBytes`, `importChunkDays`), each chunk in its own `beginCapped` transaction, and answers the sum of the chunks as `{created, merged, replaced}`.
A chunk holds the user's row lock for well under a second of ordinary text, so a journal save on another device waits for one chunk at most, not for the whole batch, which took 11 to 17 s for 5000 days of 8 KB of text in one transaction (ADR 0069).
`journalimport.Plan` writes every sent day and keeps the stored text as a version copy when the stored day has words.
A chunk's writes are four statements whatever its size: `ListDailyEntriesByDates` (sizes and words only), then for the copied days `CopyJournalVersionsForDates` and `PruneJournalVersionsForDates` (keep 20), then `ImportDailyEntries`, an upsert that never moves `updated_at` back, so the statement-level counter triggers run once per statement.
Each chunk then checks the cap like a journal save: a chunk that leaves the account over 56 MiB and larger than before answers 413 `storage_full` and writes nothing of that chunk, and its version copies are not exempt.
A chunk that fails (the cap, a lock wait that answers 503 `busy`, a lost connection) keeps the chunks committed before it; resending the batch writes those days again and adds a version copy of each.
`TestPreviewImportWritesNothingAndMatchesTheCommittedGrowth` holds the preview's bytes equal to the counter growth of the commit.

## Storage cap

Each account is capped at 56 MiB (`maxUserStorageMiB` in `postgres/storage.go`, which `NewStore` sets as the store's `storageCap`; a test lowers the cap on its own store).
Photos and audio have their own counter and 1 GiB limit (`media.MaxAccountBytes`, which a test lowers through the store's `mediaCapBytes`) and are not part of this cap.
An account's size is `users.storage_bytes`: the byte length of the stored envelopes, which are `daily_entries` and `journal_versions` content and excerpt, thought title, content and excerpt, wishlist title, notes and category, and thought type names, plus 256 bytes per row.
The statement-level triggers of `count_storage_bytes` (migration `000017`, extended by `000019`) on those five tables add each insert, update and delete to the counter in the writer's transaction, cascades included (ADR 0067).
`UserStorageBytes` in `db/queries/storage.sql` computes the same sum from the rows, and `TestStorageBytesCounterMatchesTheSum` compares the two after every step of a randomized run of every write kind, restores and account deletions included.
Restore sets `daybook.recount_storage` for its transaction, so the triggers skip its row-by-row inserts, and then sets the counter once from `UserStorageBytes`.
Every write to those tables takes the user's row lock before its rows (capped writes and the journal import in `beginCapped`, the thought, thought type and wishlist deletes and `DeleteJournalVersions` in `withUserLock`, restore with `LockBackupUser`, account deletion by deleting the user row), so the trigger's update of the user row cannot deadlock with another write of the account.
The eight covered writes (journal save, journal import, thought type create and rename, thought create and update, wishlist create and update) run in a transaction under the user's row lock, read the counter before and after the write, and return 413 `storage_full`, with a message built from the constant, when they leave the account over the cap and larger than it was; a write that does not grow the account always succeeds, and deletes and restore are not checked.
In a journal save the 10-minute interval copy is skipped when `before + len(content) + len(excerpt) + 256` passes the cap, `other` and growing `snapshot` copies are refused, and copies for clear and halving (the new `words` 0 or under half the old) and a `snapshot` whose envelope is not longer than the old are exempt (so undo works at the cap) only up to twice the cap, with the overshoot bounded by 20 versions per day.
The transaction sets `lock_timeout` to 3 s, and a lock wait that times out returns 503 `busy` with the transaction rolled back, so autosave retries it, a new thought's first POST included.
`TestStorageCapFixture` writes the cap in MiB and the 413 message to `postgres/testdata/storage-cap.json` and fails while that file is missing or stale; `help.test.ts` and `docs.test.ts` (this section and ADR 0020) compare their copy of the number with the file, and the handler test and the `storage_full` e2e test build the message from `ErrStorageFull` or the file, so changing the constant fails every stale copy.
