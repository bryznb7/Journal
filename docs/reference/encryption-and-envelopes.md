# Encryption and envelopes

Use this page to look up what an envelope is, which fields hold one, and what the encryption routes do.
For the reasons, read [What the server can and cannot read](../explanation/architecture.md#plaintext-stays-inside-the-boundary).
Each route's parameters, body and answers are in the [HTTP API reference](openapi.yaml).

## Envelopes

- Journal text, version copies, thought titles and text, thought type names, wishlist titles, notes and categories, and places reach the API only as envelopes the browser sealed with the account's journal key, which the server never holds (ADR 0076; the keys and sign-in side are in [Journal keys and password resets](journal-keys-and-password-resets.md)).
- An envelope is `e1.` plus unpadded base64url of a 12-byte IV, the AES-256-GCM ciphertext and its 16-byte tag, bound by its associated data `dearo/e1/<user id>/<field>[/<scope>]` to one account, field and, for journal text and a day's place, day.
- `internal/envelope` checks only the shape: the prefix, the base64url alphabet, a length that decodes, and a plain size limit (`MaxDayBytes`, 2 MiB less 1 KiB, for journal, thought and wishlist note text; `MaxExcerptBytes` 1280 for excerpts; `MaxTitleBytes` 800 for thought and wishlist titles; `MaxNameBytes` 200 for type names and categories; `MaxPlaceBytes` 1024 for a place); `TestEnvelopeLimitsFitTheDatabaseChecks` checks that the title, name and category limits fit the column checks of migration `000019`.

## What the browser sends

- `PUT /api/journal/{date}` takes `content` and `excerpt` envelopes and a `words` count (0 to `MaxWordsInDay`) besides `base` and `snapshot` (`daily.SealedEntry`, else 400 `invalid_entry` "Content must be encrypted text."); a thought save takes `content`, `excerpt`, `words` and an optional `title` envelope; a type name, a wishlist title and a category are envelopes, and wishlist notes an envelope or empty.
  Those bodies may be 4 MiB (`maxSealedBodyBytes` in `handler.go`) and the other product bodies 2 MiB (`maxBodyBytes`).
- `daily_entries`, `journal_versions` and `thoughts` keep `words` and `excerpt` beside the envelope: the browser counts the words (a thought's title and text together) and seals a 320-character excerpt with whitespace collapsed, and the server keeps both as sent.
- A day or a thought counts as written when `words > 0`, which every query that used the blank characters of ADR 0019 now reads instead: the streak, the month, the dashboard, the written days, the year review, memories, On this day and the reminder claim.
- Dates, word counts, timestamps, wishlist dates, progress and state, and settings stay plain.
- `GET /api/thought-types` lists the types by id, which is creation order, because the server cannot sort names it cannot read, and two types may share a name; a thought or memory without a type still carries the plain `Uncategorized`.

## The write gate

- `requireEncrypted` (`encryption_routes.go`), which `handler.go` puts inside the contract check, gates every POST, PUT, PATCH and DELETE under `/api/journal/`, `/api/thought` (thoughts and thought types), `/api/wishlist`, `/api/restore`, `/api/import` and `/api/media` (`writesContent`) on the session's `encryption_state`: `on` passes, `migrating` answers 409 `encryption_in_progress` and `none` 409 `encryption_required`, so a plain write never lands in a journal that should be sealed.
- Reads, settings, reminders, push subscriptions and the encryption routes are never gated.

## Encryption routes

- The encryption routes are `encryption_routes.go` over `internal/postgres/encryption.go` and `db/queries/encryption.sql`; setup, begin, sealing and finish each run in one transaction that locks the user row first (`LockEncryptionState`) with a 3 s `lock_timeout`, so a lock wait answers 503 `busy`.
- `GET /api/encryption/keys` answers `{version, password, recovery}`, the two wrapped journal keys, or 404 `no_keys`.
- `POST /api/encryption/setup` (`{currentPassword, password, recovery, types}`) is for an account in `none` with no entries, thoughts or wishlist items: it replaces the thought types with the sealed `types` (at most 50), stores the keys and sets `on`, or answers 409 `journal_not_empty`.
- `POST /api/encryption/begin` takes the same body without `types` and stores the keys with `migrating`, for an account that has writing to seal.
  Both decode the body strictly (400 `invalid_input` "Send your password and both wrapped keys."), check the current password through `Options.CheckPassword` (`auth.Service.CheckPassword` in `main.go`, under the `manage:` limiter: 401 `invalid_credentials`, 429 `rate_limited`), answer 409 `encryption_state` in any other state, and answer 204.
- While the account is `migrating`, `GET /api/encryption/plain?kind=&after=` (`kind` one of `entries`, `versions`, `thoughts`, `types`, `wishlist`; `after` a date for entries and an id otherwise) answers `{kind, rows, after, left, total}`: the next rows of that kind with a field that is not yet an envelope, at most 500 and, for entries, versions and thoughts, about 2 MiB of text (`PageBudget`), the cursor of the last row, the plain rows left in the account and all its rows.
- `PUT /api/encryption/rows` (`{kind, rows}`, at most 500 rows in at most 8 MiB) seals what the browser sent, each row only while it is still plain and, for entries, thoughts and wishlist items, still has the `updatedAt` it was read with, and answers `{sealed}`, the number of rows written.
- `POST /api/encryption/finish` sets `on` and answers 204 once no plain row is left, and 409 `plain_rows_left` otherwise; any of the three in another state answers 409 `encryption_state`.

## Sealed fields and the content counter

- A field counts as sealed when the SQL function `is_envelope` (migration `000019`) matches `^e1\.[A-Za-z0-9_-]{38,}$`, so plain text that happens to match stays as it is (ADR 0076).
- `users.content_rev` grows with every write to the five content tables (in `count_storage_bytes`), with every change to the appearance, accent or birth date in `app_settings` (`move_content_rev_on_settings`, migration `000022`), and with a restore's recount (`SetStorageBytes`), and `GET /api/backup` answers it, after the backup format version, as its `ETag` (see [Backup and restore in the API](backup-and-restore-in-the-api.md)); a media write does not move it.
