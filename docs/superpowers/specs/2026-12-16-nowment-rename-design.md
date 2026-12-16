# Nowment Rename Design

## Goal and boundary

**Problem.** The product is called Dearo, but `dearo.app` is registered to someone else, and Dearo is one letter away from Diaro, an established journal app. The owner chose **Nowment** ("now" + "moment") on 2026-12-16 after a name search.

**Who it is for.** Everyone who sees the product name: people using the web app and the installed app, people who receive its email, and people who read its store listing.

**In scope.**
- Every user-facing "Dearo" becomes "Nowment": web copy, page titles, the manifest, the offline page, the push notification title, Go error and mail text, the TOTP issuer and label, and the passkey display name.
- Download file names change from `dearo-*` to `nowment-*`: the backup JSON, the photos-and-audio zip, the Markdown export, the recovery key and the recovery codes.
- The Markdown export heading and the print titles.
- The service-worker cache version bumps so installed apps pick up the renamed offline page.
- The docs that state the product name: `AGENTS.md`, the README's user-facing text, `apps/web/DESIGN.md`, `.impeccable/`, `docs/CODEBASE.md`, the area files, `deploy/.env.example` (`SMTP_FROM_NAME`), the store-asset script, and ADRs that quote a current message.
- A new ADR recording that the product name is display-only.

**Non-goals.**
- Moving the production origin to `nowment.app`. That needs its own spec (see "Domain").
- New icon artwork, a wordmark, or new store screenshots.
- Renaming any internal identifier (next section).
- Rewriting dated history in `docs/superpowers/` or `handoff.md`.

## Identifiers that stay

Each of these is an identifier, not display text. Renaming it breaks existing users.

- **Encryption labels**, in `apps/web/lib/crypto.ts` and `scripts/e2e-account.mjs`: `dearo-kdf-v1` (the salt prefix), `dearo-auth-v1`, `dearo-wrap-v1`, `dearo-recovery-v1` (the HKDF infos), `dearo/e1/journal-key` and `dearo/e1/<user>/<field>` (the AES-GCM additional data). Changing any of them derives different keys, so password sign-in would fail and every journal, place and attachment would become unreadable. ADR 0076 describes the scheme.
- **Every `daybook` name** that the Dearo rename already kept: the repo, the Compose project, `DAYBOOK_*` env vars, the Go module, `daybook-*` workflows, the `daybook_session` cookie, `daybook:*` storage keys, the `daybook-` cache prefix, `X-Daybook-*` headers, `useDaybook` and `DaybookContext`.
- **The internal import source key** `sources.dearo` in `lib/journal-import.ts`. Only its label text changes.
- **The owner's server files** named in the README runbook (`/etc/systemd/journald.conf.d/dearo.conf`, `/etc/sysctl.d/90-dearo.conf`, `/etc/systemd/logind.conf.d/dearo.conf`). They already exist on the server, and the runbook must keep matching them.
- **Test fixtures** that use `dearo` only as a placeholder host or package (`dearo.example`, `dearo.test`, `dearo.invalid`, `app.dearo.twa` in `test/assetlinks.test.ts`). They may stay or change; the plan changes the visible ones for consistency.

## Current evidence

- `apps/web/lib/brand.ts:1`: `PRODUCT_NAME = "Dearo"`.
- `apps/web/test/copy.test.ts`: AC-1 forbids "Daybook" in web sources, and AC-2 requires "Dearo" in the Go mail routes, `public/offline.html` and `public/sw.js`.
- Go text: `auth/routes.go:152-157` (the three mail subjects and bodies) and `:220` (`signup_closed`), `auth/totp.go:87-88` (TOTP label and issuer), `auth/passkeys.go:117` (`RPDisplayName`), `:132`, `:317`, `:389`, `auth/keys.go:107`, `postgres/storage.go:17,19`, `encryption/encryption.go:34`, `journalimport/journalimport.go:116`, `httpapi/handler.go:170`, `httpapi/heavy_reads.go:31`, `httpapi/encryption_routes.go:29`, `httpapi/backup_routes.go:76` (`filename="dearo-<date>.json"`).
- Web download names: `settings-page.tsx:238,329,379`, `journal-lock.tsx:36`, `two-factor-card.tsx:66`.
- `public/sw.js:2`: `CACHE = "daybook-static-v11"`. `public/sw.js:31` shows the "Dearo" notification. `public/offline.html` names Dearo five times. The precache hash in `sw.js:1` covers `offline.html`, so renaming changes the hash, and `test/service-worker.test.ts` checks it.
- Passkeys: `passkeys.go:116` sets `RPID` to the hostname of `DAYBOOK_ORIGIN`. `RPDisplayName` is display only; a passkey keeps working when it changes.
- TOTP: authenticator apps store the issuer when the account is added. Existing entries keep showing "Dearo" until the user sets up two-factor again; codes keep working.
- Backup detection (`lib/backup.ts:102`, `lib/journal-import.ts:187`) checks `schemaVersion` and the JSON shape, not the file name. Old `dearo-*.json` backups still restore and import.
- About 110 files hold "Dearo" outside `docs/superpowers/` (`grep -rIl Dearo`). Most are web copy and the tests that pin it.

