# Operations checks

Use this page to look up what `scripts/ops-check.mjs` checks, prints and refuses.
To run the checks, follow [Check the server from outside](../how-to/check-the-server-from-outside.md).

## The public check

- `node scripts/ops-check.mjs <url>` uses Node built-ins to `GET` the public `/api/health` 3 times (each with a 10 s deadline for the whole request), read the TLS certificate and make one unauthenticated `GET /` that reads only its `Content-Security-Policy` header (the body is discarded), and prints JSON with `problems` when any try is unhealthy or fails, any healthy try reports `mailNearLimit` (today's email count is at 80% of `NOWMENT_EMAIL_DAILY_LIMIT`), the median is over 1500 ms, the certificate has under 14 days, or the health response carries no `Content-Security-Policy` header (a Caddyfile change that never reached the running proxy; it prints `csp` in the JSON), or that page header is missing, its `script-src` has neither a `'nonce-` nor a `'sha256-` source or contains `'unsafe-inline'` (it prints `pageCsp`: `ok`, `missing`, `no-nonce` or `unsafe-inline`, beside `csp`); exit is 1 when there are any problems, 2 on bad usage.

## Pasted output

- For checks inside the server the owner runs `scripts/db-counts.sql`, and the pasted output is validated by `ops-check.mjs --counts <file>`, which rejects any line outside the script's format without printing it, and a paste without exactly one migration line and one of each global line, and otherwise returns only totals.
- The second vetted query is `scripts/usage-counts.sql`: the owner pastes its cron output, and `ops-check.mjs --usage <file>` validates each `usage|` line in the same way and returns a single summary: the number of days, the first and last day, `created` summed over all days, and `verifiedLast` and `wroteLast` from the last day only (no per-day rows).
