# Back up the local database

Use this page to back up every account on the Nowment stack that runs on your own Windows PC, with its photos and recordings, and to restore it.
[Backups](../reference/backups.md#the-windows-run) lists what a run does, what it keeps and for how long.
Run the commands in PowerShell, from this folder.
If Windows says that running scripts is disabled, run `Set-ExecutionPolicy -Scope Process Bypass` first; it lasts until you close the window.

## Set up once

1. Install restic, which encrypts the copy outside this folder:

   ```powershell
   winget install --id restic.restic --exact --version 0.20.0
   ```

2. Choose an existing folder on an external drive or in a synced cloud folder, and create the encrypted store in it:

   ```powershell
   $destination = 'E:\NowmentBackups' # Replace with your existing backup folder.
   & .\scripts\backup-postgres.ps1 -Destination $destination -Setup
   ```

3. Open `%USERPROFILE%\.nowment\restic-password` in Notepad and save the password in your password manager.
   Without the password nobody can open the backups, and this file is lost with the PC.
4. Save a copy of `deploy/.env` in your password manager too, if you have one: the backup does not hold it.
5. In a OneDrive folder, right-click the new `restic` folder and choose **Always keep on this device**, so each run can read it back.
6. Optional: to hear about a failed or missed backup, create a check on [Healthchecks.io](https://healthchecks.io/) that expects one ping a day, and save its ping URL:

   ```powershell
   Set-Content "$HOME\.nowment\ping-url" (Read-Host 'Ping URL')
   ```

## Make a backup now

```powershell
& .\scripts\backup-postgres.ps1 -Destination $destination
```

The last line of `data/backups/backup.log` says `OK`, or `FAILED` with the reason.
A `FAILED` line that names fewer photo and audio files than the database lists means that photos are missing from the running stack: no older copy is deleted while that lasts, so [restore](#restore-onto-an-empty-stack) a copy from before the loss.
In a synced folder, check that the cloud copy has finished syncing.

## Schedule daily backups

This runs a backup at 8:00 PM local time while you are signed in to Windows and Docker Desktop is available.
Set `$destination` as above first.

```powershell
$script = (Resolve-Path .\scripts\backup-postgres.ps1).Path
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Destination `"$destination`""
$trigger = New-ScheduledTaskTrigger -Daily -At 20:00
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) -ExecutionTimeLimit (New-TimeSpan -Hours 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Nowment Daily Backup' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
```

If an older task named `Daybook Daily Backup` exists, remove it, so two tasks do not run at once:

```powershell
Unregister-ScheduledTask -TaskName 'Daybook Daily Backup'
```

## Check that a backup restores

Do this after the first backup, and then once a month.
It restores into a disposable database and never touches your journal.

1. Restore the newest copy into a new folder.
   To prove that your password manager is enough, leave out `--password-file` and its value, and paste the password when restic asks.

   ```powershell
   $docker = (Get-Command docker -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
   if (-not $docker) { $docker = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe" }
   $snapshot = 'latest'
   $restic = (Get-Item "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\restic.restic_*\restic*.exe" | Select-Object -First 1).FullName
   $restored = Join-Path $env:TEMP "nowment-restore-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
   & $restic restore $snapshot -r "$destination\restic" --password-file "$HOME\.nowment\restic-password" --host nowment --target $restored
   if ($LASTEXITCODE -ne 0) { throw 'restic restore failed' }
   $dump = (Get-ChildItem $restored -Filter 'nowment-*.dump').FullName
   ```

2. Load the dump into a disposable database and count the photo and audio files:

   ```powershell
   & $docker run --rm -d --name nowment-recovery-check --network none -e POSTGRES_PASSWORD=temporary-recovery-check -e POSTGRES_USER=nowment -e POSTGRES_DB=nowment postgres:18.6-alpine3.24
   if ($LASTEXITCODE -ne 0) { throw 'Disposable database failed to start' }
   try {
     $ready = $false
     for ($attempt = 0; $attempt -lt 30; $attempt++) {
       & $docker exec nowment-recovery-check pg_isready -h 127.0.0.1 -U nowment -d nowment | Out-Null
       if ($LASTEXITCODE -eq 0) { $ready = $true; break }
       Start-Sleep -Seconds 1
     }
     if (-not $ready) { throw 'Disposable database did not become ready' }
     & $docker cp $dump nowment-recovery-check:/tmp/nowment.dump
     if ($LASTEXITCODE -ne 0) { throw 'docker cp failed' }
     & $docker exec nowment-recovery-check pg_restore -U nowment -d nowment --exit-on-error --no-owner --no-acl /tmp/nowment.dump
     if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed' }
     & $docker exec nowment-recovery-check psql -U nowment -d nowment -At -c 'SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM daily_entries), (SELECT count(*) FROM media)'
     if ($LASTEXITCODE -ne 0) { throw 'Restore verification failed' }
     "Photo and audio files, thumbnails included: $(@(Get-ChildItem "$restored\media" -Recurse -File).Count)"
   } finally {
     & $docker stop nowment-recovery-check | Out-Null
   }
   ```

   The first line gives the accounts, journal days, and photos and recordings.
   They match the running stack at the time of the backup, and there are at least as many files as photos and recordings.
3. Delete the restored folder, because its dump is not encrypted: `Remove-Item -Recurse $restored`.

## Restore onto an empty stack

Use this after losing the PC, or when the database is damaged beyond repair.
On the PC that still has the damaged stack, first run `Disable-ScheduledTask -TaskName 'Nowment Daily Backup'`, so no new copy is made while you work.

1. On a new PC, install Docker Desktop, Git and restic, clone this repository, and put your copy of `deploy/.env` back.
   Wait until the synced folder has downloaded its `restic` folder.
2. On a new PC, save the password from your password manager:

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\.nowment" | Out-Null
   Set-Content "$HOME\.nowment\restic-password" (Read-Host 'Backup password')
   ```

3. Set `$destination` to the folder that holds `restic`, then run steps 1 and 2 of [Check that a backup restores](#check-that-a-backup-restores), and keep the restored folder.
   When the damage is older than the newest copy, choose an earlier one: `& $restic snapshots -r "$destination\restic" --password-file "$HOME\.nowment\restic-password"` lists the copies with their dates, and `$snapshot` takes the ID of one in place of `latest`.
4. The database must be empty.
   On a PC that still has a damaged stack, first run `& $docker compose -p nowment-self -f deploy/compose.yaml -f deploy/compose.self.yaml down`, then `& $docker volume rm nowment-self_nowment-postgres`.
   **The second command deletes the current database for good**, so run it only when step 3 loaded the dump and its counts look right.
5. Load the database, then the photos and recordings:

   ```powershell
   & $docker compose -p nowment-self -f deploy/compose.yaml -f deploy/compose.self.yaml up -d --wait db
   & $docker cp $dump nowment-self-db-1:/tmp/nowment.dump
   & $docker exec nowment-self-db-1 sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error --no-owner --no-acl /tmp/nowment.dump && rm /tmp/nowment.dump'
   if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed' }
   & $docker compose -p nowment-self -f deploy/compose.yaml -f deploy/compose.self.yaml up -d --build --wait api
   if ($LASTEXITCODE -ne 0) { throw 'The app did not start' }
   & $docker cp "$restored\media\." nowment-self-api-1:/data/media
   if ($LASTEXITCODE -ne 0) { throw 'Copying the photo and audio files failed' }
   & $docker exec -u root nowment-self-api-1 sh -c 'chown -R nowment:nowment /data/media && chmod -R u=rwX,go= /data/media'
   if ($LASTEXITCODE -ne 0) { throw 'Setting the owner of the photo and audio files failed' }
   ```

6. Start Nowment with `start.cmd`, sign in, and open a day with a photo.
7. Only when the photo opens, delete the restored folder: `Remove-Item -Recurse $restored`.
8. On a new PC, [schedule daily backups](#schedule-daily-backups) again; on the same PC, run `Enable-ScheduledTask -TaskName 'Nowment Daily Backup'`.

## Remove the older unencrypted copies

Until December 2026 the script left unencrypted `daybook-*.dump` files in `data/backups/` and in the second folder, and the new one never deletes them.
Until an encrypted copy exists, they are your only backup, so work in this order:

1. [Make a backup](#make-a-backup-now) and wait until its `restic` folder has finished syncing.
2. [Check that it restores](#check-that-a-backup-restores), with the password from your password manager.
3. Delete the `daybook-*.dump` files in both folders by hand.
4. Empty the recycle bin of the cloud service and of Windows.

On a Linux server, use `scripts/backup-postgres.sh` and the [production server pages](../../README.md#production-server) instead.
