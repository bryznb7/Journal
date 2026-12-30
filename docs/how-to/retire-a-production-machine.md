# Retire a production machine

Use this page when a machine stops being production: the PC after the [move to the server](migrate-the-pc-data-to-the-server.md), or a server after [Restore production](restore-production.md) rebuilt it on a new one.
`/privacy` says deleted data can stay in backups for about 8 weeks, but the backup jobs never expire the last copies of a machine that stops backing up ([Backups](../reference/backups.md) says why).

Start 8 weeks after the old machine's last backup: until then its copies are the rollback copy.

## A server

On the new server, in `~/nowment`:

1. Load the backup settings: `. ~/.nowment-backup.env`.
2. Run `restic snapshots --group-by host` and find the old host: its newest snapshot is from before the move, and the new server's host has the ones since.
   When only one host is listed, both servers share a host name and the nightly job already expires the old copies with the new ones, so go to step 5.
3. Run `restic forget --host <old host> --group-by host --unsafe-allow-remove-all --prune`.
   It needs restic 0.16 or later (`restic version`); an older restic refuses the option and deletes nothing.
4. Run `restic snapshots --host <old host>`; it must list none.
5. Delete the old server and its disks at the provider, if they still exist: its `data/backups/` holds readable dumps.

The pruned copies leave the provider only once the bucket expires the object versions restic deleted, as with the nightly prune (unconfirmed U2 in the [personal data register](../reference/personal-data.md#unconfirmed)).

## The PC

In PowerShell, at the repository root on the PC:

1. Set `$destination` to the `-Destination` folder of the backup script, as in [Back up the local database](back-up-the-local-database.md#set-up-once), and `$docker = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"`.
2. Run `Unregister-ScheduledTask -TaskName 'Nowment Daily Backup'`, so no new copy starts.
   If Task Scheduler still lists an older `Daybook Daily Backup` task, unregister it too.
3. Delete the encrypted copies, which only the PC ever wrote: `Remove-Item -Recurse "$destination\restic"`.
   Then empty the synced service's recycle bin, or wait the 30 days in which it empties itself.
4. Delete the local copies, with any half-written file a stopped run left: `Remove-Item -Recurse data\backups`.
   Delete any `daybook-*.dump` files in `$destination` too ([Remove the older unencrypted copies](back-up-the-local-database.md#remove-the-older-unencrypted-copies)).
5. Delete the cold copy, with its volumes: `& $docker compose -p nowment-self -f deploy\compose.yaml -f deploy\compose.self.yaml down -v`.
6. Empty the Windows recycle bin.