## Design

**One source for the name.** `PRODUCT_NAME` in `lib/brand.ts` becomes "Nowment". Strings that can import it do so where that keeps them simple; literal JSX copy may stay literal, as it is today. The Go API keeps literals, because its messages are fixed sentences.

**File names.** Downloads use the `nowment-` prefix. Restore and import keep accepting any file name, so a person's old `dearo-*.json` still works. The import pane's source line reads "Nowment backup", and the help page adds one sentence saying that backups made under the old name Dearo still restore.

**Cache.** `CACHE` becomes `daybook-static-v12`, and `activate` deletes v1–v11 as before. The precache hash is recomputed.

**Tests.** AC-1 in `copy.test.ts` also forbids "Dearo" in web sources and in the Go non-test sources, and forbids the lowercase `dearo-` prefix outside `lib/crypto.ts`. A new test pins the exact encryption labels, so a careless find-and-replace fails loudly.

**Domain.** Production keeps its current origin. Moving `DAYBOOK_ORIGIN` to `https://nowment.app` would sign everyone out (the cookie is per host), make existing passkeys unusable (`RPID` is the hostname), and leave drafts and the installed app on the old origin (`localStorage` and the service worker are per origin). That move needs its own spec with a redirect and re-enrolment plan.

## Acceptance criteria

- AC-1: no "Dearo" in `apps/web/{app,components,features,lib,public}` or in `apps/api/**/*.go` outside `_test.go`; no `dearo-` outside `lib/crypto.ts`.
- AC-2: the three mail subjects read "Verify your Nowment email", "Reset your Nowment password" and "Confirm your new Nowment email", and each body names Nowment.
- AC-3: `manifest.name` and `short_name` are "Nowment"; `PRODUCT_NAME === "Nowment"`.
- AC-4: `CACHE === "daybook-static-v12"`; the activate test expects v1–v11 deleted; the offline page reads "Can't reach Nowment"; the push title is "Nowment"; the precache hash matches.
- AC-5: the backup download is `nowment-<date>.json` (API and web), the Markdown export is `nowment-journal-<year|all>.md` and starts `# Nowment journal`, and the zip, recovery-key and recovery-codes files start `nowment-`.
- AC-6: the encryption labels in `lib/crypto.ts` are byte-for-byte unchanged, pinned by a test.
- AC-7: a `dearo-2026-12-01.json` fixture still imports and restores.
- AC-8: the TOTP URI has `issuer=Nowment` and label `Nowment:<email>`; `RPDisplayName` is "Nowment".
- AC-9: internal names stay (the existing AC-5 pins in `copy.test.ts` still pass).
- AC-10: `bash scripts/ci.sh` passes.

## Open questions for the owner

1. **Spelling.** "Nowment", with a capital N and the rest lower case, everywhere, including the email sender name (`SMTP_FROM_NAME`). Is that right?
2. **Legal text.** The privacy and terms pages show the product name through `PRODUCT_NAME`, and you approved that text on 2026-12-15. Does the name change need your lawyer to look again, or is it covered?
3. **Google Play.** Has the app been published under `app.dearo.twa`? If not, the README example becomes `app.nowment.twa`. If it has, the package id must stay, because Play does not allow changing it.
4. **Domain.** Register `nowment.app` now and plan the origin move as a separate spec, or keep the `*.ts.net` origin for now?
5. **Old backups.** Is one help sentence ("Backups made before the name changed, named dearo-…, still restore") enough, or should the import pane say "Nowment or Dearo backup"?
6. **Trademark.** Do you want a trademark search (USPTO, EUIPO) before merging, or before the public launch?
