# Move the PC to the Nowment names

Use this page once, when you deploy version 1.1.0 on the Windows PC that holds your journal.
It moves your data from the `daybook-self` stack to the `nowment-self` stack, and says how to go back, how to check the first backup and when to delete the old copy.
[ADR 0099](../adr/0099-the-pc-stack-moves-by-restoring-its-own-backup.md) gives the reasons, and [Backups](../reference/backups.md#the-data-move) lists what each step of the script does.
Run the commands in PowerShell, from the folder of the main checkout.
If Windows says that running scripts is disabled, run `Set-ExecutionPolicy -Scope Process Bypass` first; it lasts until you close the window.
If PowerShell does not find `docker`, run `Set-Alias docker "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"` in the same window.

## Before you start

- Docker Desktop runs, and Nowment opens at <http://127.0.0.1:4318/>.
- [Backups are set up](back-up-the-local-database.md#set-up-once), and it is not close to 8:00 PM, when the daily backup runs.
- On every device, open the days and thoughts you wrote last.
  None may show "Kept on this device" or "Not saved" with "Retry save".
- The PC has free space for a second copy of the database, photos and recordings.
  The script measures this, and stops before it changes anything when there is too little.

## Move the data

Nowment is down from step 3 of the script until you run `start.cmd`.

1. Update the main checkout to the release:

   ```powershell
   git fetch --tags
   git checkout v1.1.0
   ```

   `start.cmd` refuses to start from now on, until the data has moved.
2. Run the script with your usual backup folder:

   ```powershell
   $destination = 'E:\NowmentBackups' # Replace with your existing backup folder.
   & .\scripts\move-to-nowment.ps1 -Destination $destination
   ```

   It names each of its nine steps, and ends with "The data move is done".
   When a step fails, it names that step and starts the old stack again; solve the problem it names, then run it again.
   When only step 9 fails, your journal has moved: run the command it prints, and go on.
   When the PC restarts or the window closes during the move, run the script with `-Rollback` in place of `-Destination $destination`, then run it again as above.
   When it says that `daybook-self` is not running, run the `docker start` command it prints.
   Do not start the whole old stack in Docker Desktop instead: that also runs its `migrate` container, which applies the new release's migrations to the old database and ends the way back.
3. Run `start.cmd`.
   It applies the new migrations.
4. Check these before anyone writes anything, because writing ends the way back:
   - You are still signed in, and your journal is still unlocked.
   - A recent day opens, and so does a day with a photo.
   - The numbers on the home page look right.
5. Save a copy of the new `deploy/.env` in your password manager, if you have that file.

## Go back to version 1.0.3

Do this only while you check the new stack, before anyone writes in it: going back loses everything written or saved after the move.
Everyone is signed out and unlocks their journal again, and Nowment no longer starts again by itself after a restart of the PC.
Version 1.0.3 also hides unsent drafts that the new version has already moved to its own names in the browser ([ADR 0098](../adr/0098-internal-names-are-nowment.md)).

1. On every device that shows an unsent draft, copy its text into a file outside Nowment.
   Saving it in Nowment is not enough, because the new stack's database stays behind.
2. Take the new stack down and put the old settings back:

   ```powershell
   & .\scripts\move-to-nowment.ps1 -Rollback
   ```

3. Run `git checkout v1.0.3`, then `start.cmd`.
4. Open Nowment, sign in, open a recent day, and paste the copied drafts back.

To try the move again later, delete the new volumes first, then start again from [Move the data](#move-the-data):

```powershell
docker volume rm nowment-self_nowment-postgres nowment-self_nowment-media nowment-self_nowment-mail
```

## Test the first backup

Do this the next day.

1. Run `Get-Content data\backups\backup.log -Tail 1`.
   The line must say `OK` and carry the time of last night's run.
2. Follow [Check that a backup restores](back-up-the-local-database.md#check-that-a-backup-restores), which loads that backup into a disposable database.

When either one fails, solve it, [make a backup](back-up-the-local-database.md#make-a-backup-now) and test that one, before the 8 days below are over.

## Delete the old volumes and the saved settings

Do this once the test restore has passed, and at most 8 days after the move.
`/privacy` says that local copies stay for about 8 days, and the old volumes still hold accounts that were deleted after the move.
Afterward there is no way back to version 1.0.3; a later problem is solved with a new release or a backup.

1. Check that Nowment runs as `nowment-self`: `docker ps --filter label=com.docker.compose.project=nowment-self` lists its containers.
2. **This deletes the old copy for good.**

   ```powershell
   docker volume rm daybook-self_daybook-postgres daybook-self_daybook-media daybook-self_daybook-mail
   ```

3. When the move saved your old settings, delete that copy, because it holds passwords: `Remove-Item data\daybook-self.env`.
4. Run `docker volume ls --filter name=daybook-self_`; it must list nothing.
