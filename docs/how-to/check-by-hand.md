# Check by hand what no test covers

Use this guide when a change touches printing, the offline page, reminders, the Caddyfile or the backup script, whose last step no automated test reaches.

## Printing

Open the browser's print preview and check the print view's paper: margins, page numbers, page breaks and the saved PDF.
`nowment.spec.ts` checks the rest: the print view on screen and under emulated print media, with `window.print` stubbed.

## Offline page

Do this on a throwaway stack with a rebuilt web image, after a change to `sw.js` or the offline page.

1. Open `/dashboard`, set the network to Offline in DevTools, and reload.
2. Go back online, run `docker compose stop web` for that stack, and reload again.
3. Start `web` again and run `curl -I http://127.0.0.1:4318/sw.js`, with the stack's own port.

## Reminders

Check push delivery on real devices over HTTPS.

## Deployment files and the backup script

- `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` must pass with the six overlay variables set (`NOWMENT_SIGNUP_ALLOWLIST=open` counts) and fail with any of them empty and its old `DAYBOOK_*` line empty or absent, such as `NOWMENT_SIGNUP_ALLOWLIST=` or `POSTGRES_PASSWORD=`; the `scripts/ci.sh` production overlay check covers the digests.
- `caddy validate` runs on `deploy/Caddyfile` both with the default address and with `-e NOWMENT_SITE_ADDRESS=https://nowment.example.test`.
- After a change to compression in the Caddyfile, or a new Caddy version, send these requests to a throwaway stack with the session cookie of a test account and the header `Accept-Encoding: gzip, zstd`:
  - `GET /api/backup` answers `Content-Encoding: zstd`, and the same request with that answer's `ETag` in `If-None-Match` answers 304.
  - `GET /api/account/sessions`, for an account with at least five signed-in devices, carries no `Content-Encoding`; with fewer the answer can be under the 512 bytes that Caddy never compresses, and proves nothing.
  - `GET /api/media/<id>` of a photo carries no `Content-Encoding`.
- Run `bash -n scripts/backup-postgres.sh`, and exercise `--dump-only` then `--check` against a throwaway project such as `nowment-backup-test` (kill the insert loop with `kill -9` in Git Bash, then `down -v`).
