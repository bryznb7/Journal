# Deploy a release

Use this page to deploy a new Nowment release to the production server.
`dc` is the production Compose command; see [The `dc` command](launch-the-production-server.md#the-dc-command).

## Steps

1. Run `scripts/backup-postgres.sh`.
   It must exit 0, and `tail -1 data/backups/backup.log` must be the `OK` line for this dump.
   Note the first line of its `.counts` (`migration|<v>|f`) as the pre-deploy version.
2. Follow expand-then-contract for every schema or API change: the new API must accept the previous web build's requests, because old browser tabs keep running the old web code until they reload.
   A contract step (dropping a column or table, removing or renaming a route or field) ships at least two releases and 30 days after its expand step.
   Check the release against this before going on.
   A write the previous web build can no longer send is a contract step for writes, which has its own switch: the web client sends the contract number in `X-Nowment-Contract` (`API_CONTRACT` in `apps/web/lib/api.ts`), and the API refuses a write below `minWebContract` (`apps/api/internal/httpapi/handler.go`) with 426 `client_outdated`.
   Bump both numbers, and `CONTRACT` in `scripts/load-test.mjs`, together, in the release that stops accepting the old writes; reads are never refused, so response shapes still follow expand-then-contract.
3. Run `git fetch --tags && git checkout vX.Y.Z`, the release's tag.
   The images hold the code, but the server still needs the tag's checkout for `deploy/`, the Caddyfile and the migrations, which must match the images.
   Stop here when the server still runs version 1.0.3 or earlier: 1.1.0 renamed the Compose project, its volumes, the database and the database user, so `dc up -d` would start an empty stack beside the old one.
   No page covers that move for a server, because the only production stack of that time is a Windows PC, which [has its own page](move-the-pc-to-the-nowment-names.md).
4. Open the release on the repository's Releases page and replace the `NOWMENT_VERSION`, `NOWMENT_API_DIGEST` and `NOWMENT_WEB_DIGEST` lines in `deploy/.env` with the three lines of its `release.env` asset.
   When the file still has these lines under their old `DAYBOOK_*` names, add the new ones and leave the old ones: the new ones win, and a rollback to v1.0.3 needs the old ones (see [Old names](../reference/settings.md#old-names)).
   On the first deploy from the registry, note the old `DAYBOOK_VERSION` value first (a rollback needs it; `docker image ls daybook-api` also shows it as the tag), add the two digest lines, which are new, and set up registry access as in [O3](launch-the-production-server.md#launch-in-order) first.
   They live in `.env`, never on the command line, so a later `dc up -d api` cannot quietly run an older image.
   Pull and run the images only by these digests, never by a `vX.Y.Z` or commit tag: a rerun of the release build can move a tag to new images before `release.env` is uploaded, and the digests in `release.env` are the release.
   Then check that the checkout and the images are the same release: `test "$(git rev-parse HEAD | cut -c1-12)" = "$(grep '^NOWMENT_VERSION=' deploy/.env | cut -d= -f2)" && echo same release` must print `same release`.
5. Check the size of what the release's migrations rewrite: `000014` rewrites `daily_entries` and `thoughts` at about half a second per MB of their text (`dc exec -T db psql -U nowment -d nowment -At -c 'SELECT (sum(octet_length(content)) / 1048576)::int FROM daily_entries'` prints the MB), and requests wait while it runs, so above a few MB treat that release as not additive.
   Then run `dc pull api web`: the release images download while the old containers keep serving.
   If the release adds a migration that the previous api image cannot run against (anything not additive: a dropped or renamed table or column, a new NOT NULL without a default), run `dc stop api web`, then `dc up -d`, accepting the longer downtime.
   Otherwise (additive) run `dc up -d`: migrate runs while the old api still serves, then api and web are recreated.
   Write migrations as additive by default, and drop old columns in a later release.
   If `deploy/` changed, also run `dc up -d --force-recreate proxy`: the Caddyfile is a single-file bind mount, so `dc up -d` does not recreate the proxy and a checkout replaces the file under it.
   A change to the `db` service's configuration (such as its `command:`) restarts Postgres, which briefly stops the api.
6. If the db image changed, run the stored-zone check, which clears a reminder whose time zone the new image does not know:

   ```sh
   dc exec -T db psql -U nowment -d nowment -c 'UPDATE app_settings SET reminder_time = NULL, reminder_time_zone = NULL WHERE reminder_time_zone NOT IN (SELECT name FROM pg_timezone_names)'
   ```

7. Run `node scripts/ops-check.mjs https://<host>` (it must print no `problems`; it reports a missing Content-Security-Policy header, which means the proxy was not recreated: run `dc up -d --no-deps --force-recreate proxy`; a failing `pageCsp` means the landing page's policy has neither a nonce nor script hashes, so roll back the release), sign in and save an entry (the save catches a wrong `NOWMENT_ORIGIN`), then open `/forgot-password` in a browser and confirm the bot check appears with no Content-Security-Policy error in the console.
   If the page policy fails (a CSP error in the console) or the bot check does not appear, roll back the release ([Rollback](roll-back-a-release.md)), because the page policy now comes from the web image.
   Then watch the next `ops-alert.sh` ping turn green in Healthchecks.
8. Tell `/sdlc` the deploy is done, with the tag and the time, so it records the deploy and runs `ops-check`.

## What visitors see

For a few seconds the proxy answers 502 to 504, navigations show `offline.html` and journal saves show "Can't reach Nowment. Kept on this device, will retry".
Open tabs keep their drafts, but the service worker gives them no new code.
From a release that bumps the contract number, a tab that saves shows "Nowment has been updated. Reload to continue." with a Reload button and keeps the draft; a tab opened before the handshake existed sends no number and shows a generic "Not saved" and keeps the draft.
Next may also force a reload when a tab asks for a chunk that no longer exists (untested here), which is why contract steps wait.
A restart resets the in-memory rate limits; the day's email count is kept in the database.
