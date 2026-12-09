# End-to-end encryption, photos, audio and location

Status: draft for owner review (2026-12-09).
The owner chose four directions on 2026-12-09, recorded under "Owner answers"; the remaining calls are under "Open questions" and "Decisions (owner may override)".
Mood check-in stays out (`2026-11-07-mood-check-in-design.md` is not built, and the owner said it is not necessary).

## Problem

Dearo's landing page says "Entries are not end-to-end encrypted. The operator can technically read them but does not."
That sentence is the biggest reason a careful person would pick another journal: a database dump, a stolen restic snapshot, a leaked VPS disk or a curious operator all read every journal in plain text.
Dearo also holds only text, so people coming from Day One or Journey lose their photos, voice notes and places, and nobody can keep the picture or recording that goes with a day.

## Users

- Every Dearo user: their writing becomes unreadable to anyone without their password or recovery key, the operator included.
- People who want to keep a photo, a short voice note or the place they wrote from with a day or a thought.
- The operator: a database or backup leak no longer exposes journals, and `/privacy` can say so.

## Owner answers (2026-12-09)

1. **Unlock:** the account password unlocks the journal; each account also gets a one-time recovery key. A password reset with the recovery key keeps the journal; a reset without it starts an empty journal. A passkey sign-in asks for the password (or the recovery key) once per device.
2. **Server features:** the browser decrypts and does search, On this day text, excerpts and import merging. The server keeps, unencrypted, the dates that have an entry and each day's word count, so reviews, Life in weeks, the streak and "remind me only if I haven't written" keep working on the server.
3. **Existing accounts:** encryption is mandatory. Each user's browser encrypts their journal at their next sign-in, after they save their recovery key. Every journal ends up encrypted.
4. **Media:** encrypted files on a server disk volume beside PostgreSQL, 1 GiB per account, in the nightly restic backup. Photos are resized in the browser; audio clips are at most 10 minutes. Text keeps its own cap.

## Scope

Three phases, each shippable on its own, in this order:

1. **Encryption (E1).** Keys, the new password handling, encryption of every content field, the one-time migration of existing journals, and moving search, excerpts, import merging, backup, Markdown export and print onto decrypted data in the browser.
2. **Photos and audio (E2).** Encrypted attachments on journal days and thoughts.
3. **Location (E3).** An optional, encrypted place on a journal day or a thought.

## Non-goals

- Protection against an operator who changes the code the server sends. Dearo is a web app: whoever serves the JavaScript can serve code that copies keys. E1 protects data at rest (database, disk, backups, logs) and from an operator reading the database; `/privacy` says exactly that.
- Hiding metadata: dates, word counts, timestamps, wishlist dates and status, the number and size of entries, thoughts and attachments, settings (appearance, birth date, reminder time) and account data stay readable by the server.
- Hiding lengths: ciphertext length follows text length (no padding).
- Encrypting drafts on the device: unsent drafts in `localStorage` and the offline page stay plain text on the device, as today.
- Sharing, collaboration, multiple keys per journal, key rotation of the journal key.
- Passkey unlock through the WebAuthn PRF extension (a later feature; noted under Risks).
- Video, files other than photos and audio, image editing, maps drawn inside Dearo, reverse geocoding, importing Day One or Journey attachments.
- Mood check-in.

## Current code this builds on

- Content columns: `daily_entries.content`, `journal_versions.content`, `thoughts.title` and `content`, `thought_types.name`, `wishlist_items.title`, `notes` and `category` (migrations `000003` to `000005`, `000009`).
- Server-side text logic that moves or goes (inventory of 2026-12-09):
  the blank-day predicate of ADR 0019 in 14 SQL statements (`journal.sql`, `read_models.sql`, `reminders.sql`);
  word counts and excerpts (`daily.Preview`, `readmodels.Excerpt`, `countWords`);
  search (`LIKE`, `pg_trgm`, `search_vector`, the `#tag` regex; migration `000014`, ADR 0063);
  the version-copy rules in `postgres/journal.go:56-91` (identical text, "shorter than half");
  thought type name trimming, ordering and the case-insensitive unique index;
  text length `CHECK`s on `thought_types`, `thoughts` and `wishlist_items`;
  import parsing and `journalimport.Classify`;
  restore validation in `internal/backup`.
