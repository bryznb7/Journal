# Stage 1c: Dearo Rename, Legal Text, Help Page and First Run Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename every user-facing "Daybook" string to "Dearo", replace the legal pages with lawyer-ready text whose owner values come from env and can never ship as placeholders, refuse open sign-up while that text is a draft, add a public `/help` page, and tighten the first-run copy, without touching data, routes or internal names.

**Architecture:** No migration, no SQL, no new route. The Go API changes only text (mail subjects and bodies, the `signup_closed` message, the backup file name) and one startup rule in `config.Load` (`open` needs `DAYBOOK_LEGAL_STATUS=final`). The web app gains `lib/legal.ts` (`legalValues`, `legalShown`), `AGE_RULE` in `lib/brand.ts`, `wishlistEmptyText` in `lib/wishlist.ts`, synchronous `PrivacyText`/`TermsText` (`features/legal/`) and `HelpText` (`features/help/`) components rendered by thin `await connection()` server pages, and a bumped service-worker cache (`daybook-static-v4`) so installed apps pick up the renamed offline page.

**Tech Stack:** Go 1.27 API (`net/http`, pgx v5), Next.js 16 web app (React server components, `node:test` via `tsx --test`, `renderToStaticMarkup`), Playwright e2e (owner-run), Docker Compose.

