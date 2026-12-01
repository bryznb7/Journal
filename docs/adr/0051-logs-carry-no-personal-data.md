# 0051. Server logs and operator output carry no personal data

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0017](0017-api-error-logging.md), [0014](0014-redact-email-shapes.md), [0050](0050-db-counts-hash-pin.md).

## Context

`/privacy` promises that server logs keep out journal text and email addresses and are deleted after 14 days.
The stack's parts break that promise with their default settings.
Caddy's reverse-proxy error lines carry the request URI, the headers and the client IP.
A PostgreSQL constraint error carries a `DETAIL` line such as `Key (email)=(...)`, and by default the failing statement, which can hold journal text.
Docker's default `json-file` log driver keeps logs with no time limit.
The operator, and the company agents that read what the operator pastes, need numbers to run the service (errors, restarts, disk, certificate days, sign-ups, storage), not the rows behind them.

## Decision

`deploy/Caddyfile` excludes `http.log.error`, `http.handlers.reverse_proxy` and `http.stdlib` from Caddy's default log, so the proxy writes no error lines and a proxy failure is diagnosed from `dc logs api web`.
`deploy/compose.yaml` starts PostgreSQL with `log_error_verbosity=terse` and `log_min_error_statement=panic`, so error lines drop `DETAIL` and the failing statement.
`deploy/compose.prod.yaml` sends every service's log to `journald`, and the host's journald config (`MaxRetentionSec=14day`, `SystemMaxUse=500M`) sets the retention `/privacy` states.
Operator scripts print counts or aggregates only.
`scripts/ops-alert.sh` prints one count per check and never a log line or an environment value.
`scripts/usage-counts.sql` and `scripts/storage-bytes.sql` each print one aggregate line, with no ids, emails or text.
`scripts/ops-check.mjs --counts` and `--usage` print totals and never echo a pasted line.

## Consequences

Caddy's own errors are not available, even while debugging the proxy.
A PostgreSQL primary error message can still quote a value, which the terse setting does not remove, so the api's log sites must not log raw input either.
Changing the retention means changing the host's journald config and the `/privacy` text together.
A new operator script or query returns aggregates; a task that needs a row's content is not an operator task.
`apps/web/test/operations.test.ts` pins the Caddy exclusion (AC-7), the journald driver and the terse database flags (AC-8), the alert script's log strings (AC-11) and the storage query's output (AC-27); `test/ops-check.test.js` pins that `usage-counts.sql` prints only aggregates and that a rejected paste is never echoed.

## Code

- `deploy/Caddyfile`: the global `log default` block
- `deploy/compose.yaml`: the `db` service's `command`
- `deploy/compose.prod.yaml`: `x-logging` and each service's `logging`
- `scripts/ops-alert.sh`
- `scripts/usage-counts.sql`
- `scripts/storage-bytes.sql`
- `scripts/ops-check.mjs`: `checkCounts`, `checkUsage`
