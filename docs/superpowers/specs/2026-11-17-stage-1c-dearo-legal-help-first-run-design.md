# Stage 1c: Dearo Rename, Legal Text, Help Page and First Run Design

## Goal and boundary

**Problem.** Stage 1 of the public launch (`docs/superpowers/specs/2026-11-17-public-launch-roadmap-design.md`) still has four gaps that 1a and 1b left for 1c. The product still says "Daybook". `/privacy` and `/terms` are missing what roadmap item 5 requires, and `/privacy` now says something false: it claims "no third-party fonts or embeds" although 1b loads Cloudflare Turnstile. There is no help page. A stranger's first screens explain little.

**Who it is for.** A stranger who arrives on a phone from a social-media link, and the lawyer who reviews the legal text before sign-up opens.

**In scope.**
- Roadmap items 5, 15, 18 and 19, plus the feedback link from item 16.
- The Dearo rename of user-facing copy, web and Go mail text.
- Legal text drafted for the lawyer. Owner-supplied values come from one module and can never ship as placeholders, and the API refuses open sign-up while the legal text is still a draft.
- `/help` with four answers and a feedback link.
- A small first-run pass: reworded journal onboarding card, landing copy, one empty-state sentence, and an accessibility check.

**Non-goals.**
- 1d: CSP, monitoring and alerting, logs without private data, the release runbook, usage numbers, the load test.
- 1e: per-user storage limits, open review findings, the security sweep and bug hunt.
- New icon artwork or screenshots (owner decision).
- A guided tour, a stored "seen" flag, a Home welcome line, or a change to the post-verify redirect.
- Renaming internal names: the repo, the Compose project, `DAYBOOK_*` env vars, the Go module `daybook/api`, `daybook-*` workflows and skills, the `daybook_session` cookie, `daybook:*` local and session storage keys, the `daybook-` cache prefix, `.daybook-auth-form`, and `useDaybook`/`DaybookContext`. Renaming the cookie signs every user out. Renaming the `daybook:*` storage keys drops unsent drafts (`lib/drafts.ts:9-23`). Renaming the `daybook-` cache prefix leaves the old caches stored forever, because `activate` in `public/sw.js` only deletes caches whose keys start with `daybook-`.
- Replacing the native `confirm()` used for account deletion.
- Opening sign-up. That waits until 1a-1e are done and the lawyer has signed off.

## Current evidence

**Brand.**
- `apps/web/lib/brand.ts:2` sets `PRODUCT_NAME = "Daybook"`. Only `app/privacy/page.tsx` and `app/terms/page.tsx` import it.
- `apps/web/test/legal.test.ts:42-49` forbids the literal name in the legal sources.
- The plan lists every grep hit. User-visible "Daybook" appears in:
  - `app/layout.tsx:20`, `app/manifest.ts:7-8`, `app/page.tsx:11-12` (including "Opening Daybook…"), `app/not-found.tsx:8`;
  - five auth page titles, including `sign-up/...:10` "Start your Daybook.";
  - `components/app-shell.tsx:371,388,390,406,407,461` and `components/search-palette.tsx:147` (including the "Search your Daybook" labels);
  - `features/account/account-page.tsx:101`, `features/journal/journal-page.tsx:280,308` and `thought-editor-page.tsx:135`;
  - `features/landing/landing-page.tsx:9-12,47` and `public-shell.tsx:9,20,23`;
  - `features/settings/reminder-card.tsx:103,113`, `lib/push.ts:83`, `lib/markdown-export.ts:20` and `settings-page.tsx:146` (`daybook-journal-<year>.md`);
  - `public/offline.html:6,25,26` and `public/sw.js:26`.
- E2E assertions that name the old product: `e2e/daybook.spec.ts:52,54,389,392,395` ("Search your Daybook"), `e2e/public-pages.spec.ts:32` ("Opening Daybook…"), and the page-title checks in `public-pages.spec.ts` and `auth.spec.ts`.
- Go: `apps/api/internal/auth/routes.go:137-142` (mail subjects and bodies) and `:202` (`signup_closed`), and `httpapi/backup_routes.go:49-50` (`daybook-<date>.json`).
- README lines 1, 3, 11, 19 and 22.
- The logo SVG (`components/icons.tsx:32-33`) is `aria-hidden`, so there is no alt text to rename.

**Service worker.** `public/sw.js:1` holds the precache hash (sha256 of `offline.html` + `icon-192.png`), which `test/service-worker.test.ts:145-147` (AC-42) checks. The cache holds only those two files; drafts live in localStorage. `CACHE = "daybook-static-v3"` is pinned in `test/docs.test.ts:7` and `docs/CODEBASE.md`.