**Spec:** `docs/superpowers/specs/2026-11-17-stage-1c-dearo-legal-help-first-run-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- Internal names stay: the repo, the Compose project, `DAYBOOK_*` env vars, Go module `daybook/api`, `daybook-*` workflows/skills, the `daybook_session` cookie, every `daybook:*` local/session storage key, the `daybook-` cache prefix (only the version bumps to `daybook-static-v4`), `.daybook-auth-form`, `useDaybook`, `DaybookContext`. Renaming the cookie signs everyone out; renaming storage keys drops drafts; renaming the cache prefix strands old caches.
- No migration (latest stays `000011`), backup `schemaVersion` stays 4, `backup.Parse` unchanged, tenant scoping untouched, no new or changed route.
- Env values render as React text only, never `dangerouslySetInnerHTML`. `legalShown` is the only place that turns `null` into `[owner to set: DAYBOOK_LEGAL_<NAME>]`.
- `final` with any missing legal value throws during render (500); never a placeholder in final.
- Dates from `DAYBOOK_LEGAL_EFFECTIVE_DATE` render as the original string, never through `toLocaleDateString`.
- No absolute privacy claim ("only you can", "no one else can", "fully private") on landing, Home, journal or help copy.
- Public-page JSX text uses curly apostrophes (`’`), per `test/landing.test.ts` "public copy comes only from the Copy claims table". `AGE_RULE` keeps the exact 1a wording (straight apostrophes) because it is an expression, not JSX text.
- `features/legal/legal-page.tsx` keeps one `<h1 className="public-h1">`; public pages never use `PageHeading`.
- Every task ends with `cd apps/web && npm test` green. Go runs only through Docker: probe `docker info` first; if Docker is unreachable report Go as "blocked", not "pass".
- Agents never push, merge, deploy, touch `daybook-self` or production, or run the e2e suite against a live stack; the owner runs AC-33, the manual accessibility pass and the device check.
- Before Task 1: `test -x apps/web/node_modules/.bin/tsx || (cd apps/web && npm ci)`.

## Review Focus

1. **Placeholder text served as final.** `DAYBOOK_LEGAL_STATUS=final` with one value missing must throw in `PrivacyText`/`TermsText` (Task 6), and the API must refuse `open` unless status is `final` (Task 1).
2. **An internal name renamed by accident.** `test/copy.test.ts` pins `daybook_session`, the onboarding key, `daybook:theme` and the `"daybook-"` prefix check (Task 5, AC-5).
3. **Privacy numbers drift from code.** AC-22/AC-23 read the numbers from `auth.go`, `routes.go` and `backup-postgres.sh` by regex (Tasks 6 and 7).
4. **The `Daybook` local const in `app-shell.tsx`.** `const Daybook = createContext(...)` and `<Daybook.Provider>` are a third identifier the AC-1 allowlist does not cover; rename it (Task 5).

---

### Task 1: API refuses open sign-up while legal text is a draft

**Files:**
- Modify: `apps/api/internal/config/config.go` (next to the Turnstile check at `:141`)
- Test: `apps/api/internal/config/config_test.go`

**Covers:** AC-36
**Difficulty:** medium

- [ ] Write the failing test `TestLegalStatusSignupGate` in `config_test.go`, using the base `values` map of `TestTurnstileConfig` plus `TURNSTILE_SITE_KEY=site`, `TURNSTILE_SECRET_KEY=secret`, `DAYBOOK_SIGNUP_ALLOWLIST=open`:
  - `DAYBOOK_LEGAL_STATUS` unset, `"draft"`, `"Final"` → `err.Error() == "DAYBOOK_SIGNUP_ALLOWLIST=open needs DAYBOOK_LEGAL_STATUS=final"`.
  - `"final"` and `" final "` → `err == nil`.
  - `DAYBOOK_SIGNUP_ALLOWLIST=a@example.com` with status unset → `err == nil`; allowlist unset with status unset → `err == nil` (local dev stays open).
  - Update the existing tests that load `open` with keys: `TestSignupAllowlistConfig` (the `open`/` OPEN `/`Open` loop, `:141`) and `TestTurnstileConfig` (test-secret loop `:200` and `" OPEN "` at `:215`) set `values["DAYBOOK_LEGAL_STATUS"] = "final"`. Leave `TestTurnstileConfig`'s "open without keys" case expecting the Turnstile error: the Turnstile check stays first.
- [ ] Run it and see it fail: `PKG=./internal/config/... bash scripts/test-api.sh -run 'TestLegalStatusSignupGate|TestSignupAllowlistConfig|TestTurnstileConfig'` → `TestLegalStatusSignupGate` FAIL (draft loads).
- [ ] Implement: directly after the existing `explicitOpen && turnstileSecret == ""` check, add `if explicitOpen && strings.TrimSpace(getenv("DAYBOOK_LEGAL_STATUS")) != "final" { return Config{}, errors.New("DAYBOOK_SIGNUP_ALLOWLIST=open needs DAYBOOK_LEGAL_STATUS=final") }`. No new `Config` field. (The Compose `api` pass-through lands in Task 6.)
- [ ] Run it and see it pass; then `PKG=./internal/config/... bash scripts/test-api.sh`.

### Task 2: Go mail text, `signup_closed` message and backup file name

**Files:**
- Modify: `apps/api/internal/auth/routes.go` (`sendLink` `:136-142`, `signup_closed` `:202`)
- Modify: `apps/api/internal/httpapi/backup_routes.go:49`
- Test: `apps/api/internal/auth/auth_test.go`, `apps/api/internal/auth/integration_test.go` (`captureMail`), `apps/api/internal/httpapi/backup_routes_test.go:57`

**Covers:** AC-7, AC-8
**Difficulty:** easy

- [ ] Write the failing tests:
  - `integration_test.go:22`: `captureMail` gets a `subject string` field, set in `Send` (`mail.subject, mail.body = subject, body`).
  - `auth_test.go` `TestSendLinkSubjects`: for `verify`, `reset`, `email`, `mail.subject` equals "Verify your Dearo email", "Reset your Dearo password", "Confirm your new Dearo email"; each body contains `Dearo` and not `Daybook`.
  - `auth_test.go:212`: `signupClosedMessage = "Dearo is invite-only right now. Ask the person who runs it to add your email, then try again."` (used by `TestRegisterInviteGate` and `TestRegisterInviteGateIntegration`).
  - `backup_routes_test.go:57` (`TestBackupRoutesPreserveDownloadAndRestoreContracts`): expect `attachment; filename="dearo-2026-09-22.json"`.
- [ ] Run them and see them fail: `PKG=./internal/auth/... bash scripts/test-api.sh -run 'TestSendLink|TestRegisterInviteGate'` and `PKG=./internal/httpapi/... bash scripts/test-api.sh -run TestBackupRoutesPreserveDownloadAndRestoreContracts`.
- [ ] Implement: replace `Daybook` with `Dearo` in the three subjects and three bodies in `sendLink` and in the `signup_closed` message; `backup_routes.go` writes `filename="dearo-`. Link formats and lifetimes unchanged.
- [ ] Run them and see them pass; then `PKG=./internal/auth/... bash scripts/test-api.sh` and `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 3: `lib/legal.ts` values with fail-closed final

**Files:**
- Create: `apps/web/lib/legal.ts`
- Test: `apps/web/test/legal.test.ts`

**Covers:** AC-12, AC-13, AC-14, AC-15, AC-16, AC-17
**Difficulty:** hard (fail-closed legal gate, date validation)

- [ ] Write the failing tests in `test/legal.test.ts` (keep the existing `contactEmail` tests):
  - "AC-12 empty env is a draft with every value null": `legalValues({})` deep-equals `{ status: "draft", operator: null, region: null, host: null, backupProvider: null, emailProvider: null, governingLaw: null, effectiveDate: null }`.
  - "AC-13 final trims every value": a `FULL` env constant (all eight `DAYBOOK_LEGAL_*`, each padded with spaces, `EFFECTIVE_DATE=" 2026-12-01 "`, `STATUS=" final "`) → `status: "final"`, every value trimmed. Export `FULL` from a small `const` in the test file for reuse in Tasks 6 and 9.
  - "AC-14 final names every missing variable": `{ ...FULL, DAYBOOK_LEGAL_REGION: undefined }` throws with a message including `DAYBOOK_LEGAL_REGION`.
  - "AC-15 status is exact": `STATUS="bogus"` and `STATUS="Final"` throw `Invalid DAYBOOK_LEGAL_STATUS`.
  - "AC-16 unsafe values are null": operator `"a<b"`, `"a\nb"` and `"x".repeat(121)` → `operator: null`; `"x".repeat(120)` is kept.
  - "AC-17 effective date is a real calendar date": `2026-02-30`, `2026-2-3`, `2026-02-03T00:00` → `null`; `2026-12-01` → `"2026-12-01"`; `lib/legal.ts` and every file in `features/legal/` do not contain `toLocaleDateString`.
  - `legalShown(legalValues({}))` gives `[owner to set: DAYBOOK_LEGAL_OPERATOR]` etc. for all seven fields, and passes non-null values through.
- [ ] Run it and see it fail: `cd apps/web && npx tsx --test test/legal.test.ts` (module not found).
- [ ] Implement `lib/legal.ts`:
  - One `const LEGAL_ENV = { operator: "DAYBOOK_LEGAL_OPERATOR", region: …, host: …, backupProvider: …, emailProvider: …, governingLaw: …, effectiveDate: "DAYBOOK_LEGAL_EFFECTIVE_DATE" } as const`, used by both functions so names never drift.
  - `legalValues(env: Record<string, string | undefined>)`: status = `env.DAYBOOK_LEGAL_STATUS?.trim() || "draft"`, must be `"draft"` or `"final"` else `throw new Error("Invalid DAYBOOK_LEGAL_STATUS")`. Each value: trim; `null` when empty, over 120 characters, or matching `/[\u0000-\u001f\u007f<>]/`. Effective date also needs `/^\d{4}-\d{2}-\d{2}$/` and `new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v` (guard the `Invalid Date` throw). In `final`, collect every null field's env name and `throw new Error("Missing legal settings: " + names.join(", "))`.
  - `legalShown(values)`: returns the seven fields as strings, `value ?? \`[owner to set: ${LEGAL_ENV[key]}]\``.
