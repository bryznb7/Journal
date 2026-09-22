# Daybook

Daybook is a small journal app with Clerk authentication and per-user data isolation.
The first SaaS milestone supports Google OAuth and email verification codes through Clerk's hosted Account Portal.

## Local setup

1. Create a Clerk development application.
2. In Clerk, enable Google and email verification code sign-in. Disable passwords, SMS, and Organizations.
3. Enable Account Portal. In Clerk Dashboard → Account Portal → Redirects, set the local fallback redirect to `http://127.0.0.1:4317`. Copy the Account Portal `/sign-in` URL into `CLERK_SIGN_IN_URL` and its `/user` URL into `CLERK_USER_PROFILE_URL`.
4. In Clerk Dashboard → API keys → Allowed origins (the trusted-origin setting), add exactly `http://127.0.0.1:4317`. Copy `.env.example` to `.env`, then replace every example value with the matching Clerk API Keys and Account Portal values. Keep `DAYBOOK_ORIGIN=http://127.0.0.1:4317`.
5. If `data/journal.db` already contains data, create the corresponding owner in Clerk, copy its `user_...` ID, and set `DAYBOOK_LEGACY_CLERK_USER_ID` before the first version-4 startup. Omit that variable only for a new or genuinely empty database.
6. Install, test, and start:

   ```powershell
   npm install
   npm test
   npm start
   ```

Open <http://127.0.0.1:4317> after the server starts.

Never deploy a Clerk development instance or commit `.env`. The `.env` file is ignored by Git; `.env.example` is intentionally tracked.

## Clerk production setup

Use a separate Clerk production instance before exposing Daybook to customers. Repeat the same provider choices (Google and email verification code; no passwords, SMS, or Organizations). In Clerk Dashboard → API keys → Allowed origins, replace the local entry with the exact HTTPS `DAYBOOK_ORIGIN` (scheme, host, and any port; no path). In Clerk Dashboard → Account Portal → Redirects, set the production fallback redirect URLs to that same exact origin. Set `CLERK_SIGN_IN_URL` to the production Account Portal `/sign-in` URL and `CLERK_USER_PROFILE_URL` to its `/user` URL. Keep the publishable key in browser configuration only; keep the secret key server-side.

Do not copy development credentials into production, commit either `.env`, or deploy without persistent database storage and a tested backup policy. The version-3-to-version-4 migration is one-way: take a database backup, set `DAYBOOK_LEGACY_CLERK_USER_ID` for a populated database, and start once with the matching Clerk user before removing the migration variable.

## Manual Clerk smoke test

The live check requires a Clerk development instance and test credentials; it is pending until those are supplied. When available, verify:

1. Signed-out `http://127.0.0.1:4317` redirects to Account Portal.
2. Email-code sign-in returns to the original Daybook hash route.
3. A saved journal draft survives a refresh while authenticated.
4. Signing out leaves protected APIs returning `401`.
5. Google sign-in with the same verified email links to the same Daybook account.
6. A pending edit survives session expiry, reauthentication, and the save retry.
7. Account opens Clerk's hosted profile page.
8. A second Clerk user sees an empty private account and cannot retrieve guessed thought or wishlist IDs from the first user.

Automated verification remains `npm test` plus `git diff --check`; both must pass before review. External setup and deployment are intentionally outside this milestone.

## Migration Phase 3 development stack

The additive migration stack runs separately from the Node reference app. Its Next.js root is a readiness page, the unchanged browser is served at `/legacy/`, and every existing product API is owned by Go and PostgreSQL.

Prerequisites: Go 1.27.1+ and Docker Desktop with Compose. Copy `deploy/.env.example` to the ignored `deploy/.env`, replace every Clerk placeholder with development credentials, configure Clerk for the exact origin `http://127.0.0.1:4318`, and keep `DAYBOOK_ORIGIN` set to that value. Then start the isolated stack:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml up --build -d
docker compose --env-file deploy/.env -f deploy/compose.yaml ps
```

Open <http://127.0.0.1:4318> for the Next.js readiness page and <http://127.0.0.1:4318/legacy/> for the unchanged browser backed entirely by the Go/PostgreSQL API.

Stop it without removing PostgreSQL data:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml down
```

To deliberately delete only the migration stack's PostgreSQL volume and rebuild from an empty database:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml down -v
```

Regenerate sqlc output after changing migrations or queries:

```powershell
docker compose --env-file deploy/.env.example -f deploy/compose.yaml --profile tools run --rm sqlc
```

Validate the new projects independently:

```powershell
go -C apps/api test ./...
npm --prefix apps/web run build
docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
```

The Node/SQLite app remains available through `npm start` on <http://127.0.0.1:4317> as the rollback/reference runtime. It continues to use `data/journal.db`; the two stacks do not share product data.

### Phase 3 acceptance gate

Before review, use two Clerk development users at <http://127.0.0.1:4318/legacy/> and verify:

1. Sign-in returns to the preserved hash route without a handshake loop.
2. Daily autosave, blank-entry exclusion, month markers, and streak survive reload.
3. Thought types and thoughts can be created, renamed, searched, edited, and deleted.
4. Wishlist create, retick, drop, filters, and delete work.
5. Dashboard, literal global search, and Memories pagination/time-zone dates match the Node reference.
6. Export downloads schema-version-4 JSON; an invalid restore changes nothing; a valid restore replaces only the signed-in user's data.
7. Switching to user 2 reveals no user 1 data, and switching back preserves user 1 data.
8. Signed-out product API requests return `401`.

Inspect any Clerk handshake for loops or dropped cookies/headers. Clerk's Go SDK validates the session token but does not expose the Node adapter's handshake response headers; do not recreate Clerk's private handshake protocol. If the live flow fails, keep production routing on Node and open a focused compatibility follow-up.
