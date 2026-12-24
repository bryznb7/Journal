# Check by hand what no test covers

Use this guide when a change touches printing, the offline page, reminders, the Caddyfile or the backup script, whose last step no automated test reaches.

## Printing

The print view's paper (margins, page numbers, page breaks and the saved PDF) is checked by hand in the browser's print preview; `daybook.spec.ts` checks the print view on screen and under emulated print media, with `window.print` stubbed.

## Reminders

Push delivery is checked manually on real devices over HTTPS.

## Deployment files and the backup script

- `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` must pass with the six overlay variables set (`DAYBOOK_SIGNUP_ALLOWLIST=open` counts) and fail with any of them empty, such as `DAYBOOK_SIGNUP_ALLOWLIST=` or `POSTGRES_PASSWORD=`; the `scripts/ci.sh` production overlay check covers the digests.
- `caddy validate` runs on `deploy/Caddyfile` both with the default address and with `-e DAYBOOK_SITE_ADDRESS=https://daybook.example.test`.
- Run `bash -n scripts/backup-postgres.sh`, and exercise `--dump-only` then `--check` against a throwaway project such as `daybook-backup-test` (kill the insert loop with `kill -9` in Git Bash, then `down -v`).
