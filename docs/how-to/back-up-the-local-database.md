# Back up the local database

Use this page to back up every account on the Nowment stack that runs on your own Windows PC.

## Make a full database backup

**Export backup** in Settings saves one account's content.
To preserve accounts and everyone's data, make a PostgreSQL dump from this folder while `daybook-self-db-1` is running.
If the app is stopped, use `& $docker start daybook-self-db-1` after setting `$docker` below, then stop it afterward with `& $docker stop daybook-self-db-1`.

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

Keep a copy of the dump outside this computer; `data/backups/` is ignored by Git but is on the same drive as the app.
To check a dump without touching the live volume, use a disposable PostgreSQL container.
In a new PowerShell session, set `$docker` and `$backup` to the paths above first.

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

The account and entry counts should match the source database.
The disposable container has no network connection or persistent volume and is removed when stopped.

## Schedule daily backups

`scripts/backup-postgres.ps1` makes a timestamped full database dump in ignored `data/backups/`, copies it to an existing second location, and compares SHA-256 hashes.
It starts only the database container if needed and returns it to its previous state.
Set the destination to a folder on an external drive or in a synced cloud folder; the script fails if that folder is unavailable.
Confirm that a cloud copy has finished syncing.

Run one backup manually before scheduling it:

```powershell
$destination = 'E:\DaybookBackups' # Replace with your existing backup folder.
& .\scripts\backup-postgres.ps1 -Destination $destination
```

Schedule it for 8:00 PM local time while signed in to Windows and Docker Desktop is available:

```powershell
$script = (Resolve-Path .\scripts\backup-postgres.ps1).Path
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Destination `"$destination`""
$trigger = New-ScheduledTaskTrigger -Daily -At 20:00
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Daybook Daily Backup' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
```

Each run records its result in `data/backups/backup.log`.
To verify a copy, set `$backup` in the restore-check commands above to the file in the second location.
Copies are not deleted automatically.
On a Linux server, use `scripts/backup-postgres.sh` and the [production server pages](../../README.md#production-server) instead.