- [ ] Run it and see it pass; then `cd apps/web && npm test`.

### Task 4: Wishlist empty-state helper

**Files:**
- Modify: `apps/web/lib/wishlist.ts`, `apps/web/features/wishlist/wishlist-page.tsx:167`
- Test: `apps/web/test/wishlist.test.ts`

**Covers:** AC-31
**Difficulty:** easy

- [ ] Write the failing test "AC-31 wishlist empty text": `wishlistEmptyText(0)` equals "No wishlist items yet. Use Add item to save something you'd like to do, see or own."; `wishlistEmptyText(3)` equals "No items in this view."; `features/wishlist/wishlist-page.tsx` contains `wishlistEmptyText(items.length)`, exactly one match of `/>Add item</`, and no "New item".
- [ ] Run it and see it fail: `cd apps/web && npx tsx --test test/wishlist.test.ts`.
- [ ] Implement `export function wishlistEmptyText(total: number) { return total ? "No items in this view." : "No wishlist items yet. Use Add item to save something you'd like to do, see or own."; }` and call it at `wishlist-page.tsx:167`. The header "Add item" button is unchanged; no second button.
- [ ] Run it and see it pass; then `cd apps/web && npm test`.

### Task 5: Dearo rename of web copy, service worker and README intro; `AGE_RULE`

**Files:**
- Modify: `apps/web/lib/brand.ts` (`PRODUCT_NAME = "Dearo"`, add `AGE_RULE`), `apps/web/features/account/auth-forms.tsx:98` (`{AGE_RULE}`)
- Modify (rename only): `app/layout.tsx:20`, `app/manifest.ts:7-8`, `app/page.tsx:11`, `app/not-found.tsx:8`, the five auth page titles (`app/sign-in/[[...sign-in]]/page.tsx`, `app/sign-up/[[...sign-up]]/page.tsx` incl. `:10`, `app/forgot-password/page.tsx`, `app/reset-password/page.tsx`, `app/verify-email/page.tsx`), `components/app-shell.tsx:51,371,381,388,390,406,407,461,474`, `components/search-palette.tsx:147`, `features/account/account-page.tsx:101`, `features/journal/journal-page.tsx:308`, `features/thoughts/thought-editor-page.tsx:135`, `features/landing/landing-page.tsx:9,47`, `features/landing/public-shell.tsx:9,20,23`, `features/settings/reminder-card.tsx:103,113`, `features/settings/settings-page.tsx:146`, `lib/push.ts:83`, `lib/markdown-export.ts:20`, `public/offline.html:6,25,26`, `public/sw.js:1,2,26`, `README.md` lines 1, 3, 11, 19, 22 (all under `apps/web/` except README)
- Create: `apps/web/test/copy.test.ts`
- Test (update pins): `test/manifest.test.ts:10`, `test/service-worker.test.ts:125-154`, `test/markdown-export.test.ts:15,19`, `test/offline-shell.test.ts:18`, `test/push.test.ts:156`, `test/landing.test.ts` (`authFiles` titles `:77-81`, `PAGE_COPY` `:105,112,120,122`, not-found `:212`), `test/legal.test.ts:43`

**Covers:** AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-9, AC-10, AC-11 (auth-forms part)
**Difficulty:** medium (many files; the cache bump and internal names must stay exact)

- [ ] Write the failing tests:
  - `test/copy.test.ts` "AC-1 no Daybook in web sources": walk `apps/web/{app,components,features,lib,public}` recursively (`readdirSync(..., { recursive: true })`, files only), read each as utf8, remove `useDaybook` and `DaybookContext`, assert no `/Daybook/`; failure message names the file.
  - "AC-2 Go mail and README intro": `apps/api/internal/auth/routes.go` has no `Daybook`; `README.md` text before the first `\n## ` has no `Daybook`; `routes.go`, `public/offline.html`, `public/sw.js` each contain `Dearo`. (Passes only after Task 2.)
  - "AC-5 internal names stay": the source of `app/page.tsx` or `app/not-found.tsx` contains `daybook_session`; `features/journal/journal-page.tsx` contains `` daybook:${userId}:journal-onboarding-dismissed ``; `lib/theme.ts` contains `daybook:theme`; `public/sw.js` contains `key.startsWith("daybook-")`.
  - "AC-9 AGE_RULE wording": `AGE_RULE === "I'm 13 or older, and if I'm under the age of digital consent in my country, my parent or guardian agrees."`.
  - "AC-10 AGE_RULE lives in brand.ts": among files under `apps/web/{app,components,features,lib}`, only `lib/brand.ts` contains that literal.
  - "AC-11 auth form uses AGE_RULE": `features/account/auth-forms.tsx` contains `AGE_RULE` (privacy/terms added in Task 6).
  - `manifest.test.ts`: "AC-3" `m.name === "Dearo"` and `m.short_name === "Dearo"`; `legal.test.ts`: `PRODUCT_NAME === "Dearo"`.
  - `service-worker.test.ts`: "AC-4 cache name is daybook-static-v4" (`/const CACHE = "daybook-static-v4"/`); the activate test keys add `daybook-static-v4` as current and expect `["daybook-static-v1", "daybook-static-v2", "daybook-static-v3"]` deleted; offline page contains "Can't reach Dearo"; push shows `"Dearo"`. The existing AC-42 precache-hash test stays and fails until the hash line is updated.
  - `markdown-export.test.ts`: "AC-6" export starts `# Dearo journal` (and `# Dearo journal – 2025`); `features/settings/settings-page.tsx` contains `dearo-journal-`.
  - Update the other pins listed in **Files** to the new strings below.
