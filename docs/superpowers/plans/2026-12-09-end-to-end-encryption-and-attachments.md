# End-to-end encryption, photos, audio and location plan

Spec: `docs/superpowers/specs/2026-12-09-end-to-end-encryption-and-attachments-design.md`.
Each phase ends green on `bash scripts/ci.sh` and is committed on its own; E2 and E3 start only after E1 is merged.

## E1: encryption

1. **Crypto library.** `apps/web/lib/crypto.ts`: email salt, PBKDF2 master key, HKDF auth secret and password key, recovery key (make, format, parse with Crockford base32), wrap and unwrap of the journal key, `seal`/`open` of envelopes with the additional data rules, `entryWords` and excerpt reuse. `apps/web/lib/device-key.ts`: IndexedDB store, load and forget. Unit tests with fixed vectors (`apps/web/test/crypto.test.ts`) run in Node's WebCrypto.
2. **Go envelope rules.** `apps/api/internal/envelope/`: `Valid(s, maxPlain)` (prefix, base64url, minimum and maximum length) and the encrypted size of a plaintext limit; tests.
3. **Migration `000019`.** Columns of the spec's Data section; backfill `words` and plain excerpts from existing text (SQL mirrors of `daily.Preview`, checked by a Go test against the Go functions on the same rows); replace the text `CHECK`s and the type name index; drop `search_vector`, the search indexes and `pg_trgm`; `count_storage_bytes`, `UserStorageBytes` and `content_rev`; up, down 1, up. Regenerate sqlc.
4. **Auth secret and legacy upgrade.** `internal/auth`: `auth_version`; the 409 `password_upgrade` path in sign-in and verify; `authSecret` format check; password change, email change (pending hash and wrapped key on the token), reset with `keys` or `erase`, `reset-password/key`; sign-in and `me` answers carry `encryption` and keys. Go tests, including "the server never accepts a raw password for an upgraded account" and the race rules of ADR 0003 and 0004.
5. **Encryption routes.** `internal/httpapi/encryption_routes.go` and `internal/postgres/encryption.go`: keys, setup, begin, plain pages, rows (only plain rows with the read `updated_at`), finish (no plain row left, recount), recovery; `encryption_in_progress` and `encryption_required` gates on product writes; tests including a resumed migration and a concurrent write.
6. **Product routes on envelopes.** Journal save with `words` and `excerpt` and the word-based version rules; thoughts with `excerpt` and `words`; types without server trimming, ordering or uniqueness; wishlist without the plaintext default category; every blank predicate becomes `words > 0` (reminders included); memories, on-this-day and previews return encrypted excerpts; remove `/api/search` and the thoughts `q`; backup in ciphertext with `ETag` from `content_rev`; restore checks envelopes (schema 5); import takes per-day actions; caps to 56 MiB, per-day and restore limits scaled; `minWebContract` 1. Update the shape fixtures and every affected Go test; delete the ADR 0019 parity tests.
7. **Web key flows.** Sign-in (auth secret, 409 upgrade retry, unwrap, store), sign-up, verify with "Save your recovery key", passkey sign-in to `/unlock`, `/unlock` page, password and email change, reset with and without the recovery key, Account → Security "Recovery key", sign-out and deletion forget the device key. Unit tests for the pure parts; e2e for sign-in, unlock and reset.
8. **Encrypting existing journals.** `/encrypt` page and `lib/migrate.ts`: setup, begin, pages, rows, finish, resume, progress; the shell routes `none` and `migrating` accounts there and locked devices to `/unlock`.
9. **Encrypted API client.** `lib/sealed.ts`: seal and open helpers per type (entry, thought, type, wishlist, memory item, version preview), used by every caller listed in the web inventory; `API_CONTRACT` 1.
10. **Browser features.** `lib/snapshot.ts` (IndexedDB cache with `If-None-Match`), `lib/local-search.ts` (today's search rules over the decrypted snapshot) for the palette; thoughts text and type filter; type sort and duplicate check; import classify in TypeScript (port of `journalimport.Classify` with its tests) and the browser preview; backup download (decrypt to plain schema 5), restore (encrypt), Markdown export and print on decrypted data.
11. **CSP and headers.** `img-src blob:`, `media-src 'self' blob:`, `Permissions-Policy` in `proxy.ts` and `deploy/Caddyfile`; tests.
12. **Words and pages.** Landing "Who can read it", `/privacy`, `/help` (recovery key, reset, unlock), reset email text; `legal.test.ts` and `help.test.ts`.
13. **Docs.** ADRs: end-to-end encryption and its threat model, the auth secret and legacy upgrade, browser search on a snapshot, word counts as the written-day signal (supersedes 0019), amend 0020, 0022, 0024, 0063, 0064, 0067, 0069; `docs/codebase/*.md`; README.
14. **Verify.** `bash scripts/ci.sh` (Docker), e2e against a throwaway Compose project including a seeded plaintext account that migrates; commit.

## E2: photos and audio

1. Migration `000020`, `media` store, files on `DAYBOOK_MEDIA_DIR`, purge of orphan files, `users.media_bytes`, caps; Go tests with a temporary directory.
2. Routes `POST/GET/DELETE /api/media`, thumbnails, cache headers; Compose volume `daybook-media`; restic and usage scripts include it.
3. Web: `lib/media.ts` (resize, re-encode, thumbnail, record, seal, open, object URL lifetime), the "Photos and audio" strip for days and thoughts, read mode and print, "Download photos and audio" ZIP (`lib/zip.ts`, stored entries, no compression).
4. Privacy and help text, ADR, docs, verify, commit.

## E3: location

1. Migration `000021`, place routes and thought field, storage counting; Go tests.
2. Web "Add place", display, search, backup, Markdown and print; privacy text, ADR, docs, verify, commit.
