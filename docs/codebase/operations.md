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
