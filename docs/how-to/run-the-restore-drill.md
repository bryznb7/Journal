# Run the restore drill

Use this page once a month, as the first step of the [Monthly](operate-the-server.md#monthly) routine, to prove that the off-server backup restores.
[Backups](../reference/backups.md#the---check-run) describes what `--check` does.

Monthly drill from the off-server copy: `d=$(mktemp -d)`, `restic restore latest --target "$d"`, `--check` the restored file, then `rm -rf "$d"`.
A dump older than the checkout's migrations is checked from a checkout at a matching sha (for example `git worktree add ../daybook-check <sha>`), because `--check` compares counts using that checkout's `db-counts.sql`.
