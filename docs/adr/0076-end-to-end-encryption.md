# 0076. Journals are encrypted in the browser, and the server keeps only envelopes, dates and word counts

Status: Accepted.
Recorded: 2026-12-09.
Related: [0020](0020-storage-cap.md), [0063](0063-search-and-on-this-day-indexes.md), [0067](0067-storage-counter.md), [0069](0069-journal-import.md), [0070](0070-print-in-the-browser.md), [0071](0071-passkeys.md).
Spec: `docs/superpowers/specs/2026-12-09-end-to-end-encryption-and-attachments-design.md`.

## Context

Journal text was stored in plain text, so a database dump, a leaked disk or backup, or a curious operator could read every journal.
The server also searched, excerpted and merged that text, so encryption moves work to the browser.
A web app cannot protect against an operator who changes the code it serves; encryption protects data at rest and from reading the database.

## Decision

The browser derives everything from the password and the normalized email: PBKDF2-SHA-256 with 600,000 iterations over the salt `SHA-256("dearo-kdf-v1:" + email)` gives a master key, and HKDF gives the auth secret (`dearo-auth-v1`, 43 base64url characters) and the wrap key (`dearo-wrap-v1`).
The auth secret is what every password field sends; the server hashes it with Argon2id as before and never sees the password.
A random 32-byte journal key encrypts content; it is stored wrapped twice, by the wrap key (`key_password`) and by a one-time recovery key (`key_recovery`, HKDF `dearo-recovery-v1`), and the server cannot unwrap either.
Every content field is an envelope, `e1.` plus base64url of IV, AES-256-GCM ciphertext and tag, with associated data `dearo/e1/<userId>/<field>[/<date>]`, so an envelope cannot be moved to another account, field or day.
The server keeps in plain text only what its own features need: dates, each day's, version's and thought's word count (a day counts as written when `words > 0`), goal dates and progress, and settings.
The browser sends `words` and an encrypted excerpt with each text; the server checks envelope shape and limits, not text.
Accounts move through `encryption_state` none, migrating, on: product writes answer 409 until it is on, a new account sets up keys before its first write, and an existing account seals its own rows page by page from the browser (`/api/encryption/plain`, `/rows`, `/finish`), each sealing guarded by the row's `updated_at` so a concurrent edit is never overwritten.
A session needs `auth_version = 1`; a pre-encryption account signs in once with its raw password plus the auth secret, and that sign-in replaces the stored hash in the same transaction.
A password reset with the recovery key keeps the journal; without it, the person types "erase my journal" and the reset erases the journal before setting the new password, because nothing else can unlock it.
Search, import merging, backup, restore, Markdown export and print run on decrypted data in the browser: `GET /api/search` and the thoughts `q` filter are gone, `GET /api/backup` answers the encrypted snapshot with an `ETag` built from the account's `content_rev` (and, since ADR 0097, the backup format version), and the browser caches that snapshot (its writing as ciphertext; its dates, word counts, goal progress and settings in plain form) beside the device key in IndexedDB until sign-out or a lost session.
The downloaded backup is plain JSON (schema 4) decrypted in the browser, so it stays readable and portable; restore reads schema 1 to 4 and encrypts in the browser before posting schema 5.
The journal key is kept on the device as a non-extractable `CryptoKey` so the journal stays unlocked until sign-out, the way the session does; a passkey sign-in on a new device asks for the password once.

## Consequences

A database, disk or backup leak no longer exposes journal text of an encrypted account; dates and word counts still show when and how much someone wrote.
Forgetting both the password and the recovery key loses the journal, and `/privacy` and Help say so.
Encrypted text is about a third larger, plus its excerpt, so the storage cap rose from 40 to 56 MiB (ADR 0020).
The first search on a device downloads the whole encrypted journal, and so does the first search after any save, because every save moves the `ETag`; a search with nothing written since sends `If-None-Match` and gets 304.
The search window therefore searches the snapshot saved on the device at once and swaps in the fresh one when it arrives, so its results can be out of date for the seconds the download takes; the import and the backup download always wait for the fresh one.
Plain text written before encryption can stay in PostgreSQL free space, WAL and restic snapshots until they are reused or expire.
A row whose plain text already looks like an envelope is treated as sealed and stays plain; the pattern needs 38 unbroken base64url characters after `e1.`, which journal text practically never is.
