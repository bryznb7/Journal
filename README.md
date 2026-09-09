# Daybook

Daybook is a small journal app with Clerk authentication and per-user data isolation.
The first SaaS milestone supports Google OAuth and email verification codes through Clerk's hosted Account Portal.

## Local setup

1. Create a Clerk development application.
2. In Clerk, enable Google and email verification code sign-in. Disable passwords, SMS, and Organizations.
3. Enable Account Portal. Copy its sign-in URL and user-profile URL.
4. Copy `.env.example` to `.env`, then replace every example value with the matching Clerk API Keys and Account Portal values. Keep `DAYBOOK_ORIGIN` set to the exact local URL, including `127.0.0.1` and port.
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

Use a separate Clerk production instance before exposing Daybook to customers. Repeat the same provider choices (Google and email verification code; no passwords, SMS, or Organizations), configure the production Account Portal URLs, and set `DAYBOOK_ORIGIN` to the final HTTPS origin. Add that origin to Clerk's trusted origins/redirect configuration as required by the Account Portal. Keep the publishable key in browser configuration only; keep the secret key server-side.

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