- [ ] Run them and see them fail: `cd apps/web && npx tsx --test test/copy.test.ts test/manifest.test.ts test/service-worker.test.ts test/markdown-export.test.ts`.
- [ ] Implement:
  - Replace "Daybook" with "Dearo" in each listed string. Specific choices: search labels become "Search your journal" (`app-shell.tsx:390,461`, `search-palette.tsx:147`); `aria-label="Dearo home"`; "Opening Dearo…"; titles "Sign in – Dearo" etc.; the sign-up title and the landing CTA "Start your Daybook." become "Start your journal." (see Open questions); offline status "Can't reach Dearo. Kept on this device, will retry" in both editors; Markdown heading `# Dearo journal`; download `dearo-journal-${year ?? "all"}.md`.
  - `app-shell.tsx`: rename the module-local `const Daybook = createContext(...)` and `<Daybook.Provider>` to `ShellContext` (not exported, so no caller changes). Keep `useDaybook` and `DaybookContext` exported names.
  - `lib/brand.ts`: `PRODUCT_NAME = "Dearo"`, `export const AGE_RULE = "I'm 13 or older, and if I'm under the age of digital consent in my country, my parent or guardian agrees.";`. `auth-forms.tsx:98` renders `{AGE_RULE}` (keeps `test/sign-up.test.ts` green).
  - `public/sw.js`: `CACHE = "daybook-static-v4"`, notification title `"Dearo"`, then recompute line 1: `node -e "const c=require('crypto'),f=require('fs');console.log(c.createHash('sha256').update(f.readFileSync('apps/web/public/offline.html')).update(f.readFileSync('apps/web/public/icon-192.png')).digest('hex'))"` and write `// precache-hash: <hex>`. Do not touch the `startsWith("daybook-")` check.
  - `README.md`: "Daybook" → "Dearo" on lines 1, 3, 11, 19 and 22 only (product prose; `daybook-local`/`daybook-self` names stay).
  - Update `PAGE_COPY` in `landing.test.ts` to the renamed strings.
- [ ] Run them and see them pass; then `cd apps/web && npm test`.

### Task 6: Privacy and terms text on env legal values; deploy settings

**Files:**
- Create: `apps/web/features/legal/privacy-text.tsx`, `apps/web/features/legal/terms-text.tsx`
- Modify: `apps/web/features/legal/legal-page.tsx`, `apps/web/app/privacy/page.tsx`, `apps/web/app/terms/page.tsx`, `apps/web/app/globals.css` (one `.legal-draft` rule), `deploy/compose.yaml`, `deploy/.env.example`
- Test: `apps/web/test/legal.test.ts`, `apps/web/test/copy.test.ts`, `apps/web/test/landing.test.ts` (`LEGAL_COPY`, the copy-claims file list `:165`)

**Covers:** AC-11 (privacy/terms part), AC-18, AC-19, AC-20, AC-21, AC-22, AC-24
**Difficulty:** hard (legal fail-closed render, numbers cross-checked against code)

