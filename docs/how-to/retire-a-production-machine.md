# Retire a production machine

Use this page when a machine stops being production: the PC after the [move to the server](migrate-the-pc-data-to-the-server.md), or a server after [Restore production](restore-production.md) rebuilt it on a new one.
`/privacy` says deleted data can stay in backups for about 8 weeks.
The backup jobs keep that promise only for a machine that still makes backups, because restic counts its keep rules from each host's newest snapshot.
A machine that stops leaves its last copies in place until you remove them here.

Wait until 8 weeks after the old machine's last backup: until then its copies are a way back.

## A server

On the new server, in `~/daybook`:

1. Load the backup settings: `. ~/.daybook-backup.env`.
2. Run `restic snapshots --group-by host` and find the old host: its newest snapshot is from before the move, and the new server's host has the ones since.
   When only one host is listed, both servers share a host name and the nightly job already expires the old copies with the new ones, so stop here.
3. Run `restic forget --host <old host> --group-by host --unsafe-allow-remove-all --prune`.
4. Run `restic snapshots --host <old host>`; it must list none.
5. Delete the old server and its disks at the provider, if they still exist: its `data/backups/` holds readable dumps.

The pruned copies leave the provider only once the bucket expires the object versions restic deleted, as with the nightly prune (unconfirmed U2 in the [personal data register](../reference/personal-data.md#unconfirmed)).

## The PC

In PowerShell, at the repository root on the PC:

1. Set `$destination` to the folder that holds `restic`, as in [Back up the local database](back-up-the-local-database.md#set-up-once), and `$docker = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"`.
2. Run `Unregister-ScheduledTask -TaskName 'Nowment Daily Backup'`, so no new copy starts.
3. Delete the encrypted copies, which only the PC ever wrote: `Remove-Item -Recurse "$destination\restic"`.
   Then empty the synced service's recycle bin, or wait the 30 days in which it empties itself.
4. Delete the local copies: `Remove-Item -Recurse data\backups\media, data\backups\nowment-*.dump*`.
   Any `daybook-*.dump` files left from before December 2026 go too, in both folders ([Remove the older unencrypted copies](back-up-the-local-database.md#remove-the-older-unencrypted-copies)).
5. Delete the cold copy, with its volumes: `& $docker compose -p daybook-self -f deploy\compose.yaml -f deploy\compose.self.yaml down -v`.
6. Empty the Windows recycle bin.