- Passwords reach the server in 12 request fields (`register`, `sign-in`, `verify`, `reset-password`, `PUT /api/account/password` and `/email`, `DELETE /api/account`, two-factor `setup`, `disable` and `recovery-codes`, passkey `begin` and remove) and are hashed with Argon2id (`internal/auth/password.go`).
- The web API client (`lib/api.ts`) is one closure used by about 40 call sites through `useDaybook().api`; `/api/backup` is a plain link; CSP is set in `apps/web/proxy.ts` and `deploy/Caddyfile` (`img-src 'self' data:`, no `media-src`, no `wasm-unsafe-eval`, no `Permissions-Policy`).
- The version handshake (`X-Daybook-Contract`, `minWebContract`) refuses writes from outdated tabs with 426.

## Behaviour: E1, encryption

### Keys

- **Journal key:** 32 random bytes per account, made in the browser with `crypto.getRandomValues`. It never changes after it is made, except when a reset without the recovery key starts a new journal.
- **Master key:** `PBKDF2-SHA256(password, salt, 600000 iterations)` in WebCrypto, 32 bytes. The salt is `SHA-256("dearo-kdf-v1:" + email)`, with the email trimmed and lowercased exactly as the API stores it, so sign-in needs no extra round trip and reveals nothing about whether an account exists.
- **Auth secret:** `HKDF-SHA256(master key, info "dearo-auth-v1")`, 32 bytes, sent base64url-encoded (43 characters) wherever a password is sent today. The server hashes it with Argon2id as it hashes passwords today; the server never receives the password.
- **Password key:** `HKDF-SHA256(master key, info "dearo-wrap-v1")`, an AES-256-GCM key that encrypts the journal key ("wrapped key").
- **Recovery key:** 20 random bytes, shown as 32 Crockford base32 characters in 8 groups of 4. Its key is `HKDF-SHA256(recovery bytes, info "dearo-recovery-v1")`, which wraps the same journal key a second time.
- The server stores both wrapped keys, the key format version (`1`) and the encryption state per account. Neither the server nor the database ever holds the journal key, the master key, the password or the recovery key.
- The password rules (12 characters to 1024 bytes) are checked in the browser; the server checks that the auth secret is 43 base64url characters.

### Envelopes

- Every encrypted text field holds an envelope: `e1.` followed by base64url of a 12-byte random IV and the AES-256-GCM ciphertext with its tag.
- The additional data binds each envelope to its account and place: `dearo/e1/<user id>/<field>` plus `/<date>` for journal content, versions and excerpts. A server that moves an envelope to another account, field or day makes decryption fail instead of showing the wrong text.
- Encrypted fields: journal content, the journal excerpt, version content and excerpt, thought title, content and excerpt, thought type name, wishlist title, notes and category, and (E2, E3) attachment metadata and location.
- The server accepts only envelopes in those fields for an encrypted account (400 `invalid_input` otherwise) and limits their length to the plaintext limit's encrypted size.

### What the browser sends besides ciphertext

- A journal save sends `{content, excerpt, words, base, snapshot}`: `words` is the browser's word count (the same whitespace split as today's `entryWords`), and `excerpt` is the encrypted first 320 characters with whitespace collapsed (`daily.Preview` today).
- A thought save sends `{typeId, title, content, excerpt, words}`.
- The server stores `words` on `daily_entries`, `journal_versions` and `thoughts`, and copies the excerpt with each version.
- A day is written when `words > 0`. That replaces the ADR 0019 blank predicate in every query, the reminder claim included, and the blank charset parity tests go.
- The "shorter than half" version rule compares `words` with the stored day's `words`. The identical-text check goes (ciphertext always differs); the editor already saves only on change.

### Device unlock

