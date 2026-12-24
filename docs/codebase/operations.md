# Operations

This index names the code of the operations area and the pages that hold its facts.
The VPS runbook (launch, go/no-go gates, deploy, rollback, restore, backup, rotation) is the how-to pages under [`docs/how-to/`](../how-to/README.md), listed in the README "Production server" section.

## Code

- `deploy/`: the Compose files, the Caddyfile and `deploy/.env.example`.
- `start.cmd`: starts the local stack.
- `scripts/backup-postgres.sh`, `scripts/backup-postgres.ps1`, `scripts/db-counts.sql`, `scripts/ops-alert.sh`, `scripts/storage-bytes.sql` and `scripts/usage-counts.sql`: backups, alerts and counts.
- `apps/web/proxy.ts`: the page security headers.
- `apps/api/internal/auth/mail.go`: the daily mail count.
- `.github/dependabot.yml`: version updates.

## Pages

- [Compose stack](../reference/compose-stack.md)
- [Settings](../reference/settings.md)
- [Security headers and logs](../reference/security-headers-and-logs.md)
- [Server scripts](../reference/server-scripts.md)
- [Backups](../reference/backups.md)
- [Production settings edge cases](../reference/production-settings-edge-cases.md)
- [Personal data register](../reference/personal-data.md)
- [Why the stack and proxy are arranged this way](../explanation/stack-and-proxy.md)
- [Why Nowment is built this way](../explanation/architecture.md)
- [Back up the local database](../how-to/back-up-the-local-database.md)
- [Launch the production server](../how-to/launch-the-production-server.md)
- [Migrate the PC data to the server](../how-to/migrate-the-pc-data-to-the-server.md)
- [Deploy a release](../how-to/deploy-a-release.md)
- [Roll back a release](../how-to/roll-back-a-release.md)
- [Restore production](../how-to/restore-production.md)
- [Run the restore drill](../how-to/run-the-restore-drill.md)
- [Operate the server](../how-to/operate-the-server.md)
- [Respond to a breach](../how-to/respond-to-a-breach.md)
- [Rotate secrets](../how-to/rotate-secrets.md)
- [Invite someone](../how-to/invite-someone.md)
- [Publish on Google Play](../how-to/publish-on-google-play.md)
- [Run the local stack](../how-to/run-the-local-stack.md)
- [Set up Nowment locally](../tutorials/set-up-nowment-locally.md)
