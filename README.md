# Nowment

Nowment is a local journal app. The browser uses Next.js, the API uses Go, and PostgreSQL stores journal and account data. Docker Compose runs these together with Caddy and a local email inbox called Mailpit.

## Start on Windows

1. Install and start Docker Desktop.
2. Double-click `start.cmd` in this folder, or run `npm start` here.
3. Open <http://127.0.0.1:4318/>. The script opens this address automatically.
4. Choose **Create account**, enter a name, email address, and a password of at least 12 characters.
5. Open the local inbox at <http://127.0.0.1:8025/>, open the Nowment verification message, and follow its link.
6. Sign in at <http://127.0.0.1:4318/sign-in>.

The same inbox receives password reset and email change links. Mailpit captures messages locally; they are not delivered to your real email address. You may use any valid email address for local testing.

### Send real verification email during local development

1. Open the ignored `deploy/.env` file. Replace its five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`, the sender name inboxes show, at most 64 characters) with your email provider's SMTP hostname (`SMTP_HOST`), STARTTLS port (`SMTP_PORT`), a sender address the provider has authorized on its verified domain (`SMTP_FROM`), username (`SMTP_USERNAME`), and password or API key (`SMTP_PASSWORD`). For Resend: `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=587`, `SMTP_USERNAME=resend` and `SMTP_PASSWORD=<API key>`. For Postmark: `SMTP_HOST=smtp.postmarkapp.com`, `SMTP_PORT=587`, and the Server API token as both `SMTP_USERNAME` and `SMTP_PASSWORD`. Use the provider's STARTTLS settings; implicit TLS on port 465 is not supported. Keep the credential in `deploy/.env`, never in `deploy/.env.example` or Git.
2. Keep `DAYBOOK_ORIGIN=http://127.0.0.1:4318` for now, then restart Nowment with `start.cmd` (or `npm start` if npm is installed) so the API receives the new settings. Docker Desktop must be running.
3. For an account already created, try signing in with its email and password, then select **Resend verification email** when the unverified message appears. Check the real inbox and spam folder. The resend endpoint gives the same success response even if delivery fails; if nothing arrives, check the API logs with `docker compose -p daybook-self -f deploy/compose.yaml logs api --tail 100` and the provider's delivery logs.

The verification link still opens the local app. `127.0.0.1` refers to the device that opens the link, so open it on the computer running Nowment. Access from other devices later requires a reachable HTTPS origin and deployment configuration; changing SMTP alone does not expose the app.

`start.cmd` stops the previous `daybook-local` containers if present and starts the fresh `daybook-self` Compose project. It does not delete the previous project's PostgreSQL volume or the ignored `data/` backups. New accounts begin with an empty journal.

To stop the new app without deleting data:

```powershell
& "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p daybook-self -f deploy/compose.yaml stop
```

The app normally needs no manual setup beyond Docker Desktop. If you need to change the local port or database password, copy `deploy/.env.example` to `deploy/.env` and edit it. `DAYBOOK_ORIGIN` must match the browser origin, including the port. `start.cmd` opens the default port 4318; navigate to your chosen port manually if you change it.

## Accounts and data

Use **Account** from the profile menu to change your name, email address, or password, or delete your account. Changing an email address requires a verification link at the new address. Changing or resetting a password signs out existing sessions. Deleting an account also deletes its journal data. Use **Export backup** from Settings first if you want a copy.

The active database lives in Docker's `daybook-self_daybook-postgres` volume. The ignored `data/` files (and a separate `daybook-local` volume, where one still exists) are kept as read-only archives; the app does not use them.

## Production server

The production runbook is a set of how-to pages under `docs/how-to/`, with reference pages under `docs/reference/` for the details.

- [Back up the local database](docs/how-to/back-up-the-local-database.md): back up every account on the stack on your own Windows PC, once or every day.
- [Launch the production server](docs/how-to/launch-the-production-server.md): set up a new production server and pass the go/no-go gates.
- [Migrate the PC data to the server](docs/how-to/migrate-the-pc-data-to-the-server.md): move the journal data from your PC to the production server, once, at launch.
- [Deploy a release](docs/how-to/deploy-a-release.md): put a new release on the production server.
- [Roll back a release](docs/how-to/roll-back-a-release.md): return to the previous release when a deploy goes wrong.
- [Restore production](docs/how-to/restore-production.md): rebuild the database from a backup after an unsafe rollback, a damaged database or a lost VPS.
- [Run the restore drill](docs/how-to/run-the-restore-drill.md): prove each month that the off-server backup restores.
- [Operate the server](docs/how-to/operate-the-server.md): read logs, answer alerts, post a site notice, and do the weekly and monthly checks.
- [Respond to a breach](docs/how-to/respond-to-a-breach.md): contain, assess and report a suspected leak of personal data.
- [Rotate secrets](docs/how-to/rotate-secrets.md): replace a production secret or end every session.
- [Invite someone](docs/how-to/invite-someone.md): let one more person sign up while sign-up is invite-only.
- [Publish on Google Play](docs/how-to/publish-on-google-play.md): ship the Android app and fill in its store forms.
- [Backups](docs/reference/backups.md): look up what the nightly backup script and its `--check` run do.
- [Production settings edge cases](docs/reference/production-settings-edge-cases.md): look up how the invite list, backups and time zones behave at their edges.
- [Personal data register](docs/reference/personal-data.md): look up what personal data Nowment keeps, where, and for how long.

## Development checks

```powershell
npm --prefix apps/web install
npm test
npm --prefix apps/web run build
```

The Go API uses Go 1.27.5. Run `go test ./...` from `apps/api`. Account integration tests also run when `DAYBOOK_TEST_DATABASE_URL` points to a disposable PostgreSQL database with all migrations applied. `npm test` runs the root script tests and the Next.js unit tests. Compose builds the API and web app from their Dockerfiles and applies migrations on startup.

Historical migration plans under `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md` describe the earlier transition and are not startup instructions.
