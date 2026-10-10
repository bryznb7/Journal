# Daybook codebase context

This document describes the current running app. Source and tests are authoritative when they disagree with this file. Historical plans under `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md` describe the former Clerk and SQLite migration work; they are not the active architecture.

## Runtime

Daybook is a local multi-user journal application. Users can write daily entries, thoughts, and wishlist items; browse dashboard, calendar, memories, and search; choose appearance and a birth date; and export or restore their own content.

`start.cmd` starts Docker Compose project `daybook-self`, stopping the older `daybook-local` project first without deleting its volume. The active browser origin defaults to `http://127.0.0.1:4318`. `deploy/compose.yaml` runs PostgreSQL 18, a one-shot SQL migration container, the Go API, Next.js, Caddy, and Mailpit. Caddy routes `/api/*` to Go and all other paths to Next.js. Mailpit's browser inbox is exposed only on `127.0.0.1:8025`; its SMTP port 1025 is internal to Compose. The active PostgreSQL and Mailpit data have separate named volumes. `deploy/.env.example` lists local settings and SMTP replacement instructions. `deploy/.env` and `data/` are ignored.

`apps/web` is the Next.js 16 browser application. Its authenticated shell calls `GET /api/auth/me` before loading private data and redirects unsigned users to `/sign-in` with a same-origin return URL. The app implements dashboard, journal, memories, thoughts, wishlist, settings, search, account, sign-in, sign-up, verification, and password recovery routes. The account menu is implemented in `apps/web/components/app-shell.tsx`; account and auth forms live in `apps/web/features/account/`.

The root `/` route redirects to the signed-in dashboard; there is no separate public landing page. `apps/web/app/globals.css` defines one plum brand accent for all screens, with light and dark tones. Users can choose light, dark, or system appearance. The API and backups retain the historical `accentColor` setting for compatibility, but the browser no longer offers accent customization or uses that value for styling.

`apps/api/cmd/api/main.go` loads configuration, opens a pgx pool, creates the account service and product store, then serves HTTP. `apps/api/internal/httpapi/` owns product routes and API response handling; `apps/api/internal/postgres/` owns tenant-scoped storage using queries in `apps/api/db/queries/` and generated code in `internal/postgres/gen/`. The Go API checks every private request against an internal numeric user ID attached by `apps/api/internal/auth/`. The old Node server and vanilla browser have been removed. SQLite is not part of the running app.

## Accounts and security

Account data lives in PostgreSQL `users`, `sessions`, and `account_tokens` tables. Migration `000006_create_local_accounts` extends the historical users table and adds these tables. The old nullable `clerk_user_id` column remains only so prior migration artifacts remain readable; runtime accounts use email, display name, Argon2id password hash, and email verification state. Fresh local accounts do not attach data from prior Clerk users. Registration also creates an `app_settings` row.

Public account endpoints are `POST /api/auth/register`, `/verify`, `/resend-verification`, `/sign-in`, `/forgot-password`, and `/reset-password`. `POST /api/auth/sign-out` and `GET /api/auth/me` require a session. Authenticated account endpoints are `GET /api/account`, `PUT /api/account/name`, `/password`, `/email`, and `DELETE /api/account`.

Passwords must be at least 12 characters and at most 1024 UTF-8 bytes and are hashed with Argon2id (64 MiB, three iterations, one lane, random salt). Sessions use 32 random bytes in an HttpOnly, SameSite=Lax cookie named `daybook_session`; only SHA-256 token digests are stored in PostgreSQL. Cookies are Secure for HTTPS origins. Sessions expire after 30 days. API mutations require the configured exact `Origin`, including registration and account operations. Account attempts have a process-local 10 requests per 15 minutes limit. Password changes and resets revoke all sessions. Email changes require the current password, send a confirmation to the new address, and revoke sessions when confirmed. Account deletion requires the current password and cascades to content.

Verification and email-change links expire after 24 hours; reset links after one hour. Tokens are random, single use, stored only as hashes, and placed in URL fragments so the browser sends them by POST. `apps/api/internal/auth/mail.go` sends through Mailpit by default. External SMTP uses STARTTLS and optional username/password; implicit TLS on port 465 is not supported. Mailpit is a local capture inbox; no real mail is delivered with defaults. To deliver real email during local development, fill the five `SMTP_*` values in ignored `deploy/.env`, restart Daybook, and resend verification from sign-in for an existing unverified account. Resend returns the same accepted response even on mail failure and logs that failure in the API. Links retain `DAYBOOK_ORIGIN`; the default localhost origin works only on the host computer.

## Product API and storage

`GET /api/health` is public. The private API includes settings, dated journal entries and month/status/streak views, thoughts and thought types, wishlist, dashboard, global search, memories, backup export, and restore. All product endpoints run behind `auth.Service.Middleware` and use the session's internal user ID. `apps/api/internal/httpapi/handler.go` registers account routes before the private catch-all route. Request and response shapes are defined by route handlers and web types; keep them synchronized.

Migrations in `apps/api/db/migrations/` are applied in order by Compose before the API starts. `apps/api/internal/migration/` and `scripts/export-sqlite-migration.mjs` retain historical SQLite export/import tooling for archived data. They are not part of normal startup or local account creation. Old data remains under ignored `data/` and the separate `daybook-local` volume.

Settings exports and restores are scoped to one account and exclude account records. Full database backups use custom-format `pg_dump` from `daybook-self-db-1` into ignored `data/backups/`. `scripts/backup-postgres.ps1` starts the database if needed, copies each new dump to an existing operator-specified folder, verifies the copy's SHA-256 hash, logs the result, and returns the database to its previous running state. The README records manual backup commands, a daily Windows Task Scheduler setup, and an isolated restore check using an ephemeral, network-isolated PostgreSQL 18 container. Backups have no automatic retention; the second folder must be on another drive or sync off the computer for drive-loss protection.

## Verification

Run `npm install`, `npm --prefix apps/web install`, then `npm test` from the repository root. Root tests cover the retained SQLite exporter and web unit tests. Run `npm --prefix apps/web run build` for the production frontend. From `apps/api`, run `go test ./...` and `go build ./cmd/api` with Go 1.27.1. `DAYBOOK_TEST_DATABASE_URL` enables the local account integration test against a disposable PostgreSQL database with all six migrations applied; without it, that test skips. `apps/web` Playwright tests require a running local app, a signed-in storage state in an ignored file, and explicit restore opt-in; see its Playwright config.

Before finishing any code or configuration change, compare its diff with this document and update changed facts. `npm test` must pass.
