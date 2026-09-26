# Daybook

Daybook is a local journal app. The browser uses Next.js, the API uses Go, and PostgreSQL stores journal and account data. Docker Compose runs these together with Caddy and a local email inbox called Mailpit. Clerk is no longer needed.

## Start on Windows

1. Install and start Docker Desktop.
2. Double-click `start.cmd` in this folder, or run `npm start` here.
3. Open <http://127.0.0.1:4318/>. The script opens this address automatically.
4. Choose **Create account**, enter a name, email address, and a password of at least 12 characters.
5. Open the local inbox at <http://127.0.0.1:8025/>, open the Daybook verification message, and follow its link.
6. Sign in at <http://127.0.0.1:4318/sign-in>.

The same inbox receives password reset and email change links. Mailpit captures messages locally; they are not delivered to your real email address. You may use any valid email address for local testing. To send real email instead, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USERNAME`, and `SMTP_PASSWORD` in the ignored `deploy/.env` file. The external server must support STARTTLS. Never commit that file.

`start.cmd` stops the previous `daybook-local` containers if present and starts the fresh `daybook-self` Compose project. It does not delete the previous project's PostgreSQL volume or the ignored `data/` backups. Existing Clerk accounts and imported journal data are not linked to new accounts, as requested. New accounts begin with an empty journal.

To stop the new app without deleting data:

```powershell
& "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p daybook-self -f deploy/compose.yaml stop
```

The app normally needs no manual setup beyond Docker Desktop. If you need to change the local port or database password, copy `deploy/.env.example` to `deploy/.env` and edit it. `DAYBOOK_ORIGIN` must match the browser origin, including the port. `start.cmd` opens the default port 4318; navigate to your chosen port manually if you change it.

## Accounts and data

Use **Account** from the profile menu to change your name, email address, or password, or delete your account. Changing an email address requires a verification link at the new address. Changing or resetting a password signs out existing sessions. Deleting an account also deletes its journal data. Use **Export backup** from Settings first if you want a copy.

The active database lives in Docker's `daybook-self_daybook-postgres` volume. The separate `daybook-local` volume and ignored `data/` files are retained for rollback and do not appear in the new account.

## Development checks

```powershell
npm install
npm --prefix apps/web install
npm test
npm --prefix apps/web run build
```

The Go API uses Go 1.27.1. Run `go test ./...` from `apps/api`. Account integration tests also run when `DAYBOOK_TEST_DATABASE_URL` points to a disposable PostgreSQL database with all migrations applied. `npm test` runs the retained SQLite export checks and the Next.js unit tests. Compose builds the API and web app from their Dockerfiles and applies migrations on startup.

The historical SQLite export tool is `scripts/export-sqlite-migration.mjs`. It remains only for reading an old SQLite backup; the local app does not use SQLite. Historical migration plans under `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md` describe the earlier transition and are not startup instructions.