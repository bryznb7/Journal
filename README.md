# Daybook

Daybook is a local journal app. The browser uses Next.js, the API uses Go, and PostgreSQL stores journal and account data. Docker Compose runs these together with Caddy and a local email inbox called Mailpit. Clerk is no longer needed.

## Start on Windows

1. Install and start Docker Desktop.
2. Double-click `start.cmd` in this folder, or run `npm start` here.
3. Open <http://127.0.0.1:4318/>. The script opens this address automatically.
4. Choose **Create account**, enter a name, email address, and a password of at least 12 characters.
5. Open the local inbox at <http://127.0.0.1:8025/>, open the Daybook verification message, and follow its link.
6. Sign in at <http://127.0.0.1:4318/sign-in>.

The same inbox receives password reset and email change links. Mailpit captures messages locally; they are not delivered to your real email address. You may use any valid email address for local testing.

### Send real verification email during local development

1. Open the ignored `deploy/.env` file. Replace its five `SMTP_*` values with your email provider's SMTP hostname, STARTTLS port, authorized sender address, username, and password or API key. Use the provider's STARTTLS settings; implicit TLS on port 465 is not supported. Keep the credential in `deploy/.env`, never in `deploy/.env.example` or Git.
2. Keep `DAYBOOK_ORIGIN=http://127.0.0.1:4318` for now, then restart Daybook with `start.cmd` (or `npm start` if npm is installed) so the API receives the new settings. Docker Desktop must be running.
3. For an account already created, try signing in with its email and password, then select **Resend verification email** when the unverified message appears. Check the real inbox and spam folder. The resend endpoint gives the same success response even if delivery fails; if nothing arrives, check the API logs with `docker compose -p daybook-self -f deploy/compose.yaml logs api --tail 100` and the provider's delivery logs.

The verification link still opens the local app. `127.0.0.1` refers to the device that opens the link, so open it on the computer running Daybook. Access from other devices later requires a reachable HTTPS origin and deployment configuration; changing SMTP alone does not expose the app.

`start.cmd` stops the previous `daybook-local` containers if present and starts the fresh `daybook-self` Compose project. It does not delete the previous project's PostgreSQL volume or the ignored `data/` backups. Existing Clerk accounts and imported journal data are not linked to new accounts, as requested. New accounts begin with an empty journal.

To stop the new app without deleting data:

```powershell
& "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" compose -p daybook-self -f deploy/compose.yaml stop
```

The app normally needs no manual setup beyond Docker Desktop. If you need to change the local port or database password, copy `deploy/.env.example` to `deploy/.env` and edit it. `DAYBOOK_ORIGIN` must match the browser origin, including the port. `start.cmd` opens the default port 4318; navigate to your chosen port manually if you change it.

## Accounts and data

Use **Account** from the profile menu to change your name, email address, or password, or delete your account. Changing an email address requires a verification link at the new address. Changing or resetting a password signs out existing sessions. Deleting an account also deletes its journal data. Use **Export backup** from Settings first if you want a copy.

The active database lives in Docker's `daybook-self_daybook-postgres` volume. The separate `daybook-local` volume and ignored `data/` files are retained for rollback and do not appear in the new account.

## Full database backup

**Export backup** in Settings saves one account's content. To preserve accounts and everyone's data, make a PostgreSQL dump from this folder while `daybook-self-db-1` is running. If the app is stopped, use `& $docker start daybook-self-db-1` after setting `$docker` below, then stop it afterward with `& $docker stop daybook-self-db-1`.

```powershell
$docker = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"
New-Item -ItemType Directory -Force data/backups | Out-Null
$backup = Join-Path (Get-Location) "data/backups/daybook-$(Get-Date -Format 'yyyyMMdd-HHmmss').dump"
if (Test-Path -LiteralPath $backup) { throw 'Backup file already exists' }
& $docker exec daybook-self-db-1 sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /tmp/daybook.dump'
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }
& $docker cp daybook-self-db-1:/tmp/daybook.dump $backup
if ($LASTEXITCODE -ne 0) { throw 'docker cp failed' }
& $docker exec daybook-self-db-1 rm /tmp/daybook.dump
Get-FileHash -Algorithm SHA256 $backup
& $docker exec daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM daily_entries)"'
```

Keep a copy of the dump outside this computer; `data/backups/` is ignored by Git but is on the same drive as the app. To check a dump without touching the live volume, use a disposable PostgreSQL container. In a new PowerShell session, set `$docker` and `$backup` to the paths above first.

```powershell
& $docker run --rm -d --name daybook-recovery-check --network none -e POSTGRES_PASSWORD=temporary-recovery-check -e POSTGRES_USER=daybook -e POSTGRES_DB=daybook postgres:18.6-alpine3.24
if ($LASTEXITCODE -ne 0) { throw 'Disposable database failed to start' }
try {
  $ready = $false
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    & $docker exec daybook-recovery-check pg_isready -U daybook -d daybook *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'Disposable database did not become ready' }
  & $docker cp $backup daybook-recovery-check:/tmp/daybook.dump
  if ($LASTEXITCODE -ne 0) { throw 'docker cp failed' }
  & $docker exec daybook-recovery-check pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl /tmp/daybook.dump
  if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed' }
  & $docker exec daybook-recovery-check psql -U daybook -d daybook -At -c 'SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM daily_entries)'
  if ($LASTEXITCODE -ne 0) { throw 'Restore verification failed' }
} finally {
  & $docker stop daybook-recovery-check | Out-Null
}
```

The account and entry counts should match the source database. The disposable container has no network connection or persistent volume and is removed when stopped.

## Daily backups

`scripts/backup-postgres.ps1` makes a timestamped full database dump in ignored `data/backups/`, copies it to an existing second location, and compares SHA-256 hashes. It starts only the database container if needed and returns it to its previous state. Set the destination to a folder on an external drive or in a synced cloud folder; the script fails if that folder is unavailable. Confirm that a cloud copy has finished syncing.

Run one backup manually before scheduling it:

```powershell
$destination = 'E:\DaybookBackups' # Replace with your existing backup folder.
& .\scripts\backup-postgres.ps1 -Destination $destination
```

Schedule it for 8:00 p.m. local time while signed in to Windows and Docker Desktop is available:

```powershell
$script = (Resolve-Path .\scripts\backup-postgres.ps1).Path
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Destination `"$destination`""
$trigger = New-ScheduledTaskTrigger -Daily -At 20:00
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Daybook Daily Backup' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
```

Each run records its result in `data/backups/backup.log`. To verify a copy, set `$backup` in the restore-check commands above to the file in the second location. Copies are not deleted automatically.

## Development checks

```powershell
npm install
npm --prefix apps/web install
npm test
npm --prefix apps/web run build
```

The Go API uses Go 1.27.1. Run `go test ./...` from `apps/api`. Account integration tests also run when `DAYBOOK_TEST_DATABASE_URL` points to a disposable PostgreSQL database with all migrations applied. `npm test` runs the retained SQLite export checks and the Next.js unit tests. Compose builds the API and web app from their Dockerfiles and applies migrations on startup.

The historical SQLite export tool is `scripts/export-sqlite-migration.mjs`. It remains only for reading an old SQLite backup; the local app does not use SQLite. Historical migration plans under `docs/superpowers/` and `docs/SAAS_MIGRATION_PLAN.md` describe the earlier transition and are not startup instructions.