- [ ] Write the failing tests (tests are `.ts`, so use `createElement(PrivacyText, { env })`):
  - `legal.test.ts` "AC-18 draft markers and banner": with `env: {}`, privacy and terms each contain "Draft, pending legal review. Not yet in effect." exactly once and `[owner to set: DAYBOOK_LEGAL_X]` for every name the page uses (privacy: OPERATOR, REGION, HOST, BACKUP_PROVIDER, EMAIL_PROVIDER, EFFECTIVE_DATE; terms: OPERATOR, GOVERNING_LAW, EFFECTIVE_DATE). With `FULL` (Task 3; status final, region "Frankfurt, Germany", governing law "the laws of Ireland", date `2026-12-01`): neither contains "Draft, pending" nor `[owner to set`; privacy contains the region value and "Effective 2026-12-01"; terms contains the governing-law value. `{ ...FULL, DAYBOOK_LEGAL_HOST: "" }` makes both renders throw. `legal-page.tsx` does not contain `LEGAL_UPDATED`.
  - "AC-19 deploy passes the legal settings": `deploy/compose.yaml` and `deploy/.env.example` each contain all eight `DAYBOOK_LEGAL_*` names; the `api` service block (reuse the `block(name)` helper style of `docs.test.ts`) contains `DAYBOOK_LEGAL_STATUS: ${DAYBOOK_LEGAL_STATUS:-}`; `.env.example` contains `SMTP_FROM_NAME=Dearo`; `app/privacy/page.tsx` and `app/terms/page.tsx` contain `await connection()` and `env={process.env}` and no `use client`.
  - "AC-20 privacy says what it must": render `PrivacyText` with `{}`; contains every phrase in AC-20 ("challenges.cloudflare.com", "Cloudflare Turnstile", "No analytics, ads or tracking", "always served over HTTPS", "not end-to-end encrypted", "the operator can technically read", "but does not", "run by an individual", "legitimate interest", "consent", "international", "right to object", "portability", "data protection authority", "restic", "push service", "time zone", "15 minutes", "session cookie", "version history", "until you delete"); does not contain "no third-party fonts or embeds" or "when the operator sets it up".
  - "AC-21 no age in years": sources of `features/legal/privacy-text.tsx`, `features/legal/terms-text.tsx`, `features/landing/landing-page.tsx` (and `features/help/help-text.tsx`, added to the list in Task 7) do not match `/\d+\s*years? old/`.
  - "AC-22 privacy numbers come from the code": read `apps/api/internal/auth/auth.go` (`/unverifiedLifetime = (\d+) \* 24 \* time\.Hour/` → days) and `scripts/backup-postgres.sh` (`/--keep-daily (\d+) --keep-weekly (\d+)/` → D, W; `/DAYBOOK_BACKUP_KEEP_DAYS:-(\d+)/` → K); privacy output contains `${days} days`, `${D} daily`, `${W} weekly`, `about ${W} weeks`, `up to ${K} days`.
  - "AC-24 terms": render `TermsText` with `FULL`; contains the governing-law value, "EULA", "where practical, by email"; not "announced by email before they take effect".
  - `copy.test.ts` "AC-11": `features/legal/privacy-text.tsx` and `features/legal/terms-text.tsx` contain `AGE_RULE`.
  - Replace the obsolete `legal.test.ts` source checks: the "take the product name from brand.ts" test now checks `privacy-text.tsx`/`terms-text.tsx` for `PRODUCT_NAME` and `contactEmail(env.DAYBOOK_CONTACT_EMAIL)`, and the pages for `await connection()`; the "legal frame" test drops "Last updated 7 November 2026"; the "privacy page says what it must plainly" test reads `privacy-text.tsx`. `LegalPage` render test still passes `email`.
- [ ] Run them and see them fail: `cd apps/web && npx tsx --test test/legal.test.ts test/copy.test.ts`.
- [ ] Implement:
  - `legal-page.tsx`: drop `LEGAL_UPDATED`. Props become `{ title, email?, effective?, draft?, children }`. Render `<p className="public-lede">Effective {effective}</p>` when `effective` is given, `<p role="note" className="legal-draft">Draft, pending legal review. Not yet in effect.</p>` when `draft`, and the contact section only when `email !== undefined` (Help passes none and renders its own feedback section). Export `CONTACT_FALLBACK = "Contact details have not been set up for this installation yet."` and use it in the contact section.
  - `privacy-text.tsx`: `export function PrivacyText({ env }: { env: Record<string, string | undefined> })` calls `legalValues(env)`, `legalShown(values)`, `contactEmail(env.DAYBOOK_CONTACT_EMAIL)` and renders `<LegalPage title="Privacy Policy" email={…} effective={shown.effectiveDate} draft={values.status === "draft"}>`. Keep the accurate parts of today's text (what we collect, version history, local storage) and add, with these exact sentences where pinned:
    - "{PRODUCT_NAME} is run by an individual, not a company: {shown.operator}."
    - Age: "Sign-up asks you to confirm: “{AGE_RULE}”" (replaces the "not intended for children" section).
    - Legal basis: contract for the account, consent for push reminders, legitimate interest for abuse prevention and the bot check.
    - Storage: server run by {shown.host} in {shown.region}; "If you live outside that region, using {PRODUCT_NAME} is an international transfer of your data."; "Entries are stored unencrypted on the server and are not end-to-end encrypted: the operator can technically read them but does not."; "Every page is always served over HTTPS."
    - Backups: "Backups are copied encrypted (restic) off the server to {shown.backupProvider}. A local copy stays on the server for up to 7 days. Off-server backups are kept as 14 daily and 8 weekly snapshots, so deleted data can remain in backups for about 8 weeks."
    - Retention: "Your account is kept until you delete it." "Accounts that are never verified are deleted after 7 days." "Version history is kept in the database, deleted with your account, and not included in the JSON export."
    - "An HttpOnly session cookie keeps you signed in." … "No analytics, ads or tracking."
    - Recipients: the host, the backup storage, the email provider ({shown.emailProvider}); "The sign-up, resend and password reset forms load Cloudflare Turnstile, a bot check, as a script and frame from challenges.cloudflare.com. Cloudflare sees your IP address and browser signals."; the reminder sentence from the spec ("If you turn on reminders, we store the reminder time, your time zone and a push address for each device. Your browser’s push service (Apple, Google, Mozilla or Microsoft, depending on the browser) delivers a reminder with no content. Turning reminders off or deleting your account removes this data."); "To limit repeated attempts, the server keeps your IP address and the email you type in memory for up to 15 minutes."
    - Rights: access, correction, deletion, portability, the right to object, and a complaint to a data protection authority; requests go to the contact address below.
  - `terms-text.tsx`: same shape; uses `AGE_RULE`, "{PRODUCT_NAME} is a free personal journal run by {shown.operator}, an individual.", "These terms are governed by {shown.governingLaw}.", "If you installed {PRODUCT_NAME} from an app store, Apple’s standard EULA also applies.", and "When these terms change, the date on this page changes. Material changes are announced on this page and, where practical, by email." Keep the other existing sections.
  - `app/privacy/page.tsx`, `app/terms/page.tsx`: keep `metadata`; body is `await connection(); return <PrivacyText env={process.env} />;` (and `TermsText`).
  - `globals.css`: one `.legal-draft` rule (padding, `1px solid var(--warn)` border, `var(--radius-sm)`); status colour per `docs/CODEBASE.md`.
  - `deploy/compose.yaml`: `web` gets all eight `DAYBOOK_LEGAL_*: ${DAYBOOK_LEGAL_*:-}`; `api` gets `DAYBOOK_LEGAL_STATUS: ${DAYBOOK_LEGAL_STATUS:-}`. `deploy/.env.example`: the eight names, empty, with a comment that a value that does not apply is entered as explicit text (for example `DAYBOOK_LEGAL_BACKUP_PROVIDER="none; backups stay with <host name>"`), that `final` needs all eight, and that `open` sign-up needs `final`; set `SMTP_FROM_NAME=Dearo`.
  - `landing.test.ts`: swap `app/privacy/page.tsx`/`app/terms/page.tsx` for `features/legal/privacy-text.tsx`/`terms-text.tsx` in the copy-claims file list and rewrite `LEGAL_COPY` to the new sentences (curly apostrophes).