**Legal.**
- `app/privacy/page.tsx:11-55` and `app/terms/page.tsx:67-89` render on `features/legal/legal-page.tsx`. That page has a hard-coded `LEGAL_UPDATED` and a contact section built from `lib/contact.ts` `contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)`.
- `legal.test.ts:55-58` pins "not end-to-end encrypted" and "run by an individual", and forbids `/\d+\s*years? old/`. `legal.test.ts` already renders `LegalPage` with `renderToStaticMarkup`.
- `auth-forms.tsx:101`: the sign-up form says "By creating an account you agree to the Terms".
- `apps/api/internal/config/config.go:141`: `DAYBOOK_SIGNUP_ALLOWLIST=open` already fails closed without the Turnstile keys.

**Facts the text must match.**
- `auth.go:85-90`: `unverifiedLifetime = 7 * 24 * time.Hour`.
- `auth.go:201-220`: rate-limit counters (keyed by IP and by typed email) live in process memory in 15-minute windows.
- `routes.go:129-135`: `tokenLifetime` is 24 h, and 1 h for reset.
- `routes.go:533-543`: a reset or email change (`purpose != "verify"`) deletes every session, every push subscription and the account's other emailed links.
- `routes.go:241`, `account.go:125`: a taken address answers 409 "This email already has an account."
- Forgot-password sends nothing to an unverified address but answers the same way.
- `scripts/backup-postgres.sh:93,102,104`: a plain `pg_dump` is written to `data/backups/` on the VPS and deleted after `DAYBOOK_BACKUP_KEEP_DAYS` days (default 7); the restic copy is kept with `--keep-daily 14 --keep-weekly 8`.
- Migration 000008 stores `reminder_time`, `reminder_time_zone` and `reminder_sent_on`; `push_subscriptions` stores push endpoint URLs; `push/push.go:98` POSTs an empty body with TTL 3600 to each endpoint (the browser vendor's push service).
- `account.go:141-166`: delete needs the password and cascades. `account-page.tsx:101-104`: password first, then a native `confirm()`, then drafts cleared in this browser's localStorage only.
- `backup/backup.go:28` `Parse` keys: `dailyEntries`, `thoughtTypes`, `thoughts`, `wishlistItems`, `settings`. `postgres/backup.go:129-144` `RestoreBackup` clears entries, thoughts, types and wishlist before inserting, and the `daily_entries` cascade (000009) clears version history. Reminder settings are not in the export.
- `auth-forms.tsx:98` is the age wording: "I'm 13 or older, and if I'm under the age of digital consent in my country, my parent or guardian agrees."
- `auth-forms.tsx:54`: "Resend verification email" appears only after a sign-in attempt on an unverified account.
- No inactive-account purge exists, so "kept until you delete it" is true today.

**First run.**
- Verify lands on `/dashboard` (`auth-forms.tsx:154`).
- `features/dashboard/home-view.tsx:22-28,141` shows a PromptCard labelled "A fresh page is waiting" when `weekWords === 0 && streak.count === 0`. That is also true for a lapsed user, and the `Dashboard` model has no all-time "never written" signal (activity covers 370 days).
- `journal-page.tsx:278-286` has the onboarding card "Welcome to Daybook", dismissed through sessionStorage `daybook:${userId}:journal-onboarding-dismissed`.
- `wishlist-page.tsx:129` has an always-visible header "Add item" button. `wishlist-page.tsx:167` renders `items.length ? "No items in this view." : "No wishlist items yet."`.

**Reuse.** `PublicShell`, `LegalPage`, `contactEmail`, the `renderToStaticMarkup` style of `legal.test.ts` and `home-view.test.ts`, the `readFileSync` style of `landing.test.ts`, the key-term array in `docs.test.ts:7`, and the env pass-through pattern of `deploy/compose.yaml` and `deploy/.env.example` (as for `DAYBOOK_CONTACT_EMAIL`).

## Behavior

**Rename.**
- Every user-facing string reads "Dearo": titles, manifest `name`/`short_name`, the app shell (including "Opening Dearo…" and the search label "Search your journal"), the offline page, push notifications, and the three mail subjects and bodies ("Verify your Dearo email", "Reset your Dearo password", "Confirm your new Dearo email").
- The `signup_closed` message reads "Dearo is invite-only right now…".
- The Markdown heading becomes `# Dearo journal`. Downloads are named `dearo-journal-<year|all>.md` and `dearo-<date>.json`. Restore ignores the file name.
- `deploy/.env.example` sets `SMTP_FROM_NAME=Dearo`.
- Installed PWAs pick up the new offline page because `CACHE` becomes `daybook-static-v4` and `activate` deletes `daybook-static-v3`.

**Legal values.** `apps/web/lib/legal.ts` exports two functions.

`legalValues(env)` returns `{ status, operator, region, host, backupProvider, emailProvider, governingLaw, effectiveDate }`, read from:
- `DAYBOOK_LEGAL_STATUS` → `status`: trimmed; empty means `"draft"`; `"draft"` or `"final"` (exact, lowercase); anything else throws `Error("Invalid DAYBOOK_LEGAL_STATUS")`;
- `DAYBOOK_LEGAL_OPERATOR` → `operator` (the name of the person who runs Dearo, as the lawyer wants it shown);
- `DAYBOOK_LEGAL_REGION` → `region`;
- `DAYBOOK_LEGAL_HOST` → `host`;
- `DAYBOOK_LEGAL_BACKUP_PROVIDER` → `backupProvider`;
- `DAYBOOK_LEGAL_EMAIL_PROVIDER` → `emailProvider`;
- `DAYBOOK_LEGAL_GOVERNING_LAW` → `governingLaw`;
- `DAYBOOK_LEGAL_EFFECTIVE_DATE` → `effectiveDate`: valid only if it matches `/^\d{4}-\d{2}-\d{2}$/` and `new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v`. It is rendered as the original string, never through `toLocaleDateString`.

Each of the seven values is trimmed, capped at 120 characters, and rejected if it contains control characters or `<>`. A missing or invalid value becomes `null`. In `final`, any `null` throws `Error("Missing legal settings: DAYBOOK_LEGAL_REGION, …")` naming every missing variable.

`legalShown(values)` is the only place that turns `null` into the marker `[owner to set: DAYBOOK_LEGAL_<NAME>]`; it returns the same field names as strings. Privacy and terms render values only through it.

A value that does not apply is entered as explicit text, never left blank. For example, `DAYBOOK_LEGAL_BACKUP_PROVIDER="none; backups stay with <host name>"`. The README says this next to the settings.

The status decides what renders:
- **Draft.** Markers show for each `null` value, and `LegalPage` shows `<p role="note" className="legal-draft">Draft, pending legal review. Not yet in effect.</p>`.
- **Final.** No banner and no marker. A missing value throws during render, so `/privacy` and `/terms` answer 500 instead of serving placeholder text.
- The effective date replaces `LEGAL_UPDATED` and renders as "Effective <date>".

**Structure.** `app/privacy/page.tsx` and `app/terms/page.tsx` stay thin: `await connection()`, then render a synchronous `PrivacyText`/`TermsText` component (in `features/legal/`) with `env={process.env}`. That component calls `legalValues(env)`, `legalShown(...)` and `contactEmail(env.DAYBOOK_CONTACT_EMAIL)`, so tests can render it with `renderToStaticMarkup` and a plain env object.

**Signup gate (API).** `deploy/compose.yaml` also passes `DAYBOOK_LEGAL_STATUS` to the `api` service. `config.Load` rejects `DAYBOOK_SIGNUP_ALLOWLIST=open` unless `strings.TrimSpace(DAYBOOK_LEGAL_STATUS) == "final"`, with the error `DAYBOOK_SIGNUP_ALLOWLIST=open needs DAYBOOK_LEGAL_STATUS=final`, placed next to the existing Turnstile check. Invite-only deployments can stay in draft. Existing config tests that load `open` with keys add `DAYBOOK_LEGAL_STATUS=final`.

**Privacy text** covers:
- the operator (`operator` value) and the contact address;
- the age rule (the shared `AGE_RULE` constant);
- the server region and international transfers;
- the legal basis: contract for the account, consent for push reminders, legitimate interest for abuse prevention;
- six rights (access, correction, deletion, portability, the right to object, and a complaint to a data protection authority), with requests going to the contact address;
- recipients and processors: the VPS host, backup storage, the email provider, Cloudflare Turnstile, and the browser's push service. Turnstile loads a script and frame from `challenges.cloudflare.com` on the sign-up, resend and reset forms and sees the IP address and browser signals;
- reminders: "If you turn on reminders, we store the reminder time, your time zone and a push address for each device. Your browser's push service (Apple, Google, Mozilla or Microsoft, depending on the browser) delivers a reminder with no content. Turning reminders off or deleting your account removes this data.";
- abuse limits: the IP address and typed email are kept in memory for up to 15 minutes to limit repeated attempts;
- an HttpOnly session cookie keeps you signed in;
- "No analytics, ads or tracking" (replacing "no third-party fonts or embeds");
- backups: "Backups are copied encrypted (restic) off the server. A local copy stays on the server for up to 7 days." Off-server backups are kept 14 daily and 8 weekly, so deleted data can remain about 8 weeks;
- never-verified accounts deleted after 7 days;
- accounts kept until you delete them;
- always served over HTTPS;
- entries stored unencrypted on the server and not end-to-end encrypted: "the operator can technically read them but does not";
- version history is kept in the database, deleted with the account, and not in the JSON export.

**Terms text** covers:
- `AGE_RULE`;
- the governing law value;
- an App Store note: when installed from an app store, Apple's standard EULA also applies;
- a change notice: "When these terms change, the date on this page changes. Material changes are announced on this page and, where practical, by email." (See Open questions.)

**Help (`/help`).** A public server page, signed in or out. `app/help/page.tsx` does `await connection()` and renders a synchronous `HelpText({ email })` with `email={contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)}`. Four sections and a feedback link:
1. `id="email"`, "Didn't get the email?"
   - Check spam.
   - Verification and email-change links last 24 hours; reset links last 1 hour.
   - "If you try to sign in before verifying, a Resend verification email button appears." The link page offers "Send a new link".
   - "Typed the wrong address? Sign up again with the right one."
   - "If you asked several times in a short time, wait 15 minutes and try again."
   - "Never verified? Use Resend verification email, not Forgot password."
   - Resend does not reissue email-change links. Change the email again instead.
   - The reply is the same whether or not an account exists.
   - The verify page asks for the sign-up password.
   - Never-verified accounts are deleted after 7 days.
2. `id="password"`, "Forgot your password?"
   - Go to `/forgot-password`.
   - Only verified accounts get a link, and it lasts 1 hour.
   - "If sign-up says this email already has an account, use Forgot password."
   - The new password needs at least 12 characters.
   - "Resetting signs you out on every device and turns off reminders, so turn them back on after signing in."
3. `id="export"`, "How do I export my journal?"
   - Settings > Backup and restore > Export backup gives a JSON file: entries, thought types, thoughts, wishlist and settings, without version history, reminders, account or password.
   - "Restoring replaces everything currently in your journal and clears version history."
   - Settings > Export as Markdown is for reading only and cannot be restored.
   - No size promise.
4. `id="delete"`, "How do I delete my account?"
   - "Export a backup first" (links to `#export`).
   - Account settings > Delete account, enter your current password, select Delete my account, then confirm.
   - The deletion is immediate and permanent, and unsent drafts on this device are cleared.
   - "Unsent drafts on your other devices stay in those browsers until you clear the site's data there."
   - Backups can keep data for about 8 weeks.
5. `id="feedback"`, a `mailto:` link to the contact address. Without one, it shows the existing fallback sentence.

Links to `/help`: the `PublicShell` footer (next to Privacy and Terms) and the app-shell account menu (`app-shell.tsx:431-438`).

**First run.** A stranger moves through these screens:
1. The landing page states, as whole sentences: "A private daily journal.", "Free to use.", "For ages 13 and up.", a link to `/privacy`, and "Run by an individual, not a company."
2. Sign-up, then the email, then verify with the password, then `/dashboard`.
3. Home is unchanged: the fresh PromptCard keeps "A fresh page is waiting", which fits both new and lapsed users. No welcome line is added there.
4. On `/journal/<today>`, the existing card is retitled "Welcome to Dearo" with the body "Your journal is private to your account. It saves as you type." Its gate, buttons, "Not now" handler and sessionStorage key are unchanged.

No first-run, landing, Home or journal copy makes an absolute privacy claim ("only you can read", "no one else can", "fully private"), because the privacy text says the operator can technically read entries.

**Edge cases.**
- **Empty wishlist.** Only the `items.length === 0` text changes, to "No wishlist items yet. Use Add item to save something you'd like to do, see or own." The "No items in this view." branch and the header "Add item" button stay as they are; no second button. The text comes from a small `wishlistEmptyText(total)` helper in `lib/wishlist.ts` so both branches can be unit-tested.
- **Lapsed user.** Sees the same Home as today and is not welcomed as new.
- **Duplicates.** None: no stored data.
- **Long text.** An env value over 120 characters becomes null, which shows the draft marker or throws in final.
- **Impossible or shifted date.** `2026-02-30` is null; a valid date is printed as given, so the server time zone cannot shift it.
- **Deleted items.** Not touched.
- **Concurrent tabs.** An open tab keeps the old shell until its service worker updates, which is harmless.
- **Already dismissed.** A user who already dismissed onboarding this session stays dismissed, because the key is unchanged.

## Data model

None. No migration (the latest stays `000011`). No table, column or index. No server-side first-run flag. Backup `schemaVersion` stays 4, and `Parse` is unchanged. Tenant scoping is untouched. The only change to export output is the download file name, which restore does not read.

## API contract

No new or changed routes. These responses change only in their text:
- `POST /api/auth/register` answers 403 when closed, with `{"error":{"code":"signup_closed","message":"Dearo is invite-only right now…"}}`. Only the message's product name changes.
- `GET /api/backup` answers 200 with `Content-Disposition: attachment; filename="dearo-<YYYY-MM-DD>.json"`. The body is unchanged, and the 413 `backup_too_large` response is unchanged.
- Mail subjects and bodies are as described under Behavior. The link formats are unchanged.

Startup contract: the API refuses to start with `DAYBOOK_SIGNUP_ALLOWLIST=open` unless `DAYBOOK_LEGAL_STATUS=final`.

## UI

**Screens:** `/help` (new), `/privacy`, `/terms`, `/`, the journal onboarding card, the wishlist empty state, the PublicShell footer and the account menu.

**States.**
- `/help`, `/privacy` and `/terms` are server-rendered. They have no loading state and call `await connection()`.
- Legal pages show draft markers and the banner while in draft, and answer 500 in final when a value is missing.
- With no contact address, they show the fallback sentence.

**Accessibility.**
- Each public page has exactly one `<h1 className="public-h1">`, from `LandingPage`, `AuthPage` (the five auth pages and not-found) or `LegalPage` (privacy, terms, help). PageHeading is not used on public pages.
- Help sections are `<section aria-labelledby>` with `h2` ids, so `/help#delete` deep-links.
- The banner uses `role="note"`.
- Footer and menu links are real `<a>`/`<Link>` elements with at least a 44px target (existing CSS).
- `<html lang="en">` is kept.
- Manual pass (owner, on a throwaway `-p daybook-1c-test` stack, at 375 and 390 px, results recorded in the stage 1c plan under "Manual checks"):
  - every link and control on `/`, `/help`, `/privacy`, `/terms`, `/sign-up` and `/sign-in` is reachable by Tab in reading order;
  - focus is visible on each;
  - no horizontal scroll at 375 px;
  - every form input has a visible label;
  - `/help#delete` scrolls to the delete section.

## Security and privacy

- **Tenant isolation, auth and Origin rules** are unchanged. `/help` is a public GET with no user data.
- **Env values** are rendered as React text, never as HTML. Rejecting `<>` and control characters is defence in depth, in the style of `contactEmail`.
- **Legal text failure mode.** Placeholder text cannot be served as final: final with a missing value fails closed with a 500, and the API will not open sign-up while the legal status is not `final`. The README pre-opening checklist includes opening `/privacy` and `/terms` after setting `final` and before setting `open`.
- **Copy accuracy.** Privacy claims outside `/privacy` (landing, journal card, help) are kept true to the privacy text and go to the lawyer with it.
- **Leak risks.**
  - Turnstile keys reaching production before this privacy text. The owner checklist gates this.
  - Raising `DAYBOOK_BACKUP_KEEP_DAYS` above 7 makes the "up to 7 days" privacy line false. README and CODEBASE say so next to the variable.
  - Renaming internal storage, cookie or cache names (signs users out, drops drafts, or strands old caches). The guard test and the list of names that stay prevent it.
- **Mail text** stays free of personal data.

## Acceptance criteria

**Rename and service worker.**
- AC-1 (web-unit, `test/copy.test.ts`): no file under `apps/web/{app,components,features,lib,public}` contains `/Daybook/` after removing the allowlisted identifiers `useDaybook` and `DaybookContext` (the only code identifiers containing it today).
- AC-2 (web-unit, `test/copy.test.ts`): `apps/api/internal/auth/routes.go` contains no `Daybook`, and the README text before its first `## ` heading contains no `Daybook`. Each of `routes.go`, `public/offline.html` and `public/sw.js` contains `Dearo`.
- AC-3 (web-unit): `PRODUCT_NAME === "Dearo"` and the manifest `name`/`short_name` equal `"Dearo"` (`test/manifest.test.ts`).
- AC-4 (web-unit, `test/service-worker.test.ts`): the precache hash matches the new `offline.html` + `icon-192.png`, and `CACHE === "daybook-static-v4"`.
- AC-5 (web-unit): the source still contains `daybook_session`, `daybook:${userId}:journal-onboarding-dismissed`, `daybook:theme` and the `"daybook-"` cache-prefix check in `sw.js` (unchanged internal names).
- AC-6 (web-unit, `test/markdown-export.test.ts`): the export starts with `# Dearo journal`, and `settings-page.tsx` contains `dearo-journal-`.
- AC-7 (go, `auth_test.go`/`mail_test.go`): the three subjects equal "Verify your Dearo email", "Reset your Dearo password" and "Confirm your new Dearo email", and the `signup_closed` message starts with "Dearo is invite-only".
- AC-8 (go, `backup_routes_test.go`): `Content-Disposition` contains `filename="dearo-`.

**Age rule.**
- AC-9 (web-unit, `test/copy.test.ts`): `AGE_RULE` from `lib/brand.ts` equals the 1a wording.
- AC-10 (web-unit, `test/copy.test.ts`): among files under `apps/web/{app,components,features,lib}` (the test files are outside these roots), the quoted `AGE_RULE` literal appears only in `lib/brand.ts`.
- AC-11 (web-unit, `test/copy.test.ts`): `auth-forms.tsx`, `features/legal/privacy-text.tsx` and `features/legal/terms-text.tsx` each reference `AGE_RULE`.

**Legal values.**
- AC-12 (web-unit, `test/legal.test.ts`): `legalValues({})` deep-equals `{ status: "draft", operator: null, region: null, host: null, backupProvider: null, emailProvider: null, governingLaw: null, effectiveDate: null }`.
- AC-13 (web-unit, `test/legal.test.ts`): with all eight variables set (values padded with spaces) and `STATUS=final`, `legalValues` returns `status: "final"` and each value trimmed.
- AC-14 (web-unit, `test/legal.test.ts`): `STATUS=final` with `DAYBOOK_LEGAL_REGION` unset throws an error whose message includes `DAYBOOK_LEGAL_REGION`.
- AC-15 (web-unit, `test/legal.test.ts`): `STATUS=bogus` and `STATUS=Final` throw.
- AC-16 (web-unit, `test/legal.test.ts`): a value with `<`, a newline or 121 characters is `null`.
- AC-17 (web-unit, `test/legal.test.ts`): `EFFECTIVE_DATE` of `2026-02-30`, `2026-2-3` and `2026-02-03T00:00` is `null`; `2026-12-01` stays `"2026-12-01"`. `lib/legal.ts` and `features/legal/` do not contain `toLocaleDateString`.
- AC-18 (web-unit, `test/legal.test.ts`, render): `renderToStaticMarkup(<PrivacyText env={{}} />)` and the same for `TermsText` contain "Draft, pending legal review. Not yet in effect." once and `[owner to set: DAYBOOK_LEGAL_<NAME>]` for every variable the page uses. With a full env and `STATUS=final`, neither page contains "Draft, pending" or `[owner to set`, privacy contains the region value and "Effective 2026-12-01", and terms contains the governing-law value. With `STATUS=final` and one value missing, rendering throws. `legal-page.tsx` no longer contains `LEGAL_UPDATED`.
- AC-19 (web-unit): `deploy/compose.yaml` and `deploy/.env.example` each contain all eight `DAYBOOK_LEGAL_*` names, the `api` service in `compose.yaml` passes `DAYBOOK_LEGAL_STATUS`, `.env.example` contains `SMTP_FROM_NAME=Dearo`, and `app/privacy/page.tsx` and `app/terms/page.tsx` contain `await connection()` and `env={process.env}`.

**Privacy and terms text.**
- AC-20 (web-unit, render of `PrivacyText` with an empty env): the output contains "challenges.cloudflare.com", "Cloudflare Turnstile", "No analytics, ads or tracking", "always served over HTTPS", "not end-to-end encrypted", "the operator can technically read", "but does not", "run by an individual", "legitimate interest", "consent", "international", "right to object", "portability", "data protection authority", "restic", "push service", "time zone", "15 minutes", "session cookie", "version history" and "until you delete", and does not contain "no third-party fonts or embeds" or "when the operator sets it up".
- AC-21 (web-unit): the privacy, terms, help and landing sources still do not match `/\d+\s*years? old/`.
- AC-22 (web-unit, cross-check by regex over source text): from `auth.go` `unverifiedLifetime = (\d+) \* 24 \* time.Hour` gives days; from `backup-postgres.sh` `--keep-daily (\d+) --keep-weekly (\d+)` gives D and W, and `DAYBOOK_BACKUP_KEEP_DAYS:-(\d+)` gives K. The privacy output contains `${days} days`, `${D} daily`, `${W} weekly`, `about ${W} weeks` and `up to ${K} days`.
- AC-23 (web-unit, cross-check by regex): from `routes.go` `tokenLifetime` (`24 * time.Hour` and `time.Hour`) and `auth.go` (`15 * time.Minute`, `unverifiedLifetime`), the help output contains "24 hours", "1 hour", "15 minutes" and "7 days".
- AC-24 (web-unit, render of `TermsText` with a full final env): the output contains the governing-law value, "EULA" and "where practical, by email", and not "announced by email before they take effect".

**Help page.**
- AC-25 (web-unit, `test/help.test.ts`): `app/help/page.tsx` has no `"use client"` and contains `await connection()` and `contactEmail(process.env.DAYBOOK_CONTACT_EMAIL)`. `renderToStaticMarkup(<HelpText email={null} />)` has sections with ids `email`, `password`, `export`, `delete`, `feedback`, contains the existing fallback sentence and no `mailto:`; with `email="help@example.com"` it contains `href="mailto:help@example.com"`.
- AC-26 (web-unit, `test/help.test.ts`, render): the help output contains "Resend verification email button appears", "Send a new link", "Sign up again with the right one", "wait 15 minutes", "not Forgot password", "already has an account", "/forgot-password", "12 characters", "signs you out on every device", "turns off reminders", "Export backup", "replaces everything", "version history", "cannot be restored", "Export a backup first", `href="#export"`, "Delete account", "current password" and "other devices".
- AC-27 (web-unit, `test/help.test.ts`): the test holds the literal map `{ dailyEntries: "entries", thoughtTypes: "thought types", thoughts: "thoughts", wishlistItems: "wishlist", settings: "settings" }`; its keys equal the top-level keys read by regex from `backup/backup.go` `Parse`, and the export section text contains each value.
- AC-28 (web-unit): `public-shell.tsx` contains `href="/help"`, `href="/privacy"` and `href="/terms"`, and `app-shell.tsx` contains `href="/help"`.

**First run and accessibility.**
- AC-29 (web-unit, `test/landing.test.ts` and `test/home-view.test.ts`): rendered `LandingPage` contains "A private daily journal.", "Free to use.", "For ages 13 and up.", "Run by an individual, not a company." and `href="/privacy"`. Rendered `HomeView` with a fresh model (weekWords 0, streak 0) contains "A fresh page is waiting" and not "Welcome".
- AC-30 (web-unit): `journal-page.tsx` contains "Welcome to Dearo", "Your journal is private to your account. It saves as you type.", the unchanged key `journal-onboarding-dismissed`, and the "Not now" handler `sessionStorage.setItem(onboardingKey, "1"); setShowOnboarding(false);`. The existing `journal.test.ts` onboarding test stays green.
- AC-31 (web-unit, `test/wishlist.test.ts`): `wishlistEmptyText(0)` equals "No wishlist items yet. Use Add item to save something you'd like to do, see or own." and `wishlistEmptyText(3)` equals "No items in this view."; `wishlist-page.tsx` calls it, contains exactly one `Add item` button, and no "New item".
- AC-32 (web-unit, `test/a11y.test.ts`): `renderToStaticMarkup` of `LandingPage`, `AuthPage` (with a title), `PrivacyText`, `TermsText` and `HelpText` each contains exactly one `<h1 class="public-h1"`, and every `<section aria-labelledby="X">` has an element with `id="X"`. The five auth page files and `app/not-found.tsx` import `AuthPage` and no file under `app/` other than `(authenticated)` imports `PageHeading`. `app/layout.tsx` contains `lang="en"`.
- AC-33 (e2e, run by owner before sign-up opens): every e2e assertion that names the old product is updated, including "Search your Daybook" (`daybook.spec.ts:52,54,389,392,395`, now "Search your journal"), "Opening Daybook…" (`public-pages.spec.ts:32`) and the page titles in `public-pages.spec.ts` and `auth.spec.ts`. A new e2e for `/help` checks the four headings are visible. `grep -rn Daybook apps/web/e2e` finds only file names and identifiers.

**Docs.**
- AC-34 (web-unit, `test/docs.test.ts`): `CODEBASE.md` contains `Dearo`, `/help`, `AGE_RULE`, each `DAYBOOK_LEGAL_*` name, `DAYBOOK_LEGAL_STATUS=final`, `daybook-static-v4`, `dearo-journal-` and `Can't reach Dearo. Kept on this device, will retry`, and no longer contains `daybook-static-v3` or `Can't reach Daybook`.

**Added in revision.**
- AC-35 (web-unit, `test/copy.test.ts`): `features/landing/`, `features/dashboard/`, `features/journal/` and `features/help/` (or wherever `HelpText` lives) contain no match for `/only you can|no one (else )?can|nobody (else )?can|fully private|completely private/i`.
- AC-36 (go, `config_test.go`): `Load` with `DAYBOOK_SIGNUP_ALLOWLIST=open`, valid Turnstile keys and `DAYBOOK_LEGAL_STATUS` unset or `draft` returns the error `DAYBOOK_SIGNUP_ALLOWLIST=open needs DAYBOOK_LEGAL_STATUS=final`; with `final` (and ` final `) it loads; an email allowlist with status unset loads.

## Alternatives considered

- **Data-first** (a table-inventory test plus a server-side first-run card): the "every table cascades to users" test is false for `journal_versions` (000009), and the card duplicates the existing fresh PromptCard.
- **User-first** (help links under every auth form, reworded Memories and Goals states, a `ConfirmDialog` for delete, an inverted `DAYBOOK_LEGAL_DRAFT=0` flag): more scope than the request needs, and its numbers were pinned only in docs, so they could drift from the code.
- **Hard-coded owner values in TSX:** placeholders could ship silently. Rejected for the env plus fail-closed design.
- **Home welcome line for new accounts:** needs an all-time "never written" signal the dashboard model does not have, and would repeat the journal card's welcome. Dropped.
- **Renaming storage keys, cookie and cache prefix for consistency:** signs users out, drops drafts, and strands old caches.

## Open questions

Owner answer (2026-11-17): "Build with defaults". Every default below is decided; the lawyer may still change the legal wording before sign-up opens.

- Exact legal wording: the agent draft ships behind the draft banner until a lawyer edits it.
- Operator identity, governing law, server region, host, backup and email provider names, and effective date: env values (`DAYBOOK_LEGAL_*`), shown as draft markers while the status is draft, a 500 in final if missing.
- Terms change notice. Default: "announced on this page and, where practical, by email", with no automated mail. The owner sends a manual email to verified users for material changes. Flagged for the lawyer, who may require a firmer promise (which would need a mail feature).
- Home welcome. Default: no welcome line on Home; the journal card is the only welcome. Revisit if a "never written" signal is added.
- Signup gate. Default: the API refuses `open` unless `DAYBOOK_LEGAL_STATUS=final`. Invite-only stays allowed in draft.
- Icon artwork and store screenshots: keep the existing files.
- Draft banner in production: shown until the owner sets `DAYBOOK_LEGAL_STATUS=final` after lawyer sign-off.
- First-run approach: reword the existing journal card; no tour and no stored flag.
- Export file names: renamed to `dearo-*`.
- Search label: "Search your journal" rather than "Search your Dearo".
- Whether to edit the stale "Daybook" lines in the roadmap spec (:99, :135, :180): yes, change them to Dearo.

## Owner tasks and lawyer hand-off

- The lawyer reviews `/privacy`, `/terms`, `/help`, the landing page and the first-run copy (journal onboarding card), since privacy claims appear outside `/privacy`.
- The lawyer is told about the change-notice wording and the operator-identity value.
- The owner sets all eight `DAYBOOK_LEGAL_*` values (using explicit text for any that do not apply), sets `final`, opens `/privacy` and `/terms` and checks they render without a banner or marker, and only then adds the production Turnstile keys and sets `DAYBOOK_SIGNUP_ALLOWLIST=open`.
- Device check (owner, iPhone Safari and Android Chrome on a live test stack, result recorded in the stage 1c plan under "Manual checks"): the landing page reads correctly, sign-up works, the verify email arrives with "Dearo" in subject and body, the first entry saves, the journal card reads "Welcome to Dearo", and `/help#delete` opens at the delete section.

## Verification and documentation

**Commands.**
- Before Task 1: `test -x apps/web/node_modules/.bin/tsx || (cd apps/web && npm ci)`.
- After every task: `cd apps/web && npm test`.
- Probe `docker info`, then run `bash scripts/test-api.sh` (narrow with `PKG=./internal/auth`, `PKG=./internal/httpapi` or `PKG=./internal/config`). If Docker is unreachable, report "blocked", not "pass".
- Final gate: `bash scripts/ci.sh`, then `daybook-review main...HEAD` with this spec and the plan.
- The owner runs the e2e (AC-33), the manual accessibility pass and the device check on a live test stack. Agents never use `daybook-self`, push, merge or deploy.

**`docs/CODEBASE.md` facts that change.**
- The product name is Dearo, and the internal `daybook` names stay, with the reason for each (cookie, storage keys, cache prefix).
- The `/help` route is added to the public page list, with a footer and account-menu link.
- The eight `DAYBOOK_LEGAL_*` variables, `legalValues`/`legalShown`, draft/final behaviour and the fail-closed rule; the `AGE_RULE` constant.
- The config rule: `DAYBOOK_SIGNUP_ALLOWLIST=open` needs `DAYBOOK_LEGAL_STATUS=final` (and the Turnstile keys).
- `DAYBOOK_BACKUP_KEEP_DAYS` above 7 makes the privacy text wrong.
- `daybook-static-v4` and the offline string "Can't reach Dearo. Kept on this device, will retry".
- The `dearo-<date>.json` and `dearo-journal-<year>.md` download names.
- `SMTP_FROM_NAME=Dearo` in the example env.
- The README gains the `DAYBOOK_LEGAL_*` settings (with the "explicit text, never blank" rule) and the pre-opening checklist from Owner tasks.
- New key terms go into the `docs.test.ts:7` array. The negative pins are `daybook-static-v3` and `Can't reach Daybook`.

**Hand-over to 1d.** The CSP must allow `challenges.cloudflare.com` in `script-src` and `frame-src`, to match the privacy text.