- After a successful unwrap, the browser imports the journal key as a non-extractable `CryptoKey` and keeps it in IndexedDB (`daybook-keys`, keyed by user id), so the journal stays unlocked on that device until sign-out, the way the session stays signed in.
- Sign-out, account deletion and a 401 with another user's id delete the stored key with the drafts.
- Password sign-in: the sign-in answer carries the account's encryption state and wrapped keys; the form unwraps with the password it already holds, stores the key, then does the full page load (ADR 0033).
- Passkey sign-in, or any page load with no stored key: the shell shows "Unlock your journal" with a password field and a "Use your recovery key" link. Unlocking does not call the sign-in route; it reads `GET /api/encryption/keys` and unwraps in the browser. Five wrong attempts add a 30-second wait in the page (the real limit is the KDF cost).

### Sign-up, verification and password changes

- Sign-up sends the auth secret. The account has no keys yet.
- Verification already asks for the password. After it succeeds, the verify page shows "Save your recovery key" (copy, download as a text file, and type the last group back to continue), makes the journal key, posts both wrapped keys to `POST /api/encryption/setup`, stores the device key, then loads `/dashboard`.
- Password change sends the old and new auth secrets and the journal key wrapped with the new password key, in one request; everything else about it (sessions, passkeys, push) stays as today. The recovery wrap does not change.
- Email change sends the current auth secret and, because the salt is the email, the new auth secret and new wrapped key for the new address; the API holds them with the pending email-change token and applies them, in the same transaction, when the link is confirmed.
- Reset password: the reset page first asks "Do you have your recovery key?".
  - Yes: the page reads the recovery-wrapped key with the reset token (`POST /api/auth/reset-password/key`, which does not use the token up), unwraps it with the typed recovery key, and posts the new auth secret with the journal key wrapped for the new password. The journal is kept.
  - No: the page explains that the journal cannot be opened without the old password or the recovery key, and asks the person to type `erase my journal`. The reset then deletes every entry, version, thought, thought type, wishlist item and attachment of the account in the same transaction, clears the keys, and the next sign-in sets up a new journal with a new recovery key.
- Account → Security gains "Recovery key": "Make a new recovery key" (asks for the password, rewraps, shows the new key once; the old key stops working).

### Moving existing accounts (mandatory)

- Accounts from before E1 have a password hash of the raw password (`auth_version` 0).
- Sign-in sends the auth secret. For an `auth_version` 0 account the API answers 409 `password_upgrade` without checking anything; the form then sends `{email, password, authSecret}` once, the API checks the raw password against the old hash, stores the Argon2id hash of the auth secret, sets `auth_version` 1 and starts the session in one transaction. `verify` does the same for accounts that signed up before E1 and never verified. A reset sets `auth_version` 1 directly. The 409 tells whoever asks that an old account exists for that email; it is limited by the sign-in rate limits and the bot check, and disappears once every account has moved.
- After that sign-in, an account with encryption state `none` sees "Encrypting your journal" before anything else: save the recovery key, then the browser encrypts.
  1. `POST /api/encryption/begin` with both wrapped keys sets the state to `migrating`; product writes from any other tab answer 409 `encryption_in_progress`.
  2. The browser reads plaintext rows in pages of at most 2 MiB (`GET /api/encryption/plain?kind=entries|versions|thoughts|types|wishlist&after=…`), encrypts them, computes words and excerpts, and sends them back (`PUT /api/encryption/rows`). The API replaces a row only while it is still plain text and its `updated_at` is the one read, so the step is safe to repeat after a closed tab or a lost connection.
  3. `POST /api/encryption/finish` checks that no plaintext row is left, sets the state to `on` and recounts storage.
- A page with a progress bar ("Encrypting 1,204 of 3,650 days") keeps the person informed; closing it and signing in again resumes where it stopped.
- Version history is encrypted too, so nobody loses earlier copies.
- Plaintext copies remain in PostgreSQL's free space and WAL until reused, and in restic snapshots until they expire (7 local days, the off-server retention). `/privacy` says so, and states the date after which no backup holds plain text.

### Features that move into the browser