- [ ] Run them and see them pass; then `cd apps/web && npm test`.

### Task 7: `/help` page and its links

**Files:**
- Create: `apps/web/features/help/help-text.tsx`, `apps/web/app/help/page.tsx`, `apps/web/test/help.test.ts`
- Modify: `apps/web/features/landing/public-shell.tsx` (footer link), `apps/web/components/app-shell.tsx` (account menu link after Settings, `:446`), `apps/web/test/legal.test.ts` (AC-21 file list)

**Covers:** AC-21 (help part), AC-23, AC-25, AC-26, AC-27, AC-28
**Difficulty:** medium

- [ ] Write the failing tests in `test/help.test.ts`:
  - "AC-25 help page is a server page": `app/help/page.tsx` has no `"use client"`, contains `await connection()` and `contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)`. `renderToStaticMarkup(createElement(HelpText, { email: null }))` has `<section aria-labelledby="X">` with an element `id="X"` for X in `email`, `password`, `export`, `delete`, `feedback`; contains `CONTACT_FALLBACK` and no `mailto:`. With `email: "help@example.com"` it contains `href="mailto:help@example.com"`.
  - "AC-26 help answers": output contains each AC-26 phrase ("Resend verification email button appears", "Send a new link", "Sign up again with the right one", "wait 15 minutes", "not Forgot password", "already has an account", "/forgot-password", "12 characters", "signs you out on every device", "turns off reminders", "Export backup", "replaces everything", "version history", "cannot be restored", "Export a backup first", `href="#export"`, "Delete account", "current password", "other devices").
  - "AC-23 help numbers come from the code": from `routes.go` `tokenLifetime` (assert it contains `return time.Hour` and `return 24 * time.Hour`) and `auth.go` (`15 * time.Minute`, `unverifiedLifetime = 7 * 24 * time.Hour` read by regex), the output contains "24 hours", "1 hour", "15 minutes", "7 days".
  - "AC-27 export list matches backup.Parse": literal map `{ dailyEntries: "entries", thoughtTypes: "thought types", thoughts: "thoughts", wishlistItems: "wishlist", settings: "settings" }`; keys read from `apps/api/internal/backup/backup.go` (`/topKeys := \[\]string\{([^}]*)\}/` plus `/append\(topKeys, "(\w+)"\)/`, minus `schemaVersion` and `exportedAt`) equal the map's keys (sorted); the `#export` section's HTML contains each value.
  - "AC-28 help is linked": `features/landing/public-shell.tsx` contains `href="/help"`, `href="/privacy"`, `href="/terms"`; `components/app-shell.tsx` contains `href="/help"`.
  - `legal.test.ts` AC-21 list gains `features/help/help-text.tsx`.
- [ ] Run it and see it fail: `cd apps/web && npx tsx --test test/help.test.ts`.
- [ ] Implement:
  - `help-text.tsx`: `export function HelpText({ email }: { email: string | null })` renders `<LegalPage title="Help">` (no `email`, no `effective`, no banner) with five `<section aria-labelledby>` blocks: `id="email"` "Didn’t get the email?", `id="password"` "Forgot your password?", `id="export"` "How do I export my journal?", `id="delete"` "How do I delete my account?", `id="feedback"` "Send feedback" (a `mailto:` link when `email`, else `CONTACT_FALLBACK`). Content per the spec's Help list, including: "Verification and email-change links last 24 hours; reset links last 1 hour."; "If you try to sign in before verifying, a Resend verification email button appears."; "Never verified? Use Resend verification email, not Forgot password."; "If you asked several times in a short time, wait 15 minutes and try again."; "Never-verified accounts are deleted after 7 days."; `<a href="/forgot-password">`; "If sign-up says this email already has an account, use Forgot password."; "at least 12 characters"; "Resetting signs you out on every device and turns off reminders, so turn them back on after signing in."; "Settings > Backup and restore > Export backup gives a JSON file with your entries, thought types, thoughts, wishlist and settings. It does not include version history, reminders, your account or your password."; "Restoring replaces everything currently in your journal and clears version history."; "Settings > Export as Markdown is for reading only and cannot be restored."; `<a href="#export">Export a backup first</a>`; "Account settings > Delete account, enter your current password, select Delete my account, then confirm."; "Unsent drafts on your other devices stay in those browsers until you clear the site’s data there."; "Backups can keep data for about 8 weeks." No size promise. Curly apostrophes.
  - `app/help/page.tsx`: `export const metadata = { title: \`Help – ${PRODUCT_NAME}\` };` then `await connection(); return <HelpText email={contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)} />;`.
  - Footer: `<a href="/help">Help</a>` before Privacy in `public-footer-links` (existing 44px rule applies). Account menu: `<Link href="/help" onClick={() => { setMenuOpen(false); closeNavigation(); }}>Help</Link>` after Settings (existing `.side-menu a` 44px rule).
  - `landing.test.ts` `PAGE_COPY`: add "Help" (public-shell is in the copy-claims list).
