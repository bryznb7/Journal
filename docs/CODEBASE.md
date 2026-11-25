# Daybook codebase context

This document describes the current running app.
Source and tests are authoritative when they disagree with this file.
Historical plans under `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md` describe the former Clerk and SQLite migration work; they are not the active architecture.
Each sentence here sits on its own line, which `apps/web/test/docs.test.ts` checks: it renders the same and keeps diffs and merges small.

## Runtime

Dearo is a self-hosted multi-user journal application.
The product name is Dearo (`PRODUCT_NAME` in `apps/web/lib/brand.ts`), but internal names keep `daybook` on purpose: the `daybook_session` cookie (renaming signs every user out), the `daybook:*` `localStorage` keys (renaming drops unsent drafts), the `daybook-` service worker cache prefix (renaming strands old caches), the Compose project and containers, the `DAYBOOK_*` settings, and `useDaybook`/`DaybookContext`.
Users can write daily entries, thoughts, and wishlist items; browse dashboard, calendar, memories, and search; choose appearance and a birth date; and export or restore their own content.
Users can also set a daily reminder: an opt-in push notification, one per account, sent when the day has no entry yet.

`start.cmd` starts Docker Compose project `daybook-self`, stopping the older `daybook-local` project first without deleting its volume.
The active browser origin defaults to `http://127.0.0.1:4318`.
`deploy/compose.yaml` runs PostgreSQL 18 (started with `-c log_error_verbosity=terse -c log_min_error_statement=panic`, so error logs drop DETAIL lines such as `Key (email)=(...)` and the failing statement), a one-shot SQL migration container, the Go API, Next.js, Caddy, and Mailpit.
Caddy routes `/api/*` to Go and all other paths to Next.js.
`DAYBOOK_TRUST_PROXY` defaults to off, so the API uses the connection's `RemoteAddr` and ignores forwarded headers, the right setting for a directly exposed API.
Compose hard-codes it on (the API publishes no port, so Caddy is its only client): Caddy sets `X-Real-IP` from `{client_ip}`, overwriting any client value, and the API reads that header for its rate limits.
A CDN or tunnel in front of Caddy needs `trusted_proxies` there (see the comment in `deploy/Caddyfile`), or every visitor shares one bucket.
The proxy image is pinned to `caddy:2.11.7-alpine`, and `apps/web/Dockerfile` pins both stages to an exact `node:24.x.y-alpine3.24` tag (bumped in the monthly patching routine).
`.github/dependabot.yml` opens weekly version-update pull requests for the Docker images in `apps/api`, `apps/web` and `deploy/`.
Caddy's site address is `{$DAYBOOK_SITE_ADDRESS::8080}` (plain `:8080` when unset) and every response carries a one-year `Strict-Transport-Security` and an enforcing `Content-Security-Policy`.
Page responses get theirs from `apps/web/proxy.ts`, which mints a per-request nonce for `script-src` (`'unsafe-eval'` only in development); its matcher lists the real static files (`public/` and the three metadata routes), so an unknown dotted path such as `/index.html` renders the 404 page with a nonce, and a new `public/` file must be added to the matcher (`proxy.test.ts` fails otherwise).
Caddy's `?Content-Security-Policy` is only the default for responses without one (the API, static files and `offline.html`), so a page never gets two.
`script-src` has no `'unsafe-inline'` in either policy (`style-src` still allows it).
Both pin Cloudflare Turnstile's host `https://challenges.cloudflare.com` for `script-src` and `frame-src`; `apps/web/features/legal/privacy-text.tsx` names the same host, so change both together.
A global Caddy `log default { exclude http.log.error http.handlers.reverse_proxy http.stdlib }` drops the proxy's error lines, which carry the URI, headers and client IP, so diagnose from `dc logs api web` and not from the proxy.
`deploy/compose.prod.yaml` is the production overlay, run as `-f deploy/compose.yaml -f deploy/compose.prod.yaml`: it requires `DAYBOOK_VERSION`, `DAYBOOK_ORIGIN` and `DAYBOOK_SIGNUP_ALLOWLIST` from `deploy/.env` (`config -q` fails if any is empty), runs `daybook-api:` and `daybook-web:` images tagged `DAYBOOK_VERSION`, sets `restart: unless-stopped` and the `journald` log driver (retention is the host's journald config), makes the API depend only on the finished migration, passes `DAYBOOK_ORIGIN` to Caddy as `DAYBOOK_SITE_ADDRESS` so it obtains HTTPS certificates itself (volumes `caddy_data` and `caddy_config`), publishes 80, 443 and 443/udp, probes Caddy's admin endpoint on `127.0.0.1:2019` for health (so the proxy stays healthy through a database outage in production), and moves Mailpit to the `dev-mail` profile so it does not run.
`DAYBOOK_SIGNUP_ALLOWLIST` is passed to the api only.
`TURNSTILE_SECRET_KEY` is passed to the api only and `TURNSTILE_SITE_KEY` to both api and web (the web container must never get the secret); both are empty in `deploy/.env.example`, which also lists Cloudflare's load-test key pair, and the api and web need a restart after a change.
`DAYBOOK_EMAIL_DAILY_LIMIT` (api only) is the provider plan's daily send limit: empty means 0 (off), anything else must be a whole number of at least 1 or the api refuses to start.
`main.go` wraps the SMTP sender in `auth.DailyCount` (`mail.go`), which counts accepted messages per UTC day in memory (the count restarts at 0 with the api), logs `email sending near daily limit` at Warn when a send crosses 80% and `email daily limit reached` at Error at the limit, each once per day, and reports `NearLimit()`.
Mailpit's browser inbox is exposed only on `127.0.0.1:8025` in the base file only (the overlay publishes no Mailpit port); its SMTP port 1025 is internal to Compose.
The README "Production server" section is the VPS runbook (launch, go/no-go gates, deploy, rollback, restore, backup, rotation).
The active PostgreSQL and Mailpit data have separate named volumes.
`deploy/.env.example` lists local settings and SMTP replacement instructions, and the three `VAPID_*` values for reminders (all empty to disable them).
Generate the keys once with the API image's `vapid-keys` command, which prints the two key lines; `VAPID_SUBJECT` is a `mailto:` or `https:` contact.
Changing the keys needs `DELETE FROM push_subscriptions` and a save of the reminder on each device.
`DAYBOOK_CONTACT_EMAIL` is passed to the web service only and read on each request by `/privacy` and `/terms`: a valid address is shown as a `mailto:` link, and when it is empty or invalid the pages say contact details have not been set up; restart the web container after changing it.
The api turns unhealthy on a database outage in every stack, because its health check calls `/api/health`, which pings the database; the proxy does so only in the local base stack, whose proxy probe also goes through `/api/health`.
Server logs are built to keep out your journal text and email address, and are deleted after 14 days.
The 14 days come from `MaxRetentionSec=14day` and `SystemMaxUse=500M` in the owner's `/etc/systemd/journald.conf.d/dearo.conf`, and `/privacy` says the same.
The rule is kept by code: `auth.redactEmails` wraps the error text at the four auth log sites (resend, forgot, mail unavailable, internal error), `writeStorageError` logs only the SQLSTATE `code` and `constraint` for a Postgres error or the Go error type otherwise, and the web app has no `console.` calls (a test pins this).
Some error lines still carry raw non-request error text: the hourly purge, the bot-check call, the session lookup and the push scheduler.
A Postgres primary error message can also quote a value, which the terse setting does not remove.
`deploy/.env` and `data/` are ignored.

`apps/web` is the Next.js 16 browser application.
Its authenticated shell calls `GET /api/auth/me` before loading private data and redirects unsigned users to `/sign-in` with a same-origin return URL.
The app implements dashboard, year in review (`/year/{year}`, four digits only: `GET /api/review/year/{year}` and `GET /api/wishlist`; "Previous year" always, "Next year" only before the current year; linked from the dashboard "A year of pages" card, to the previous year in January), week review (`/week`: the last seven days from `GET /api/dashboard`, `GET /api/thoughts?from=&to=` and `GET /api/wishlist`, linked from the Home streak card ("Review your week") and the words-per-day card ("Week in review")), journal, memories, thoughts, wishlist, settings, search, account, sign-in, sign-up, verification, and password recovery routes.
Home (`features/dashboard/home-view.tsx`, fed by `dashboard-page.tsx`) is the Moleskine "layout D": a greeting, a prompt card, a KPI band and week rows, with the statistics and copy computed by pure helpers in `lib/dashboard-stats.ts` from the browser's today (a one-day skew with the server is accepted; missing dates count as 0 words).
Goals in progress use `goalStatus` and `goalsInProgress` from `lib/wishlist.ts` (which also holds `wishlistEmptyText`, the `/wishlist` empty-state text) and `components/status-pill.tsx`, which `/wishlist` and the landing preview also use.
The sidebar and account menu are implemented in `apps/web/components/app-shell.tsx`.
The shell provides the local date as `today` on `DaybookContext` (`useLocalToday`, built on `watchLocalDay` in `lib/dates.ts`): it changes at local midnight and is re-checked on `visibilitychange`, `focus` and `pageshow`, because timers pause while a device sleeps.
The sidebar, Home and `/week` use it, and Home and `/week` refetch when it changes; memories only update their labels.
The menu sits in the sidebar footer and holds the Appearance choice (Light, Dark, Auto), Account settings, Settings, Help and Sign out.
A header bar with a search button sits above the page, and on phones the sidebar is a drawer opened from a mobile bar.
The desktop sidebar can collapse to an icon rail; the preference is stored in `localStorage` as `daybook:sidebar-collapsed`.
The Home prompt card and today's journal prompt share a "Different prompt" button whose offset is kept per user in `localStorage` as `daybook:${userId}:prompt-shuffle` (`{date, offset}`, reset daily; the server renders offset 0).
Account and auth forms live in `apps/web/features/account/`.
`/`, the five auth pages, `/privacy`, `/terms`, `/help` and the 404 page (`app/not-found.tsx`: unknown URLs with HTTP 404, and invalid route params under the signed-in routes, which render the same page with status 200; links to `/` and, with the `daybook_session` cookie hint, `/dashboard`) share `PublicShell` (nav with the wordmark, Appearance toggle and account links, plus a footer with Help, Privacy and Terms links; the account menu also links Help, after Settings) with the header, `main` and footer each inside a `.public-wrap`, so all ten pages share one width and gutter.
`/privacy`, `/terms` and `/help` (`app/privacy/page.tsx`, `app/terms/page.tsx`, `app/help/page.tsx`) are server components that call `await connection()` so the owner settings are read per request, and render `PrivacyText`, `TermsText` and `HelpText` (`features/legal/privacy-text.tsx`, `features/legal/terms-text.tsx`, `features/help/help-text.tsx`) on the `LegalPage` frame (`features/legal/legal-page.tsx`: h1, a lede (the optional `lede` prop, else "Effective <date>" when given), a draft banner, the sections, and a contact section unless `email` is omitted, as on Help).
`/help` answers four questions (email not arriving, forgotten password, export, account deletion; the `#delete` anchor) and passes its own one-sentence `lede` and has no date or banner.
The product name comes from `PRODUCT_NAME` and `lib/contact.ts` validates `DAYBOOK_CONTACT_EMAIL`.
The owner's legal facts come from eight variables passed to `web` by `deploy/compose.yaml`: `DAYBOOK_LEGAL_STATUS` (`draft` or `final`, empty means draft; all eight are also passed to `api`), `DAYBOOK_LEGAL_OPERATOR`, `DAYBOOK_LEGAL_REGION`, `DAYBOOK_LEGAL_HOST`, `DAYBOOK_LEGAL_BACKUP_PROVIDER`, `DAYBOOK_LEGAL_EMAIL_PROVIDER`, `DAYBOOK_LEGAL_GOVERNING_LAW` and `DAYBOOK_LEGAL_EFFECTIVE_DATE` (`YYYY-MM-DD`, a real day).
`legalValues(env)` in `lib/legal.ts` trims each value and treats one as unset when it is empty, over 120 characters, or holds a control character, `<` or `>`; an invalid status throws.
`legalShown(values)` returns display strings with `[owner to set: DAYBOOK_LEGAL_X]` for each unset value.
In draft the pages show the `.legal-draft` banner and those markers; in `final` an unset value makes `legalValues` throw, so `/privacy` and `/terms` answer 500 instead of showing a placeholder.
Values render only as React text.
A value that does not apply must be explicit text, never blank.
The privacy text states the backup retention in code terms (7 days local, 14 daily and 8 weekly restic snapshots), so a `DAYBOOK_BACKUP_KEEP_DAYS` above 7 makes it wrong.
`AGE_RULE` in `lib/brand.ts` is the one age sentence the sign-up checkbox and the legal text share.
The sign-up form has a required age checkbox (13 or older, with parent or guardian agreement under the age of digital consent; it sends `ageConfirmed: true`) and, for the terms, a notice (not a checkbox) that creating an account means agreeing to both pages.
The legal text is a plain-language draft until the owner has had it reviewed for their jurisdiction and set `final`; update it whenever data handling changes.
`AuthPage` wraps the forms, and each auth page sets its own `<title>`.
The sign-up, sign-in, forgot-password and verify-email pages call `await connection()` and pass `TURNSTILE_SITE_KEY` (trimmed, unset when empty) to their form per request, so changing the key needs a web restart but no rebuild.
When it is set, `useBotCheck` (`features/account/bot-check.tsx`) loads Cloudflare's Turnstile script once per page and each form shows the widget just above its submit or resend button (sign-in only while unverified, verify-email only in the resend form).
The button stays disabled until a token arrives, the token is sent as `botCheckToken`, and every response, success or failure, renews it with `spent()` because tokens are single use.
A blocked script shows a message in `role="alert"` instead of a silently disabled button.
Without the key the forms render no widget and the button is enabled.
The public toggle writes only `localStorage["daybook:theme"] = {appearanceMode}` through `savePublicTheme` in `lib/theme.ts`, and the signed-in shell overwrites that key at sign-in.
Search is a window (`apps/web/components/search-palette.tsx`) opened by the header search button or Ctrl/Cmd K; it debounces `GET /api/search` (word-prefix matches first, then substring matches, ranked and without an index; optional `section` and `from`/`timeZone` date filters chosen with the window's Section and Date buttons, `more` flags per group, and up to 50 results in one section; a hashtag is `#` plus a letter then up to 49 letters, digits, `_` or `-`, not preceded by a letter, digit, `_`, `/`, `&` or `#`, matched case-insensitively and checked against `apps/api/internal/readmodels/testdata/hashtags.json` on both sides; the `tag=` parameter filters journal entries and thoughts to those containing the tag, combines with `q`, and returns no wishlist results; `TagList` buttons under thoughts, journal entries and day-thought rows open this window with `#tag` already typed), aborts superseded requests, and with an empty query lists actions, recent entry dates from `GET /api/journal/month/{month}`, and sections.
Autosave drafts live in `localStorage` under `daybook:${userId}:journal:<date>` and `daybook:${userId}:thought:<id|new>`, with `:base` and `:created` siblings, and are excluded from backups.
When Dearo cannot be reached the status reads "Can't reach Dearo. Kept on this device, will retry"; the saver retries with a backoff from 2 s capped at 60 s and also on `online` and on visibility, each retry first checking the account with `GET /api/auth/me`.
Other failures keep "Retry save".
A failed account check (401 or a different user) stops the saver and shows "Your account changed. Reload to continue." with no Retry button.
A 413 `storage_full` shows the server message in the toast, "Not saved" and Retry save, and is not retried automatically.
A 426 `client_outdated` (see the version handshake) makes the saver stop and report "Outdated" ("Reload to continue", no Retry button, no toast); it is not pending while its draft is stored, so the `beforeunload` guards stay as they are, and `UpdateBanner` (`components/update-banner.tsx`, rendered by `app-shell.tsx` before `main`) shows "Dearo has been updated. Reload to continue." with a Reload button.
A restored draft saves on its own unless the server copy changed, in which case a conflict notice shows.
A save that succeeds after the editor moved to another day still removes that day's draft and `:base` when storage holds exactly the saved text; when another tab wrote a different draft to the same key during the save, the saving tab reports "Saved securely" and leaves that draft's `:base` alone, so it still opens as a conflict; the shell lists unsaved writing.
A new thought is retried automatically only when nothing was sent or its POST got a 503 `busy`; a 4xx or busy POST created nothing, so it keeps its error and clears the `:created` marker, and a busy one is then retried like an unreachable save.
Its created id survives a kill; while the `:created` marker reads "sending" no save posts again, and only "Retry save" clears it.
Sign-out asks first when drafts exist, removes drafts only after it succeeds, and stays put on failure; account deletion, thought deletion and restore also remove drafts.
When a journal day is saved from two open devices the later save wins, and the replaced text is kept in Version history (`GET`/`DELETE /api/journal/versions/{date}`, newest 20 per day).
A save of a non-blank, changed day copies the replaced text when the sender's `base` (the `updatedAt` it last saw) differs from the stored `updatedAt`, on restore, "Load the other text" and "Use this device's text" (which send `snapshot`), when the new text is empty, when it is shorter than half the old text, or when the latest copy is 10 minutes old.
The replacing device is told (`otherDevice`) and can load the other text in one click.
Settings has a "Daily reminder" card (`features/settings/reminder-card.tsx`, helpers in `lib/push.ts`); after a successful sign-out the browser's push subscription is unsubscribed (waiting at most 2 s); a failed sign-out leaves reminders untouched, and the server row stays until the scheduler gets 404/410 for that endpoint and removes it.

Without a `daybook_session` cookie, `/` is a server-rendered landing page from `apps/web/features/landing/`.
With the cookie it shows "Opening Dearo…" and redirects on the client to the mapped legacy hash or `/dashboard`; the cookie is only a hint and the shell still verifies the session.
Signed-out visitors with a legacy hash are mapped the same way and then sent to sign-in.
When the page runs as an installed app (`display-mode: standalone`, or `navigator.standalone` on iOS), a signed-out `/` without a hash is replaced with `/sign-in` by `features/landing/standalone-redirect.tsx`, so the landing page is only for browser visitors; it flashes briefly first, because the server cannot tell whether the app is installed.
A stale cookie is never cleared (the Middleware 401 does not clear it, and sign-out runs behind Middleware); the usual cause is a password reset or change on another device.
Until the visitor signs in again or the cookie expires (at most 30 days), `/` and the wordmark lead to `/sign-in`.
Auth pages never redirect on the cookie.
`apps/web/app/globals.css` defines an elevation scale (`--page`, `--surface`, `--frame`, `--hairline`, `--control-border`) and an orange accent: `--accent` with `--on-accent` fills the one primary action per view, and `--accent-mark` marks accents; `--heat-0` to `--heat-4` is the orange heat ramp, and `--ok`, `--warn` and `--bad` are for status only.
Sections are told apart by icons and labels, not colour, and `PageHead` takes an icon.
Light and dark tones are defined together.
Users can choose light, dark, or system appearance.
The API and backups retain the historical `accentColor` setting for compatibility, but the browser ignores the legacy `accentColor` field: it offers no accent customization and never uses that value for styling.
The landing page is the Moleskine landing (a cover CTA card and a layout D preview), the auth pages use a raised card with one primary submit, and the legal pages use hairlines.

The web app is installable.
`apps/web/app/manifest.ts` serves `/manifest.webmanifest` (name Dearo, `start_url` `/dashboard`, standalone, 192 and 512 PNG icons from `apps/web/public/`, the 512 also listed as maskable).
`apps/web/app/icon.svg` (a 3×3 grid of days with today in teal, a deliberate exception to the orange accent) is the tab icon and the source the PNGs and `app/apple-icon.png` (the 180px iOS icon) were rendered from with `sharp`; nothing regenerates them automatically.
`app/layout.tsx` adds `appleWebApp` metadata, the viewport `interactiveWidget: "resizes-content"` (Android shrinks the layout for the keyboard, so the journal footer with word count and save status, sticky at the bottom of the editor card, stays visible) and light and dark `themeColor` tags that start from the OS colour scheme; `applyThemeColor` in `lib/theme.ts` (and `public/theme-bootstrap.js` at load) puts a media-less `theme-color` tag with id `daybook-theme-color` in front of them for an explicit Light or Dark choice, because the first matching tag wins, and removes it for Auto; it does not edit the two React-managed tags, since React then inserts duplicates when it hydrates.
The tag carries a `property` attribute because React adopts any head meta whose content, name, property, http-equiv and charset match one it renders, and removing an adopted tag makes React throw on the next client navigation.
The colours are `#f7f5f0` (light) and `#161616` (dark), equal to `--page` in `globals.css` and repeated in `layout.tsx`, `lib/theme.ts`, `app/manifest.ts`, `public/theme-bootstrap.js` and `public/offline.html` (a unit test checks all six).
The service worker cache is `daybook-static-v5`.
The manifest also lists two `shortcuts` (`/journal` for today's entry and `/thoughts/new`) and two `screenshots` of the public landing page in `public/screenshots/` (1280×720 wide, 390×844 narrow), captured by hand and not regenerated.
A hand-written service worker, `public/sw.js` (scope `/`), is registered by `components/service-worker.tsx` in production and only in a secure context.
It precaches `/offline.html`, `/icon-192.png`, `/offline-theme.js` and `/offline.js` (the page has no inline script, so the nonce CSP needs no exception; the two scripts are answered cache-first), serves the offline page for navigations that fail or get 502-504, and caches nothing else; it calls `skipWaiting` and `clients.claim`.
When any precached file changes, bump `CACHE` and the `// precache-hash` line (SHA-256 over the four files' bytes in `PRECACHE` order; `apps/web/test/service-worker.test.ts` checks it, and `.gitattributes` pins the three text files to LF so the hash is the same on every checkout); any change to `sw.js` itself also bumps `CACHE`.
Kill switch: deploy a `sw.js` whose `activate` deletes the `daybook-*` caches and calls `registration.unregister()`.
An offline cold start shows only `offline.html`.
The worker also has `push` and `notificationclick` listeners: a push is empty and shows fixed text, and a click focuses an open `/journal/…` window or opens `/journal`.
Web Push needs HTTPS or localhost, like install; on iOS it works only in the Home Screen app on 16.4 or later, after signing in there.
Browsers install only from HTTPS or localhost, so a phone cannot install it from the default `127.0.0.1` origin; it needs an HTTPS `DAYBOOK_ORIGIN` (see Accounts and security for the SMTP and origin settings).
`components/install-button.tsx` renders an "Install app" button in the hero actions of `/` and in the sidebar account menu (the public nav is hidden on phones, so it is not used).
`lib/install.ts` holds the browser's `beforeinstallprompt` event at module level, because it fires once per page load and client-side navigation would otherwise lose it.
Chrome, Edge and Android open the real install dialog, iPhone and iPad show an "Add to Home Screen" hint, and other browsers or an already-installed app (`display-mode: standalone`) show nothing.

`apps/api/cmd/api/main.go` loads configuration, opens a pgx pool, creates the account service and product store, then serves HTTP with ReadHeaderTimeout 5s, ReadTimeout 5m (bounds request bodies, sized for a 50 MiB restore) and IdleTimeout 120s, set in `newServer`, which also sets `ErrorLog` to the JSON logger at error level so a handler panic writes one `"level":"ERROR"` line.
`apps/api/internal/httpapi/` owns product routes and API response handling; `apps/api/internal/postgres/` owns tenant-scoped storage using queries in `apps/api/db/queries/` and generated code in `internal/postgres/gen/`.
The Go API checks every private request against an internal numeric user ID attached by `apps/api/internal/auth/`.
The old Node server and vanilla browser have been removed.
SQLite is not part of the running app.
`main.go` also handles the `vapid-keys` argument (prints the keys and exits) and, when the `VAPID_*` values are set, starts the `internal/push` scheduler, which ticks every minute and sends sequentially.
It always starts `auth.Service.RunPurge` on an hourly tick: `PurgeUnverified` deletes never-verified local accounts (no `email_verified_at`, a password hash, `created_at` older than `unverifiedLifetime`, 7 days) with `app_settings` and the rest going by cascade; signing up again resets `created_at`, so the 7 days restart, an account with an unexpired `verify` token is skipped (a resent link keeps it for that link's 24 hours), and verified accounts and legacy rows without a password hash are never touched.
Each tick then runs `PurgeExpired`, which deletes expired sessions and account tokens; each purge logs its own error and the tick carries on.
`apps/api/internal/reminder/` parses and validates the `PUT /api/reminder` body, and the reminder and push-subscription queries are in `apps/api/db/queries/reminders.sql`.
The cross-tenant statements are `ClaimDueReminders` (in `reminders.sql`), `PurgeUnverified` and the two expired-row deletes in `PurgeExpired`.
After bumping the postgres image, run the stored-zone check: `UPDATE app_settings SET reminder_time = NULL, reminder_time_zone = NULL WHERE reminder_time_zone NOT IN (SELECT name FROM pg_timezone_names)`.

## Accounts and security

Account data lives in PostgreSQL `users`, `sessions`, and `account_tokens` tables.
Migration `000006_create_local_accounts` added the account columns and these tables, and migration `000007` dropped the old Clerk ID column from `users`.
`000006`'s down raises an exception before any drop when a row has a null `clerk_user_id` (a local account), so a rollback past it is refused with nothing dropped, and otherwise restores `NOT NULL`.
Accounts are local only and use email, display name, Argon2id password hash, and email verification state.
Registration also creates an `app_settings` row.

Public account endpoints are `POST /api/auth/register`, `/verify`, `/resend-verification`, `/sign-in`, `/forgot-password`, and `/reset-password`.
`POST /api/auth/sign-out` and `GET /api/auth/me` require a session.
Authenticated account endpoints are `GET /api/account`, `PUT /api/account/name`, `/password`, `/email`, and `DELETE /api/account`.

Passwords must be at least 12 characters and at most 1024 UTF-8 bytes and are hashed with Argon2id (64 MiB, three iterations, one lane, random salt).
Sessions use 32 random bytes in an HttpOnly, SameSite=Lax cookie named `daybook_session`; only SHA-256 token digests are stored in PostgreSQL.
Cookies are Secure for HTTPS origins.
Sessions expire after 30 days.
API mutations require the configured exact `Origin`, including registration and account operations.
`DAYBOOK_ORIGIN` is kept in the browser's form (lowercase host, default port removed); an empty, zero-padded or out-of-range port fails startup, because no browser would ever send that origin.
Rate limits (HTTP 429 `rate_limited`, "Try again later.") use 15-minute windows: register 10 per IP and refused sign-ups (`signup-closed:<ip>`) 30 per IP; sign-in 50 per IP, 10 per email+IP and 50 per email, and a success clears only its email+IP key, as do a password reset and a password change for the address and the IP they come from; past the per-email cap, sign-in asks for the bot check instead of refusing (429 `bot_check_required`, "Too many sign-in attempts for this email. Complete the bot check, then sign in again."; the sign-in form then shows the widget above Sign in and sends `botCheckToken` with every later attempt), so failures from other addresses cannot lock the owner out, and it still answers 429 `rate_limited` when no bot check is configured; forgot-password and resend-verification 10 per email plus 20 per IP shared between them, answering a silent 202 unless the bot check is on and fails (400) or cannot run (503), and re-registering a still-unverified address spends the same 10-per-email budget (429 once used up, with the password swap rolled back); verify and reset-password 20 per IP, with reset checked before Argon2; account changes 10 per user.
Email-change mail has its own 24-hour budget (`emailChangeMax` 5, `emailChangeWindow`), counted per account and per new address after the password and email-in-use checks, because a successful account change clears the 10-per-user key.
Expired entries are pruned at most once a minute, and IPv6 clients are bucketed by /64.
Known limits: a shared NAT shares the per-IP buckets, and 5 or more IPs can reach one email's 50 cap and block its sign-in for 15 minutes.
Password changes and resets revoke all sessions.
A sign-in or verification stores its session only while the account still has the email and password hash it checked (`startSession`, whose `INSERT ... SELECT` locks the user row `FOR SHARE`, so it waits for an uncommitted credential change and then rechecks), so a sign-in racing a reset, password change or email change gets 401 instead of a session that outlives it.
Email changes require the current password, send a confirmation to the new address, and revoke sessions when confirmed.
Password change, reset and email-change confirmation also delete all of the user's push subscriptions and pending reset and email-change tokens in the same transaction.
Registration can be invite-only: `DAYBOOK_SIGNUP_ALLOWLIST` is a comma-separated list of email addresses (each trimmed, lowercased, valid, at most 254 characters; the single word `open`, any case, means anyone may sign up; unset or empty also means open for local development; any bad entry, including `open` mixed with addresses, is a startup error; the production overlay requires a non-empty value, so the owner writes either the list or `open`, and an explicit `open` is a startup error without Turnstile keys and without `DAYBOOK_LEGAL_STATUS=final` (trimmed, exact) plus the seven other legal values valid as `legal.ts` reads them (non-empty, at most 120 characters, no control character, `<` or `>`, and a real `YYYY-MM-DD` date), so placeholder legal text never ships and `/privacy` and `/terms` cannot answer 500; unset or empty stays open without them).
Only `POST /api/auth/register` reads it.
`register` also requires `"ageConfirmed": true`, else 400 `age_required` ("Confirm you are 13 or older to create an account."), checked after input validation and before the allowlist, so it costs no Argon2 or database work.
After those checks and before the register limiter, an address not on the list gets 403 `signup_closed` (counted in its own `signup-closed:<ip>` limit of 30 per 15 minutes, then 429), without Argon2 or any database access.
A bot check guards the three public endpoints that send mail, and sign-in past its per-email cap: `register`, `forgot-password`, `resend-verification` and `sign-in` take an optional `"botCheckToken"` that the server redeems through the `BotCheck` interface (Cloudflare Turnstile, `internal/auth/turnstile.go`).
The check is off, and the field ignored, unless `RequireBotCheck` sets one; `main.go` does so when `TURNSTILE_SECRET_KEY` is set.
`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` must both be set or both be empty (a startup error otherwise; the api reads the site key only for that check).
When the secret is one of Cloudflare's three test secrets (`1x`, `2x` or `3x` followed by `0000000000000000000000000000000AA`), `Config.TurnstileTestKeys` is true and the api logs `Turnstile test secret in use` at Error level on start, because the always-pass secret silently turns the check off.
In `register` it runs after the `register:<ip>` limiter and before Argon2 and the database.
In `forgot-password` and `resend-verification` it runs after email validation and the `mail:<ip>` limiter (a reached IP limit still answers a silent 202 without calling Cloudflare) and before the per-email `reset:`/`verify:` limiter, so a failed check spends no per-email budget.
A bad, missing or reused token gives 400 `bot_check_failed` ("The bot check didn't pass. Try it again.").
Any other verify error, such as a Cloudflare outage, a timeout or a non-visitor error code, fails closed with 503 `bot_check_unavailable` ("The bot check isn't responding. Try again in a minute.") and logs `bot check` at Error level.
Auth and account JSON bodies are limited to 8 KiB, which fits the longest legal register body with a 2048-character token.
Account deletion requires the current password and cascades to content, including subscriptions and journal versions.
Each user has a 5-device cap.
The reminder claim is safe across several instances, while the account limiter stays process-local.

Verification and email-change links expire after 24 hours; reset links after one hour; each email states its link's lifetime (from `tokenLifetime` in `routes.go`).
After sign-up the form is replaced by a "Check your email" view (focus moves to its heading; "Use a different email" restores the form).
The sign-up link opens `/verify-email`, which does not post on load: it removes the URL hash, keeps the token in state, and asks for the sign-up password ("Verify and sign in").
On 200 it goes to `/dashboard`; on `wrong_password` it shows the message and keeps the field; on `invalid_token` it shows the message and the resend form.
An email-change link (`purpose=email`) still verifies on load without a password.
Verifying a sign-up (`POST /api/auth/verify` with `token` and `password`) needs the password chosen at sign-up, so the link alone never activates an account, and signs the user in: 200 with the account JSON and the `daybook_session` cookie, as sign-in does.
A wrong password gets 401 `wrong_password` and keeps the link usable; an unknown or expired token gets 400 `invalid_token` without an Argon2 check.
Email-change confirmation (`purpose: "email"`) takes no password and answers 204.
Signing up again with an address that is still unverified replaces its name and password and deletes its earlier links in the same transaction (202 like a new sign-up); a verified address still gets 409 `email_in_use`.
When sign-up or an email change (`PUT /api/account/email`) cannot send its link (the SMTP server is down or refuses, for example over a daily quota), the API logs `send verification` or `send email verification` at Error level and answers 503 `mail_unavailable` ("We couldn't send the email right now. Try again in a while."); a failed SMTP `QUIT` after the server accepted the message counts as sent; the sign-up account stays unverified and signing up again later sends a new link, and the email stays unchanged until a link is confirmed.
The verify update only applies while the user's password hash equals the one just checked, so a re-registration that lands in between rolls it back with 400 `invalid_token`.
Resend works from sign-in, or from `/verify-email` when a verification link is missing, invalid or expired; email-change links are not resent there.
Tokens are random, single use, stored only as hashes, and placed in URL fragments so the browser sends them by POST.
`apps/api/internal/auth/mail.go` sends through Mailpit by default.
It writes the `From` (with the optional `SMTP_FROM_NAME` as the display name), `To`, `Subject`, `Date`, `Message-ID` (random, on the `SMTP_FROM` domain), `MIME-Version` and UTF-8 `Content-Type` headers itself, because providers' spam filters penalise mail without them (this closes the private-launch spec's open `Date` / `Message-ID` item); the envelope sender stays the bare `SMTP_FROM`.
External SMTP uses STARTTLS and optional username/password; implicit TLS on port 465 is not supported.
Mailpit is a local capture inbox; no real mail is delivered with defaults.
To deliver real email during local development, fill the five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`, `Dearo` in `deploy/.env.example`) in ignored `deploy/.env`, restart the stack, and resend verification from sign-in for an existing unverified account.
Resend returns the same accepted response even on mail failure and logs that failure in the API.
Links retain `DAYBOOK_ORIGIN`; the default localhost origin works only on the host computer.
Registration is invite-only when the allowlist holds addresses; an address not listed gets 403 `signup_closed`.
New accounts must verify by email, so `/` must not be publicised until the five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`) and a non-localhost `DAYBOOK_ORIGIN` are set.

## Product API and storage

`GET /api/health` is public and answers `{"ok":true}`, plus `"mailNearLimit":true` while the daily email count is at 80% of its limit.
It pings the database through `Options.DBPing` (`pool.Ping` in `main.go`) with a 1 s timeout and shares one result for 5 s; when the ping fails it answers 503 `{"ok":false}` with no detail and writes no log line.
The private API includes settings, dated journal entries (`PUT /api/journal/{date}` takes optional `base` and `snapshot` and returns `otherDevice` when it kept another writer's text) with a version list and per-day delete (`/api/journal/versions/{date}`) and month/status/streak views, thoughts and thought types, wishlist, dashboard, global search, memories, backup export, and restore.
All product endpoints run behind `auth.Service.Middleware` and use the session's internal user ID.
`apps/api/internal/httpapi/handler.go` registers account routes before the private catch-all route.
`GET /api/thoughts?from=…&to=…` takes RFC3339 instants (half-open on `createdAt`) and cannot be combined with `q` or `typeId`; `/journal/{date}` uses it for its "Thoughts from this day" card.
`GET /api/memories/on-this-day?date=&timeZone=` returns `{items}`: at most the 20 newest earlier-year entries and thoughts on the same month and day as `date` (a Feb 28 request in a non-leap year also matches Feb 29), a thought's day being its `createdAt` in `timeZone`; `timeZone` must be `UTC` or contain `/`.
The home page "On this day" card uses it.
`GET /api/review/year/{year}` returns aggregates only (`daysWritten`, `totalWords`, `longestEntry`, `busiestWeekday`, `longestStreak`, each stat null when the year is empty) for any four-digit year; the dashboard `activity` covers only 370 days, so the year view uses this endpoint.
`GET /api/dashboard` includes an `activity` array of `{date, words}` for every non-empty entry from 370 days before `today` through `today`, oldest first.
`GET`, `PUT` and `DELETE /api/reminder` and `POST` and `DELETE /api/reminder/device` manage the reminder; `GET` returns `{time,timeZone,devices,thisDevice,publicKey}`.
A reminder is sent within a 60-minute window after the set time, at most once per local day for a given time (moving to a new time re-arms today; turning reminders off and on, or saving the same time from a device in another zone, does not), and not when that day's entry is non-blank.
The reminder's day is the local date at the set time, so a window that crosses local midnight (for example 23:30 to 00:30) still claims, and checks the entry of, the day it started.
The scheduler claims a user before sending; when listing devices fails, or no device accepts and at least one send failed with a network error, timeout, 429 or 5xx, it releases the claim (`ReleaseReminderClaim`, guarded by the claimed reminder day) so a later tick in the window retries.
A user is never released after any device accepted, and a crash between claim and send still loses that day's reminder.
Every web API request also carries `X-Daybook-Time-Zone` (the browser's IANA zone, `browserTimeZone` in `apps/web/lib/api.ts`); `Options.today` (`internal/httpapi/today.go`) uses it for "today" in wishlist state, the streak, the dashboard month summary, search dates, the birth-date check, restore and the export file name, and falls back to `Options.Today` (the date in Asia/Taipei) when it is missing or not `UTC` or an Area/City name.
A thought create or update whose type another device deleted after the type check gets the same 400 as an unknown type.
Request and response shapes are defined by route handlers and web types; keep them synchronized.

Migrations in `apps/api/db/migrations/` are applied in order by Compose before the API starts.
Migration `000008` adds the reminder columns (`reminder_time`, `reminder_time_zone`, `reminder_sent_on`) on `app_settings` and the `push_subscriptions` table (endpoint, owner, `created_at`).
Migration `000009` adds `journal_versions` with a composite FK to `daily_entries` and `ON DELETE CASCADE`; its down (`DROP TABLE`) is a safe rollback because the table holds only derived data.
Migration `000010` truncates `thoughts.created_at` to milliseconds, and `CreateThought` stores it truncated, so the memories cursor (millisecond `createdAt` plus id) matches stored values exactly; its down is a no-op.
Migration `000011` adds `reminder_sent_time`, the reminder time the day's claim was for, backfilled from `reminder_time` where `reminder_sent_on` is set; only the last claimed time is kept, so moving back to an earlier time still inside its window resends.
Releases follow expand-then-contract: the new API must accept the previous web build's requests, and a contract step (dropping a column or table, removing a route or field) ships at least two releases and 30 days after its expand step.
Open tabs keep running old web code, and the service worker gives them no new code, so an old tab can send a request the new API refuses (it shows "Not saved" and keeps the draft) or be forced to reload by Next on a missing chunk (untested).
Every web request carries `X-Daybook-Contract` (`API_CONTRACT` in `apps/web/lib/api.ts`).
A POST, PUT, PATCH or DELETE on the protected routes whose header is below `max(Options.MinWebContract, minWebContract)` (`handler.go`; a missing or unparseable header counts as 0) gets 426 `client_outdated` ("Dearo has been updated. Reload to continue."), after the Origin and session checks; health, auth and account routes and every read are never refused.
Bump `minWebContract`, `API_CONTRACT` and `CONTRACT` in `scripts/load-test.mjs` together, in the release that stops accepting the previous web build's writes; all three are 0 today.
The client's `onOutdated` drives `UpdateBanner`.
Tabs from before the handshake send no header, so after the first bump they get a generic "Not saved".
Expand-then-contract still applies to response shapes, because reads are never refused.
Old data is kept as read-only archives under ignored `data/` (and in the separate `daybook-local` volume where one still exists); the app does not use them.

Settings exports and restores are scoped to one account and exclude account records.
`POST /api/restore` accepts at most 50 MiB (`maxRestoreBodyBytes`), so `GET /api/backup` (downloaded as `dearo-<date>.json`) builds the indented document first and returns 413 `backup_too_large` instead of a file when it is larger; every exported backup is therefore restorable.
`ExportBackup` reads settings, entries, thought types, thoughts and wishlist in one read-only REPEATABLE READ transaction, so a write from another device during the export cannot leave a thought whose type is missing.
Restore rejects a NUL character in any text field with 400 `invalid_backup` ("Backup contains invalid text."), since PostgreSQL text cannot store it.
Settings also exports a year or all entries as Markdown (`dearo-journal-<year|all>.md`, headed `# Dearo journal`), built in the browser from `GET /api/backup?markdown=1` (`loadMarkdownDocument` in `lib/backup.ts`, whose error text the Markdown card shows): that form returns the journal only (`ExportJournal`, schema v4, no thoughts or wishlist), as compact unescaped JSON with `Cache-Control: no-store`, no `Content-Disposition` and no size guard, so an account whose backup is too large to download can still export its text; the file is plain text and cannot be restored.
`GET /api/backup` (both forms), `POST /api/restore` and `GET /api/journal/versions/{date}` share one in-flight slot per account (`heavyReads` in `heavy_reads.go`): a second request waits up to `heavyReadWait` (10 s) for the slot, then gets 429 `rate_limited` without a store call, so another device's export does not break conflict recovery or the plain-link Export backup (a client that disconnects while waiting is dropped silently).
A restore also takes one of `maxConcurrentRestores` (2) server-wide slots, waiting up to `heavyReadWait` and then answering 503 `busy`; it takes both slots before reading its body, because buffering and decoding up to 50 MiB is what uses the memory.
Known inputs for the security review: the version-history GET has no size bound beyond that slot, and the plain backup's indented, escaped JSON can be several times the stored size.
Reminder settings and subscriptions are excluded from the per-account export and untouched by restore; journal versions are excluded from the export and cleared by restore (the cascade from `ClearBackupDailyEntries`); the backup schema stays v4.
Each account is capped at 40 MiB (`maxUserStorageMiB` and `MaxUserStorageBytes` in `postgres/storage.go`; `UserStorageBytes` in `db/queries/storage.sql` sums the byte length of `daily_entries.content`, `journal_versions.content`, thought title and content, wishlist title and notes, and thought type names, plus 256 bytes per row).
The seven covered writes (journal save, thought type create and rename, thought create and update, wishlist create and update) run in a transaction under the user's row lock and return 413 `storage_full`, with a message built from the constant, when they leave the account over the cap and larger than it was; a write that does not grow the account always succeeds, and deletes and restore are not checked.
In a journal save the 10-minute interval copy is skipped when `before + len(content) + 256` passes the cap, `other` and growing `snapshot` copies are refused, and copies for clear, halving and a `snapshot` whose text is not longer than the old are exempt (so undo works at the cap) only up to twice the cap, with the overshoot bounded by 20 versions per day.
The transaction sets `lock_timeout` to 3 s, and a lock wait that times out returns 503 `busy` with the transaction rolled back, so autosave retries it, a new thought's first POST included.
`scripts/storage-bytes.sql` prints one `storage|<largest account bytes>|<accounts over 30 MiB>|<largest account's version bytes>` line with no ids; run it through stdin into the db container (README Operations, **Storage**), never with `-f`, since the file is not inside the container.
Full database backups use custom-format `pg_dump` from `daybook-self-db-1` into ignored `data/backups/`.
`scripts/backup-postgres.sh` is the Linux server job (run from cron): one exported-snapshot dump plus a `.counts` file taken from `scripts/db-counts.sql` (read-only row counts, no emails, six per-user table counts including `journal_versions`), a `restic backup` of both, `restic forget` keeping 14 daily and 8 weekly snapshots, then deletion of local dumps older than `DAYBOOK_BACKUP_KEEP_DAYS` (default 7) only after the copy succeeded, a disk check against `DAYBOOK_BACKUP_MAX_DISK_PCT` (default 85), the `OK` line in `data/backups/backup.log` last, and a heartbeat ping to `DAYBOOK_BACKUP_PING_URL`.
Any failure appends a `FAILED` line and pings `/fail` through an exit trap.
`--dump-only DIR` writes only the dump and counts, and `--check DUMP` restores into a throwaway PostgreSQL container and compares counts.
`scripts/ops-alert.sh` is the ten-minute server check (cron, from the repository root): it pings `DAYBOOK_ALERT_PING_URL`, or its `/fail` URL when anything is wrong, and prints counts only, never a log line or a secret.
Its outputs are `errors` (`"level":"ERROR"` lines in the api log of the last 11 minutes), `near_limit` (the `email sending near daily limit` warning), `test_keys` (Cloudflare test secrets in the running api container's environment, read with `docker inspect`, not from logs), `disk_pct` (against `DAYBOOK_BACKUP_MAX_DISK_PCT`, default 85), `logs=unreadable` when the log read fails, `cert_days` or `cert=unknown` (the site certificate of the `DAYBOOK_ORIGIN` host from `deploy/.env`, failing under 14 days) and `restarted` (api, web, db and proxy containers Docker restarted, `RestartCount` above 0, within the last 11 minutes).
`scripts/usage-counts.sql` prints one `usage|<day>|<created>|<verified>|<wrote>` line of aggregate counts for a calendar day in Asia/Taipei (yesterday unless `-v day=YYYY-MM-DD` is passed).
It is read-only (`BEGIN READ ONLY`) and sets `\set QUIET on` so the daily cron output holds only that line, appended to `data/backups/usage.log` on the server; `node scripts/ops-check.mjs --usage <file>` validates and summarises a pasted log.
`scripts/backup-postgres.ps1` starts the database if needed, copies each new dump to an existing operator-specified folder, verifies the copy's SHA-256 hash, logs the result, and returns the database to its previous running state.
The README records manual backup commands, a daily Windows Task Scheduler setup, and an isolated restore check using an ephemeral, network-isolated PostgreSQL 18 container.
Full dumps include the push endpoints and reminder columns, so keep the `deploy/.env` VAPID keys with the backups, or run `DELETE FROM push_subscriptions` after restoring onto a stack with other keys.
The `.ps1` script has no automatic retention; the second folder must be on another drive or sync off the computer for drive-loss protection.

## Verification

`.github/workflows/ci.yml` runs `bash scripts/ci.sh` on every pull request and on pushes to `main` (Ubuntu runner, Node 24, after `npm --prefix apps/web ci`; on a pull request it first fetches `main` as a local branch, because `test/ops-check.test.js` compares `scripts/db-counts.sql` with it).
The same script is the local gate.
It runs `npm test`, then (with Docker) `scripts/test-api.sh`, the sqlc drift check and the web production build, stopping at the first failure, and `--fast` runs only `npm test`.
`.githooks/pre-push` runs the fast gate before every push once a clone has `git config core.hooksPath .githooks`.
Run `npm --prefix apps/web install`, then `npm test` from the repository root.
Root tests cover the `.claude/workflows/` scripts, the `daybook-company` skill's rules and eval cases (including the AC-34 pin that `ops-check` may read only the response headers of an unauthenticated `GET /`), `scripts/run-tokens.mjs` (`test/run-tokens.test.js`, on fixture transcripts in `test/fixtures/run-tokens/`), `scripts/ops-check.mjs` (`test/ops-check.test.js`, against a local HTTPS server with the test-only self-signed localhost certificate in `test/fixtures/ops-check/`, including the landing page's nonce CSP cases), `scripts/company-dashboard.mjs` (`test/company-dashboard.test.js`, on inline notebook tables, plus every route over HTTP from a temporary notebook), `scripts/ops-alert.sh` (`test/ops-alert.test.js`, with Git Bash on Windows, against a stub `docker` and `openssl` on the `PATH`), `scripts/load-test.mjs` (`test/load-test.test.js`, against a fake API), and the web checks.
`npm --prefix apps/web test` runs `typecheck` (`next typegen && tsc --noEmit`, so the route types are fresh and a type error fails without a build), then `lint` (`eslint . --max-warnings 0`; `apps/web/eslint.config.mjs` is Next's `core-web-vitals` and `typescript` configs with no rule overrides), then the unit tests.
`apps/web/eslint-suppressions.json` is ESLint's baseline of the violations that predate the linter, in three rules (`react-hooks/set-state-in-effect`, `react-hooks/refs`, `@next/next/no-html-link-for-pages`): the rules stay on, so a new violation fails, and fixing a recorded one fails with unused suppressions until `npx eslint . --prune-suppressions` is run in `apps/web`.
Never add to that file for new code.
`scripts/load-test.mjs` is the pre-launch load test: it registers users (50 a minute for 10 minutes by default), verifies each through Mailpit and keeps them writing and reading, checking for 5xx responses, p95 latency and a live `/api/health`.
It runs only against the throwaway Compose project `daybook-1d-load`, never the live stack: `deploy/compose.load.yaml` overlays the api and web images with `pull_policy: never`, and it also resets `proxy` and `mailpit` to `ports: !reset []` (Compose 2.24 or later), so the overlay publishes no ports, and its header holds the three commands (`up -d --no-build`, the `node:24-alpine` run, `down -v`, each with `--env-file ~/daybook-load.env`).
It skips Caddy, TLS and a full database.
`test/workflows.test.js` runs each workflow against stub agents, using no real agents or tokens, and checks control flow, model tiers, difficulty routing, the clean-tree guard, the agent cap, the `daybook-ceo-eval` grader, and that the helper code copied into each script stays identical.
Run `npm --prefix apps/web run build` for the production frontend.
Run the Go checks from Git Bash with `bash scripts/test-api.sh`; it needs only Docker, not a host Go install.
The script starts a disposable PostgreSQL from the Compose image (tmpfs, internal network) and creates one database, migrated with Compose's migrate image (`up`, then `down 1`, then `up` again, so the newest down file is exercised), for `DAYBOOK_TEST_DATABASE_URL` (the store tests and the local account flow).
A second database, `daybook_rollback`, is migrated `up`, given one local account, rolled back with `goto 5`, which must be refused while the account exists (credentials and tables intact); after the account is removed `goto 5` must succeed, restore `NOT NULL` and leave version `5`, and `up` runs again, so the older down files run against a real `users` row.
It then runs staticcheck (`honnef.co/go/tools` pinned to `v0.8.2` in the script and bumped by hand, since Dependabot does not see it; ST1005 is off because the API's error strings are its user-facing messages; it runs before the tests' network is cut, because `go run` fetches it), `go vet` and every Go test with the Go image from `apps/api/Dockerfile`, fails if any database test skipped, and removes the containers on exit.
`PKG` limits the packages, and extra arguments pass through to `go test`.
`MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` checks generated code.
Build with `go build ./cmd/api` and Go 1.27.1.
`apps/web/e2e/public-pages.spec.ts` is the signed-out check; its legal-page mailto assertion runs only when `DAYBOOK_E2E_EXPECT_CONTACT` is set to the address the server under test was given.
`apps/web/test/service-worker.test.ts` covers `sw.js`; `cleanup.test.ts`, `dashboard-stats.test.ts`, `home-view.test.ts`, `page-head.test.ts` and `pages.test.ts` cover the redesign's helpers and markup; the offline behaviour also needs a manual check on the rebuilt image (DevTools Offline reload of `/dashboard`, `docker compose stop web` reload, `curl -I http://127.0.0.1:4318/sw.js`).
Push delivery is checked manually on real devices over HTTPS.
`apps/web/test/operations.test.ts` pins Caddy's `?` default CSP and log exclude, the load overlay's port reset and (the AC-27 parity test) that `scripts/storage-bytes.sql` repeats the five `storage.sql` subqueries and leaves `db-counts.sql` unchanged, `apps/web/test/proxy.test.ts` pins the nonce CSP and walks `public/` against the proxy matcher, `docs.test.ts` pins the rollback order (the proxy is recreated before the web) and the storage command, and `test/load-test.test.js` pins the contract header and the p95 exit code, the Compose log settings, the Dockerfile pin, `dependabot.yml` and the log rule.
The e2e test "every page sends one nonce CSP and reports no violation" in `public-pages.spec.ts` checks exactly one nonce policy and no `securitypolicyviolation` event on public pages, and on signed-in pages when `DAYBOOK_E2E_STORAGE_STATE` is set; other tests there cover the 404 pages, the nonce changing per load and the dark theme on `offline.html`, and `daybook.spec.ts` covers the `storage_full` and `client_outdated` save states and the Reload button.
They run through Caddy on a throwaway stack with the production build, an owner step.
The bot check e2e test in `apps/web/e2e/auth.spec.ts` runs only when `DAYBOOK_E2E_TURNSTILE=1`, meaning the app under test has the Cloudflare test site key `1x00000000000000000000AA`.
With that flag `public-pages.spec.ts` waits for the widget's token instead of network idle on `/sign-up`, `/forgot-password` and `/verify-email`, because Turnstile's iframe keeps a request open, and expects the test key's fixed token in the resend body.
The sign-out e2e test runs only when `DAYBOOK_E2E_EMAIL` and `DAYBOOK_E2E_PASSWORD` are set.
`apps/web` Playwright tests require a running local app, a signed-in storage state in an ignored file, and explicit restore opt-in; see its Playwright config.
`docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` must pass with the three overlay variables set (`DAYBOOK_SIGNUP_ALLOWLIST=open` counts) and fail with `DAYBOOK_SIGNUP_ALLOWLIST=` empty.
`caddy validate` runs on `deploy/Caddyfile` both with the default address and with `-e DAYBOOK_SITE_ADDRESS=https://daybook.example.test`.
Run `bash -n scripts/backup-postgres.sh`, and exercise `--dump-only` then `--check` against a throwaway project such as `daybook-backup-test` (kill the insert loop with `kill -9` in Git Bash, then `down -v`).
Do not use gofmt as a gate on Windows checkouts: `core.autocrlf` makes it flag every file.

`.claude/workflows/` holds Claude Code workflows that use these commands.
`daybook-spec` judges three competing approaches, then writes a reviewed spec to `docs/superpowers/specs/` and a task plan to `docs/superpowers/plans/`; `daybook-feature` accepts that plan as `{plan}`.
After the plan, `daybook-spec` starts a fresh agent each round that asks "Is there something we missed?" and fixes the spec and plan, until a round finds nothing or `{gapRounds}` (default 5) runs out; the result reports `gapsPerRound` and `gapsDry`.
With `{feature: true}` and no gaps left it then runs `daybook-feature` on the plan as a nested run, forwarding `commit: false`, `retro: false` and the remaining `maxAgents`; without `feature` it stops so the owner can review the open questions.
`daybook-feature` and `daybook-bugfix` change code and call `daybook-verify` and `daybook-review`.
They refuse to start when the working tree has uncommitted changes, apart from the lessons file and, for a plan run, the plan and spec files; pass `{allowDirty: true}` to override.
When the checks are green they commit the change, provided no review finding rated critical or high is left unverified; bugfix also requires that no confirmed critical or high review finding is open.
The commit goes on the current branch, or on a new `feature/<slug>` or `fix/<slug>` branch when the current one is `main` or `master`.
They never push, amend, or bypass hooks, and they never commit when `{commit: false}` or `allowDirty` is set.
Run concurrent code-changing workflows in separate git worktrees under the ignored `.worktrees/`.
`daybook-contract-sync`, `daybook-docs-drift`, and `daybook-bug-hunt` audit the whole tree and edit only with `fix`, except bug-hunt, which never edits.
Agents launched through the `ask` helper first read `.claude/workflow-lessons.md`; `plain` agents and the retro agent do not.
Each run ends with a retro agent that records lessons only when the run's numbers show a problem; pass `{retro: false}` to skip it; feature, bugfix and contract-sync forward it to their nested verify and review runs.
`daybook-retro` consolidates the lessons and returns proposed script edits without applying them.
Each workflow pins every agent's model and effort in a `TIERS` table keyed by agent-label prefix, and a label with no tier throws instead of inheriting the session settings.
Work is rated easy, medium or hard, and the rating goes into the label so it selects the tier.
Bugfix and spec rate the whole request with a triage agent, or take `{difficulty}`.
Feature rates each plan step, verify rates each failure, review rates the diff, and bug-hunt rates each area.
An easy bugfix investigates only the likely layer and moves up one level if nothing solid turns up; an easy spec skips the approach comparison and two of the four critics.
When an attempt fails, the workflow retries one tier higher, up to the `opus`/`high` ceiling that no tier exceeds, on: a blocked feature step, verify's last fix round, and bugfix's third repro attempt.
Every workflow accepts `{maxAgents}`: the shared tier helper counts each agent it starts and, at the cap, starts no more, so a run stops between agents.
Nested runs get the remaining allowance and report back, every result carries `agentsUsed`, and a run that hit the cap carries `capped: {limit, used, skipped, stoppedAt}` (the phase where it stopped) and skips its retro; a capped bug-hunt never reports `endedDry` and lists candidates it could not fully judge in `unjudged`.
Likewise, a review finding missing any skeptic vote, and a docs-drift claim or contract-sync mismatch whose verifier never ran (agent cap or a dead agent), is returned under `unverified` instead of being counted as refuted.
Without `maxAgents` there is no cap; the retro agent never counts toward it.
`daybook-security` is report only: with `{range}` a scope agent lists the changed files (none stops the run) and the script maps them to fixed areas by path prefix (auth, tenant, http, web, deploy, scripts), sending files in no area to an `other` finder; without a range it sweeps every area, or those in `{areas}`, and a range whose touched areas are all filtered out returns `skipped`.
One finder per area applies every security lens; an area whose finder failed or was capped is listed in `missedAreas`.
Nearby duplicates keep the most severe candidate, each candidate gets three votes (exploitable, reach, mitigated) and is kept on 2 of 3, and a candidate missing a vote is returned under `unverified`.
The finder and verifier agents of `daybook-review`, `daybook-bug-hunt` and `daybook-security` run as the built-in `Explore` agent type, which has no Edit or Write tool but still has Bash and does not receive CLAUDE.md files.
Project agent types in `.claude/agents/` do not load in the desktop app's sessions, so none are used.
`daybook-ceo-eval` replays the CEO's planning step: it takes `{cases}` (the CEO passes `.claude/skills/daybook-company/eval/cases.json`), runs one Opus planner per case on `planning.md`, and grades each JSON plan in plain code for routing, order, clarifying questions, authority and budget; any authority miss fails the run.

`.claude/skills/daybook-company/` is the CEO skill that runs these workflows as an AI company (design: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md` and its phase 2 and phase 3 specs).
It plans the owner's request by `planning.md` (routing, when to ask, board-only actions, parallel or serial, budget) and launches department workflows with `{retro: false, maxAgents}`, after checking the cycle cap (the owner's `cap Nm`, or `10m` by default; a `+Nk` turn target is optional), a clean tree and Docker.
The cycle cap counts price-weighted tokens (input 1, cache write 1.25, cache read 0.1, output 5): the CEO estimates each plan from per-agent rates, sets `maxAgents` from the remaining cap, and after each run measures its real spend with `node scripts/run-tokens.mjs <transcript dir>`.
Up to 2 build tasks with non-overlapping files run at once, each as its own session started with `start_session` in its own worktree under `.claude/worktrees/`; a turn target does not reach those sessions, so `maxAgents` bounds them.
Any change to `SKILL.md`, `rulebook.md`, `planning.md` or `eval/cases.json` is committed only after `daybook-ceo-eval` passes, with its run id in the commit message.
It records state in the `company/notebook` branch, checked out at `.worktrees/company-notebook`, and is the only writer of the lessons file there.
For a feature it runs `daybook-spec` on the task branch, commits the spec and plan there, writes the owner's answers over the spec's open-question defaults, and only then launches `daybook-feature`.
Security requests go to `daybook-security`, and a finding becomes work only when the owner asks for that fix.
Operations has no agents: the CEO runs `node scripts/ops-check.mjs <url>` itself, which uses Node built-ins to `GET` the public `/api/health` 3 times (each with a 10 s deadline for the whole request), read the TLS certificate and make one unauthenticated `GET /` that reads only its `Content-Security-Policy` header (the body is discarded), and prints JSON with `problems` when any try is unhealthy or fails, any healthy try reports `mailNearLimit` (today's email count is at 80% of `DAYBOOK_EMAIL_DAILY_LIMIT`), the median is over 1500 ms, the certificate has under 14 days, or the health response carries no `Content-Security-Policy` header (a Caddyfile change that never reached the running proxy; it prints `csp` in the JSON), or that page header is missing, its `script-src` lacks `'nonce-` or contains `'unsafe-inline'` (it prints `pageCsp`: `ok`, `missing`, `no-nonce` or `unsafe-inline`, beside `csp`); exit is 1 when there are any problems, 2 on bad usage.
The rulebook's allowed outside look covers that page request.
The production URL lives only in the notebook's `board.md`.
For inside checks the CEO hands the owner the `scripts/db-counts.sql` command, and the pasted output is validated by `ops-check.mjs --counts <file>`, which rejects any line outside the script's format without printing it, and a paste without exactly one migration line and one of each global line, and otherwise returns only totals.
The rulebook's second vetted query is `scripts/usage-counts.sql`: the CEO hands the owner its cron output, and `ops-check.mjs --usage <file>` validates each `usage|` line in the same way and returns a single summary: the number of days, the first and last day, `created` summed over all days, and `verifiedLast` and `wroteLast` from the last day only (no per-day rows).
`rulebook.md` lists what only the owner may do.
`test/company.test.js` checks those rules are present.
`npm run dashboard` serves the owner's read-only briefing at `http://localhost:4400` (bound to 127.0.0.1): `scripts/company-dashboard.mjs` re-reads the notebook's `board.md`, `scorecard.md` and `decisions.md` (from `.worktrees/company-notebook/company/` beside the main repository, else this checkout's `company/`, or the directory given as its argument) on every request.
It serves nine server-rendered pages from a fixed map (`PAGES`); the bar's tabs are real links with `aria-current="page"` on the current one, and any other path returns 404.
The overview (`/`) is laid out as a board pack (visual direction in `.impeccable/surfaces/scripts-company-dashboard-mjs.md`, its design tokens and rules in `DESIGN.md` with the `.impeccable/design.json` sidecar, product context in `PRODUCT.md`): an agenda of numbered motions, one per decision waiting for the owner, each with the problem, its git position and evidence, and two visible `/daybook-company <verb> <task>` commands matching its ask (review or revert a held fix already on `main`, review or drop one not merged, redesign or drop, approve or stop, unblock or drop); standing reports (a fix-to-release line, tokens against the summed cycle caps and one ledger row per cycle against its cap, trust and trend, departments); minutes, the owner's latest five board actions from `decisions.md` (rows whose department starts with `Board`, quoting the owner's instruction); and open review follow-ups led by the reviewer's note.
Each overview section heading links to its section page, which shows every row with no slice: `/agenda` (each motion with where, branch, department, updated date, the full step reached and each decision-log entry for the task), `/release` (every `fix/` and `feature/` board row with its status and the merge commit and date on `main` and `origin/main`), `/spend` (every cycle with its work, spend, cap and who set the cap, plus the scorecard's per-workflow rates table), `/trust` (every cycle's first-pass green, rate, change from the graded cycle before, tokens per task, blocked, reverted and overruled), `/departments` (each department's tasks), `/minutes` (every `Board` row, newest first, with what was done), `/follow-ups` (every open finding with department, branch, merge state and date) and `/tasks` (every board row with all its columns, and the decision-log rows whose task is that task or starts with it followed by ` (`; log rows tied to no board task and not `Board` are listed after).
A row written above the board's header (it parses as its own one-row table) is still read as a task when it has as many cells as the header and a valid status.
A step reading `N <severity> review findings` is an open follow-up, like `open <severity> review: <note>`.
In tables a task waiting on the owner shows its agenda label, so the mark and the word agree.
The lead names what to look at when the latest cycle used over 90% of its cap, anything was reverted or overruled, or a follow-up is high severity; otherwise it only says everything else ran without the owner.
Autonomy is finished board tasks over all tasks that are not in progress.
Trust sums the scorecard's `Reverted` and `Overruled` columns.
The overview's trend compares the last two cycles with a first-pass grade on first-pass rate and tokens per task.
A board row is a decision when it is blocked, waiting for the owner, or its step says it needs a redesign or must not merge without owner review.
"Merged into main" and "On GitHub" come from merge commits (hash, date and subject) in `git log main` and `git log origin/main`, not from the board, because fix branches are deleted after merging; a held fix found on `main` is listed first as urgent.
Bug descriptions come from the decision log's `Why` text after `):`.
Its only action copies a `/daybook-company` instruction for the owner to paste.
Its fonts (Public Sans and JetBrains Mono, latin woff2 under the SIL OFL, licences beside them) are committed in `scripts/fonts/` and served from a fixed map at `/fonts/<name>.woff2`, so the page makes no outside requests.

Before finishing any code or configuration change, compare its diff with this document and update changed facts.
`npm test` must pass.
