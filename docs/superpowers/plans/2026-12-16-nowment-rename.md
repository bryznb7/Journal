# Nowment Rename Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. Do not start Task 1 until the owner has answered the spec's open questions.

**Goal:** Rename every user-facing "Dearo" to "Nowment", including download file names, without changing any internal or cryptographic identifier.

**Architecture:** Text only. No migration, no SQL, no route change, no new dependency. The service-worker cache version bumps to `daybook-static-v12`.

**Spec:** `docs/superpowers/specs/2026-12-16-nowment-rename-design.md`

## Global constraints

- The encryption labels in `apps/web/lib/crypto.ts` and `scripts/e2e-account.mjs` (`dearo-kdf-v1`, `dearo-auth-v1`, `dearo-wrap-v1`, `dearo-recovery-v1`, `dearo/e1/...`) stay byte-for-byte. Never run a repository-wide find-and-replace.
- Every `daybook` internal name stays, as in the Dearo rename.
- The README runbook keeps the server file names `dearo.conf` and `90-dearo.conf`.
- Restore and import keep detecting backups by content, so old `dearo-*.json` files still work.
- Before Task 1: `test -x apps/web/node_modules/.bin/tsx || npm --prefix apps/web ci`.
- Each task ends with `npm test` green. Go runs only through Docker: if `docker info` fails, report the Go checks as unverified.
- Agents never push, merge, deploy, or run the e2e suite against a live stack; the owner runs the e2e suite.

## Review focus

1. **An encryption label renamed by accident.** Task 1 pins them; a reviewer diffs `lib/crypto.ts` and `scripts/e2e-account.mjs` and expects no change.
2. **A stale precache hash.** Task 4 changes `offline.html`, so the hash on `sw.js:1` must be recomputed.
3. **A missed string.** Task 1's AC-1 grep test is the net; the e2e specs are checked by hand in Task 6.

### Task 1: Failing tests first

**Files:** `apps/web/test/copy.test.ts`, `apps/web/test/crypto-labels.test.ts` (new)

- [ ] In `copy.test.ts`, extend AC-1 so it also fails on `/Dearo/` in `apps/web/{app,components,features,lib,public}` and in every `apps/api/**/*.go` file not ending in `_test.go`, and on `/dearo-/` in those web folders except `lib/crypto.ts`. The failure message names the file.
- [ ] Change AC-2 to require "Nowment" in `auth/routes.go`, `public/offline.html` and `public/sw.js`.
- [ ] Add `crypto-labels.test.ts`: it reads `lib/crypto.ts` as text and asserts that each of `dearo-kdf-v1:`, `"dearo-auth-v1"`, `"dearo-wrap-v1"`, `"dearo-recovery-v1"`, `"dearo/e1/journal-key"` and `` `dearo/e1/${userId}/${field} `` is present. It does the same for `scripts/e2e-account.mjs`.
- [ ] Run `npm --prefix apps/web test` and confirm AC-1 and AC-2 fail, and the label test passes.

### Task 2: Go API text

**Files:** `apps/api/internal/auth/{routes,totp,passkeys,keys}.go`, `postgres/storage.go`, `encryption/encryption.go`, `journalimport/journalimport.go`, `httpapi/{handler,heavy_reads,encryption_routes,backup_routes}.go`, and their `_test.go` files plus `postgres/testdata/storage-cap.json`

- [ ] Update the tests first: `auth_test.go` (`TestSendLinkSubjects` subjects, the `signupClosedMessage`), `mail_test.go`, `totp_test.go` (`issuer=Nowment`, label `Nowment:`), `passkeys_test.go`, `config_test.go`, `encryption_routes_test.go`, `handler_test.go`, `heavy_reads_test.go`, `import_routes_test.go`, `journalimport_test.go`, the backup-route test (`filename="nowment-<date>.json"`), and `storage-cap.json`.
- [ ] Replace "Dearo" with "Nowment" in each listed message, and `dearo-` with `nowment-` in `backup_routes.go:76`.
- [ ] Run the Go checks from `scripts/ci.sh` through Docker.

### Task 3: Web copy

**Files:** `lib/brand.ts` and every web file that `grep -rIl Dearo apps/web/{app,components,features,lib}` lists, plus the unit tests that pin their strings

- [ ] `PRODUCT_NAME = "Nowment"`.
- [ ] Replace "Dearo" with "Nowment" in page titles, `app/manifest.ts` (`name`, `short_name`), the app shell, landing, legal, help, settings, import, account, media, place, print, push, snapshot, two-factor, zip and passkey messages, and `lib/markdown-export.ts` (`# Nowment journal`).
- [ ] In `features/help/help-text.tsx`, add the sentence about old Dearo backups, in the wording the owner chose (open question 5).
- [ ] Update the unit tests that pin these strings (`manifest`, `legal`, `landing`, `help`, `home-view`, `markdown-export`, `print`, `push`, `two-factor`, `passkeys`, `place`, `zip`, `journal-import`, `backup`, `autosave`, `delete-account`, `thoughts`, `journal`, `not-found`, `sign-up`, `offline-shell`, `docs`).
- [ ] Keep `sources.dearo` in `lib/journal-import.ts`; change only its label to "Nowment backup".