- [ ] Run it and see it pass; then `cd apps/web && npm test`.

### Task 8: First-run copy (landing, journal card) and no absolute privacy claims

**Files:**
- Modify: `apps/web/features/landing/landing-page.tsx` (`landing-data` section), `apps/web/features/journal/journal-page.tsx:280-281`
- Test: `apps/web/test/landing.test.ts`, `apps/web/test/home-view.test.ts`, `apps/web/test/journal.test.ts`, `apps/web/test/copy.test.ts`

**Covers:** AC-29, AC-30, AC-35
**Difficulty:** easy

- [ ] Write the failing tests:
  - `landing.test.ts` "AC-29 landing states the basics": `renderToStaticMarkup(createElement(LandingPage))` contains "A private daily journal.", "Free to use.", "For ages 13 and up.", "Run by an individual, not a company." and `href="/privacy"`.
  - `home-view.test.ts` "AC-29 fresh Home has no welcome": the existing empty-account model (weekWords 0, streak 0) contains "A fresh page is waiting" and not "Welcome".
  - `journal.test.ts` "AC-30 onboarding card copy": `features/journal/journal-page.tsx` contains "Welcome to Dearo", "Your journal is private to your account. It saves as you type.", `journal-onboarding-dismissed` and `sessionStorage.setItem(onboardingKey, "1"); setShowOnboarding(false);`. The existing "a late false status cannot reopen onboarding" test stays.
  - `copy.test.ts` "AC-35 no absolute privacy claims": every file under `features/landing/`, `features/dashboard/`, `features/journal/`, `features/help/` does not match `/only you can|no one (else )?can|nobody (else )?can|fully private|completely private/i`.
- [ ] Run them and see them fail: `cd apps/web && npx tsx --test test/landing.test.ts test/journal.test.ts test/home-view.test.ts test/copy.test.ts`.
- [ ] Implement:
  - Landing `landing-data` text: add `<p>Free to use. For ages 13 and up. Run by an individual, not a company. Read the <a href="/privacy">Privacy Policy</a>.</p>` (each sentence in its own JSX text piece so the copy-claims test sees whole sentences) and add the pieces to `PAGE_COPY`. "A private daily journal." already renders from the footer.
  - Journal card: heading "Welcome to Dearo", body "Your journal is private to your account. It saves as you type." Gate, buttons, "Not now" handler and key unchanged. Home is unchanged.
- [ ] Run them and see them pass; then `cd apps/web && npm test`.

### Task 9: Public-page accessibility checks

**Files:**
- Create: `apps/web/test/a11y.test.ts`

**Covers:** AC-32
**Difficulty:** easy

- [ ] Write the test "AC-32 one public h1 and labelled sections": `renderToStaticMarkup` of `LandingPage`, `AuthPage` (`{ title: "T", children: null }`), `PrivacyText` (`env: {}`), `TermsText` (`env: {}`) and `HelpText` (`email: null`) each contains exactly one `<h1 class="public-h1"` and no other `<h1`; for every `aria-labelledby="X"` there is an `id="X"`. The five auth page files and `app/not-found.tsx` contain `import { AuthPage }`; no file under `app/` outside `app/(authenticated)/` contains `PageHeading`; `app/layout.tsx` contains `lang="en"`.
- [ ] Run it: `cd apps/web && npx tsx --test test/a11y.test.ts`. It should pass on the Task 6-8 code; if it passes on the first run, break one assertion locally (for example render a second `<h1>`) to see it fail, then revert. If rendering `LandingPage` fails because a client-only import touches `window` at module load, report it rather than mocking around it.
- [ ] Fix any real failure in the page markup (not in the test).
- [ ] Run it and see it pass; then `cd apps/web && npm test`.

### Task 10: E2E updates for the rename and `/help` (owner runs)

**Files:**
- Modify: `apps/web/e2e/daybook.spec.ts` (`:8, 52, 54, 389, 392, 395, 405, 407, 671, 672, 924, 942`), `apps/web/e2e/public-pages.spec.ts` (`:9, 32, 37, 112, 220-227`, new `/help` test and title row), `apps/web/e2e/auth.spec.ts` (`:4, 24, 32`)

**Covers:** AC-33
**Difficulty:** easy

- [ ] Write the failing (owner-run) assertions: "Search your Daybook" → "Search your journal"; `OFFLINE` → "Can't reach Dearo. Kept on this device, will retry"; "Opening Daybook" → "Opening Dearo"; offline heading "Can't reach Dearo"; download name `dearo-journal-all.md` and heading `# Dearo journal`; "Notifications are blocked for Dearo."; "Add Dearo to your Home Screen"; titles "Sign in – Dearo" … "Privacy Policy – Dearo", "Terms of Service – Dearo", `["/", "Dearo", HERO]`; sign-up heading "Start your journal."; test names say Dearo. Add `test("help answers the four questions", …)`: `GET /help` without a session shows level-2 headings "Didn’t get the email?", "Forgot your password?", "How do I export my journal?", "How do I delete my account?", and `/help#delete` scrolls the delete heading into the viewport; add `["/help", "Help – Dearo", "Help"]` to the title table.
- [ ] Check it compiles: `cd apps/web && npx tsc --noEmit` (tsconfig includes `e2e/`; `playwright test --list` needs the signed-in storage-state env, so it is not usable here). Then `grep -rn Daybook apps/web/e2e` must show only the file name `daybook.spec.ts`/`daybook-backup.json` references and identifiers.
- [ ] Implement: the edits above only; no app change in this task.
- [ ] Hand AC-33 to the owner: run the full e2e against a throwaway `-p daybook-1c-test` stack (rebuild web first). `cd apps/web && npm test` stays green.