- **Search:** the palette loads the account's encrypted snapshot (`GET /api/backup`, the ciphertext form) once, caches it in IndexedDB with the account's `content_rev` as its `ETag`, and decrypts in memory. A later search sends `If-None-Match` and gets 304 when nothing changed. The search rules stay the same (words in any order, prefix match, `#tag`, date range, sections, 10 per section with "more"), implemented in TypeScript. `GET /api/search` and the `q` filter of `GET /api/thoughts` go away.
- **Memories and On this day:** the routes stay and keep their paging; they return encrypted excerpts and server-side `words`, and the browser decrypts each excerpt.
- **Home, week and year:** unchanged except that excerpts and thought labels are decrypted.
- **Thoughts:** the list loads every thought (it already does without `q`) and filters by text and type in the browser; type names are sorted and checked for duplicates in the browser.
- **Version history:** previews return `{id, savedAt, words, excerpt}` with an encrypted excerpt.
- **Import:** the browser reads the stored entries for the imported dates (from the snapshot), runs today's `Classify` rules in TypeScript, and sends each day's final encrypted text with its action (`create`, `replace`, `merge`). The server writes them in its bounded chunks, copies versions for replaced and merged days, and keeps the cap and the rate limit. The dry run becomes a browser-only preview.
- **Backup:** "Download a backup" fetches the ciphertext backup, decrypts it and saves a plain JSON file (schema 5: schema 4 plus `location`), so a backup stays readable and portable. Restore reads a plain backup (schema 1 to 5), encrypts every field in the browser and posts the encrypted document; the API checks envelopes, not text.
- **Markdown export and print:** decrypt the journal-only read in the browser.

### Storage and limits

- Encryption and base64 make stored text about a third larger, so the text cap grows from 40 MiB to 56 MiB, the per-day limit and the restore body limit grow by the same factor (restore to 72 MiB), and the stored size counts ciphertext as the triggers already do.
- `users.content_rev` grows on every write to a content table (the storage trigger already runs there) and is the snapshot's `ETag`.
- The `search_vector` columns, the `pg_trgm` indexes and the extension are dropped; they would index ciphertext.

## Behaviour: E2, photos and audio

