# Check by hand what no test covers

Use this guide when a change touches printing, the offline page, reminders, the Caddyfile or the backup script, whose last step no automated test reaches.

## Printing

Open the browser's print preview and check the print view's paper: margins, page numbers, page breaks and the saved PDF.
`nowment.spec.ts` checks the rest: the print view on screen and under emulated print media, with `window.print` stubbed.

## Offline page

Do this on a throwaway stack with a rebuilt web image, after a change to `sw.js` or the offline page.

1. Open `/dashboard`, set the network to Offline in DevTools, and reload.
2. Go back online, run `docker compose stop web` for that stack, and reload again.
3. Start `web` again, run `docker compose pause proxy`, open `/dashboard` and write on the page that appears after about 4 seconds; then run `docker compose unpause proxy` and choose "Save to my journal".
4. Run `curl -I http://127.0.0.1:4318/sw.js`, with the stack's own port.

## Reminders

Check push delivery on real devices over HTTPS.

## Deployment files and the backup script

- `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` must pass with the six overlay variables set (`NOWMENT_SIGNUP_ALLOWLIST=open` counts) and fail with any of them empty and its old `DAYBOOK_*` line empty or absent, such as `NOWMENT_SIGNUP_ALLOWLIST=` or `POSTGRES_PASSWORD=`; the `scripts/ci.sh` production overlay check covers the digests.
- `caddy validate` runs on `deploy/Caddyfile` both with the default address and with `-e NOWMENT_SITE_ADDRESS=https://nowment.example.test`.
- Run `bash -n scripts/backup-postgres.sh`, and exercise `--dump-only` then `--check` against a throwaway project such as `nowment-backup-test` (kill the insert loop with `kill -9` in Git Bash, then `down -v`).