### Final Task: verification and documentation

**Files:**
- Modify: `docs/CODEBASE.md`, `apps/web/test/docs.test.ts`, `README.md`, `docs/superpowers/specs/2026-11-17-public-launch-roadmap-design.md` (`:99, :135`)

**Covers:** AC-34 (and re-runs every AC above)
**Difficulty:** medium

- [ ] Write the failing test: `docs.test.ts` key-term array (`:7`) replaces "Can't reach Daybook. Kept on this device, will retry" with "Can't reach Dearo. Kept on this device, will retry" and "daybook-static-v3" with "daybook-static-v4", and adds `Dearo`, `/help`, `AGE_RULE`, all eight `DAYBOOK_LEGAL_*` names, `DAYBOOK_LEGAL_STATUS=final`, `dearo-journal-`; new negative pins `daybook-static-v3` and `Can't reach Daybook`. README test adds `DAYBOOK_LEGAL_STATUS` and `DAYBOOK_LEGAL_EFFECTIVE_DATE`.
- [ ] Run it and see it fail: `cd apps/web && npx tsx --test test/docs.test.ts`.
- [ ] Implement the docs:
  - `docs/CODEBASE.md`: product name is Dearo and the internal `daybook` names stay with their reasons (cookie signs users out, storage keys drop drafts, cache prefix strands caches); `/help` in the public page list (ten pages share `PublicShell`), with the footer and account-menu links; the eight `DAYBOOK_LEGAL_*` variables passed to `web` (and `DAYBOOK_LEGAL_STATUS` to `api`), `legalValues`/`legalShown`, draft banner and markers, final fails closed with 500, `PrivacyText`/`TermsText`/`HelpText`; `AGE_RULE` in `lib/brand.ts`; `LegalPage` shows "Effective <date>" instead of a fixed date; config rule `DAYBOOK_SIGNUP_ALLOWLIST=open` needs `DAYBOOK_LEGAL_STATUS=final` and the Turnstile keys; `DAYBOOK_BACKUP_KEEP_DAYS` above 7 makes the privacy text wrong; `daybook-static-v4`; the offline string "Can't reach Dearo. Kept on this device, will retry"; `dearo-<date>.json` and `dearo-journal-<year>.md`; manifest name Dearo; `SMTP_FROM_NAME=Dearo` in the example env; `wishlistEmptyText`. Remove the "fixed Last updated date" and "product name … owner plans a rename" statements.
  - `README.md`: the `DAYBOOK_LEGAL_*` settings with the "explicit text, never blank" rule; the pre-opening checklist (set all eight, set `final`, open `/privacy` and `/terms` and check no banner or marker, only then add production Turnstile keys and set `DAYBOOK_SIGNUP_ALLOWLIST=open`); the `DAYBOOK_BACKUP_KEEP_DAYS` warning next to that variable (`:149`).
  - Roadmap spec `:99` and `:135`: "Daybook" → "Dearo" (the spec also names `:180`, which no longer mentions Daybook; line 52 explains the name conflict and keeps "Daybook").
- [ ] Run it and see it pass, then verify everything:
  - `cd apps/web && npm test` (from the repo root, `npm test`).
  - `docker info`, then `bash scripts/test-api.sh` (whole Go suite) and `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` (expect no drift; no SQL changed). Report "blocked" if Docker is down.
  - `bash scripts/ci.sh` (includes the web production build), or run `daybook-verify` with `{build: true}`.
  - `grep -rn Daybook apps/web/app apps/web/components apps/web/features apps/web/lib apps/web/public` shows only `useDaybook`/`DaybookContext`.
  - Then `daybook-review main...HEAD` with this plan and the spec.

## Manual checks (owner)

Record results here.

- Accessibility pass on a throwaway `-p daybook-1c-test` stack at 375 and 390 px, for `/`, `/help`, `/privacy`, `/terms`, `/sign-up`, `/sign-in`: Tab order follows reading order; focus visible on each control; no horizontal scroll at 375 px; every input has a visible label; `/help#delete` scrolls to the delete section. Result: _pending_
- Device check (iPhone Safari, Android Chrome, live test stack): landing reads correctly; sign-up works; verify email arrives with "Dearo" in subject and body; first entry saves; journal card reads "Welcome to Dearo"; `/help#delete` opens at the delete section. Result: _pending_
- E2E (AC-33) on the test stack. Result: _pending_

## Open questions (defaults are what this plan builds)

Owner answer (2026-11-17): "Build with defaults". Every default below is decided.

- "Start your Daybook." (sign-up title and landing CTA) becomes "Start your journal.", matching the spec's choice of "Search your journal" over "Search your Dearo".
- `/help` text is not added to the landing copy-claims table; AC-25/AC-26 pin its content instead.
- Help section heading for the feedback link: "Send feedback".
- All spec open questions keep their stated defaults (draft banner until the owner sets `final`, terms change notice "where practical, by email", no Home welcome, `dearo-*` export names).