- A journal day and a thought get "Photos and audio" under the text: Add photo, Record audio, Add audio file. In read mode and on the print page they show under the text.
- **Photos:** the browser decodes the picture (`createImageBitmap`), scales its longest side to at most 2048 px, re-encodes it as JPEG at quality 0.85 (this drops EXIF data, including the camera's GPS position) and makes a 320 px thumbnail the same way. A picture the browser cannot decode (HEIC on Chrome, for example) shows "This browser can't open that picture. Try a JPEG or PNG, or add it from the phone that took it."
- **Audio:** `MediaRecorder` records Opus in WebM, or AAC in MP4 where WebM is not offered (Safari), for at most 10 minutes, with a visible timer and Stop. An audio file up to 25 MiB can also be added.
- Each attachment is encrypted in the browser with the journal key: the file, the thumbnail and a metadata envelope (`{type, width, height, duration, name}`). The browser chooses a random 128-bit id, which is part of the additional data, so the server cannot swap files.
- Display: the browser fetches the ciphertext, decrypts it, and shows it from a `blob:` URL that is revoked when the view closes.
- Limits: 25 MiB per encrypted file, 1 GiB per account (`users.media_bytes`), 413 `media_full` with "Your photos and audio are full (1 GiB). Delete some to add more."
- Deleting a thought deletes its attachments. Deleting a journal day's text does not; attachments are deleted one by one ("Delete" with Undo). Restore keeps day attachments and deletes thought attachments (restore gives thoughts new ids), and its confirmation says so.
- The per-account JSON backup does not include attachments. Settings gains "Download photos and audio", a ZIP built in the browser from decrypted files, named by date.

## Behaviour: E3, location

- A journal day and a thought get "Add place". "Use my location" calls `navigator.geolocation.getCurrentPosition` once (not watching, 15 s timeout, no high accuracy); the place can also be typed with no position.
- Stored as one encrypted envelope (`{lat, lon, accuracy, label}`, coordinates rounded to 4 decimals, about 11 m) on the day or the thought; "Remove place" deletes it.
- Shown as the label, or the rounded coordinates when there is none. "Open in OpenStreetMap" opens `https://www.openstreetmap.org/?mlat=…&mlon=…` in a new tab only when selected; Dearo itself loads no map and calls no geocoder.
- Search matches place labels; backup, Markdown and print include them.

## API

E1 (all behind the session unless noted; writes need the Origin and contract checks):

- `GET /api/auth/me` adds `encryption: "none" | "migrating" | "on"`.
- `POST /api/auth/sign-in` and `/verify` answer 409 `password_upgrade` for `auth_version` 0 accounts and accept `authSecret` with `password`; a successful sign-in adds `{encryption, keys: {password, recovery} | null}`.
- `POST /api/auth/reset-password/key` (public, `{token}`) answers `{recovery}` or 400 `invalid_token`; `/reset-password` takes `{token, password, keys?: {password}, erase?: true}`.
- `PUT /api/account/password` takes `{currentPassword, newPassword, keys: {password}}`; `PUT /api/account/email` takes `{email, currentPassword, newPassword, keys: {password}}`.
- `GET /api/encryption/keys` answers `{version, password, recovery}`; `POST /api/encryption/setup` (state `none`, empty journal) and `/begin` (state `none`) take `{password, recovery}`; `PUT /api/encryption/recovery` (`{currentPassword, recovery}`) replaces the recovery wrap.
- `GET /api/encryption/plain`, `PUT /api/encryption/rows`, `POST /api/encryption/finish` as above, only in state `migrating`.
- Journal, thought, thought type, wishlist, restore and import bodies carry envelopes plus `words` and `excerpt` where listed; `GET /api/backup` answers the ciphertext form with `ETag`; `GET /api/search` is removed.
- The web contract goes to 1 (`minWebContract`, `API_CONTRACT`, the load test), so an open tab from before E1 cannot write plain text.

E2: `POST /api/media` (raw body; `id`, `kind`, `owner`, `date` or `thoughtId` in the query; metadata envelope and thumbnail as separate parts of a small multipart body), `GET /api/media?date=|thoughtId=` (list), `GET /api/media/{id}` and `/{id}/thumb` (ciphertext, `Cache-Control: private, max-age=31536000, immutable`), `DELETE /api/media/{id}`.

E3: `PUT /api/journal/{date}/place` and the thought save's `place` field take an envelope or null.

## Data

E1 migration `000019`: `users.auth_version`, `encryption_state`, `key_version`, `key_password`, `key_recovery`, `content_rev`; `words` on `daily_entries`, `journal_versions` and `thoughts`; `excerpt` on `daily_entries`, `journal_versions` and `thoughts`; pending auth secret hash and wrapped key on the email-change token; the text `CHECK`s and the type name unique index replaced by length checks sized for envelopes; `search_vector`, the search indexes and `pg_trgm` dropped; `count_storage_bytes` and `UserStorageBytes` count the new columns. Existing rows get `words` and excerpts from their plain text inside the migration, so reviews are right before anyone moves.

E2 migration `000020`: `media` (`id` text primary key, `user_id`, `kind`, `owner`, `entry_date`, `thought_id` with a composite cascade to `thoughts`, `bytes`, `meta`, `created_at`), `users.media_bytes`. Files live at `$DAYBOOK_MEDIA_DIR/<user id>/<id>` and `<id>.thumb` on the `daybook-media` volume, written to a temporary name and renamed; the hourly purge removes files without a row.

E3 migration `000021`: `place` on `daily_entries` and `thoughts`.

## Security and privacy

- Threat model in one line: E1 protects journals at rest and from reading the database; it does not protect against a changed server that serves different code.
- The server never receives the password, the master key, the journal key or the recovery key.
- PBKDF2 at 600,000 iterations is the native choice; an Argon2id upgrade needs WebAssembly and `'wasm-unsafe-eval'` in the CSP, and the key format version leaves room for it.
- Anyone holding a wrapped key (a database thief) can try passwords offline at PBKDF2 cost; the 12-character minimum stays.
- A person who controls the email inbox can no longer read the journal through a reset, but can erase it; `/help` and the reset page say so, and the reset email says "If you didn't ask for this, ignore this email; your journal is unchanged."
- CSP gains `img-src 'self' data: blob:` and `media-src 'self' blob:`; `Permissions-Policy: camera=(), microphone=(self), geolocation=(self), payment=(), usb=()` is added in Caddy and `proxy.ts`.
- `/privacy`, `/help`, `/terms` where needed, and the landing page's "Who can read it" are rewritten: entries, thoughts, wishlists, photos, audio and places are end-to-end encrypted; dates, word counts, sizes and settings are not; the operator cannot read the content but serves the app, so it relies on the operator not changing the code.
- Logs keep carrying no content (ADR 0051).

## Accessibility

- The recovery key is shown as text that can be selected, copied and read by a screen reader group by group, with Copy and Download buttons named by their visible text (ADR 0075).
- The encrypting progress uses a `progressbar` with a text equivalent; recording audio announces "Recording" and the elapsed time politely; photos take an optional caption used as alt text, otherwise "Photo from <day>".

## Acceptance criteria

- After E1, a database dump contains no journal, version, thought, type name, wishlist or place text of an encrypted account, checked by a Go test that writes known text through the web flow's envelopes and searches every text column for it.
- Server request logs and the API never receive a password; a Go test checks that sign-in refuses a body whose `password` is not an auth secret for an `auth_version` 1 account.
- A user signs in with a password on a new device and reads their journal; signs in with a passkey and must unlock; changes password and still reads; resets with the recovery key and still reads; resets without it and gets an empty journal after typing the confirmation.
- An existing plaintext account signs in, saves its recovery key, is encrypted, and keeps every entry, version, thought, type and wishlist item; closing the tab half way and signing in again finishes the job.
- Search, On this day, memories, week and year reviews, Life in weeks, streak, reminders, import with each policy, backup, restore, Markdown export and print give the same results as before for the same journal.
- E2: a photo and a recording are added, shown, printed (photos), downloaded in the ZIP and deleted; the 25 MiB and 1 GiB limits answer 413; files on disk are ciphertext.
- E3: a place is added from the device and by typing, shown, searched, exported and removed; no request leaves for a third party unless "Open in OpenStreetMap" is selected.

## Risks

- Forgetting both the password and the recovery key loses the journal for good. This is the price of the design and the setup screen says it plainly.
- Mandatory migration in the browser: a very large journal on a slow phone takes minutes; it resumes, and the progress says how far it is.
- Removing server search and moving it to a cached snapshot costs a first download of up to about 56 MiB per device.
- Passkey users type their password once per device; the WebAuthn PRF extension could remove that later where supported.
- Legacy sign-in reveals whether a pre-E1 account exists for an email until it moves.
- Disk use grows with media; the disk alert and `scripts/usage` must watch the media volume.

## Open questions

1. Reset without the recovery key: erase the journal at once (this spec), or keep the locked journal for 30 days so the old password can still open it?
2. Media in the per-account backup: a separate "Download photos and audio" ZIP that cannot be restored (this spec), or a full ZIP backup (JSON plus files) that restore accepts?
3. Should the encrypted-account migration also run for accounts nobody signs in to, or may those stay plain text until their owner returns (this spec: they stay until then, and `/privacy` says so)?

## Decisions (owner may override)

1. PBKDF2-SHA256 600,000 iterations in WebCrypto, no new dependency; no Argon2id WebAssembly.
2. The salt is derived from the email, so sign-in needs no extra request.
3. The server never receives the password: every password field carries the auth secret from E1 on.
4. AES-256-GCM with a random 96-bit IV per write, additional data binding account, field and date.
5. A recovery key of 160 bits in Crockford base32.
6. The journal key stays unlocked on a device until sign-out, as a non-extractable key in IndexedDB.
7. Dates, word counts, timestamps, wishlist dates, progress and status, settings and sizes stay plaintext; lengths are not padded.
8. Drafts and the offline page stay plain text on the device.
9. Search runs in the browser on a cached, encrypted snapshot.
10. The text cap grows to 56 MiB for ciphertext overhead; media has its own 1 GiB cap and 25 MiB per file.
11. Photos are re-encoded to JPEG (2048 px, quality 0.85), which drops EXIF.
12. Audio is recorded in the browser's native format, at most 10 minutes.
13. Location is rounded to 4 decimals, no map tiles and no geocoder inside Dearo.
14. The web contract goes to 1 with E1.