### Task 4: Offline page and service worker

**Files:** `public/offline.html`, `public/sw.js`, `test/service-worker.test.ts`

- [ ] Rename the five "Dearo" in `offline.html` and the notification title in `sw.js:31`.
- [ ] Set `CACHE = "daybook-static-v12"`. In the activate test, expect v1–v11 deleted and v12 kept.
- [ ] Recompute the hash on `sw.js:1`: sha256 over the `PRECACHE` files in order, as AC-42 computes it.

### Task 5: Download file names

**Files:** `features/settings/settings-page.tsx`, `features/account/journal-lock.tsx`, `features/account/two-factor-card.tsx`, `test/settings.test.ts`

- [ ] `nowment-${today}.json`, `nowment-photos-and-audio-${today}.zip`, `nowment-journal-${year ?? "all"}.md`, `nowment-recovery-key.txt`, `nowment-recovery-codes.txt`.
- [ ] Keep the `dearo-2026-12-01.json` fixture in `test/journal-import.test.ts` so it shows that an old backup still imports (AC-7).

### Task 6: End-to-end specs

**Files:** `apps/web/e2e/{auth,daybook,import,instant,public-pages}.spec.ts`

- [ ] Update the titles and labels that name Dearo. The owner runs the suite.

### Task 7: Docs and assets

**Files:** `AGENTS.md`, `README.md`, `apps/web/DESIGN.md`, `apps/web/.impeccable/design.json`, `.impeccable/surfaces/apps-web.md`, `docs/CODEBASE.md`, `docs/codebase/{web,api,accounts}.md`, `deploy/.env.example`, `scripts/store-assets.mjs`, `docs/adr/README.md`, the new ADR, and the ADRs that quote a current message (0006, 0008, 0015, 0069, 0071, 0073, 0074, 0078, 0080)

- [ ] `AGENTS.md`: "User-facing text says Nowment", and add the encryption labels to the list of names that stay.
- [ ] README: rename the product in user-facing text, and use `app.nowment.twa` as the package example (the app is not published yet). Keep the `dearo.conf` server file names.
- [ ] `SMTP_FROM_NAME=Nowment` in `deploy/.env.example`; the owner changes the live `deploy/.env`.
- [ ] Add ADR 0081, "The product name is display text; internal and encryption identifiers keep their old names", with a row in `docs/adr/README.md`.
- [ ] Bring `docs/CODEBASE.md` and the area files in line: the product name, the download names and the cache version.

### Task 8: Verify and commit

- [ ] `bash scripts/ci.sh`; if Docker is missing, run `npm test` and report the Go checks as unverified.
- [ ] `grep -rIn "Dearo" --exclude-dir={node_modules,.next,.git} . | grep -v docs/superpowers | grep -v handoff.md` lists only ADR history lines, if any.
- [ ] Commit with a Conventional Commits message, such as `feat: rename the product to Nowment`.

## Owner steps (not for agents)

- Register `nowment.app` (not registered yet; then write the origin-move spec).
- Run a trademark search before the public launch.
- Change `SMTP_FROM_NAME` in the live `deploy/.env`, and regenerate the store images with `scripts/store-assets.mjs`.
- Deploy. Existing users stay signed in, and their passkeys and two-factor keep working. Authenticator apps keep showing "Dearo" until two-factor is set up again.
