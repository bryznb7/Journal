# Roll back a release

Use this page to return the production server to the previous release when a deploy goes wrong.
`dc` is the production Compose command; see [The `dc` command](launch-the-production-server.md#the-dc-command).

## Choose the previous version

The previous version is the newest release production ran that is older than the deployed one, so never a release a rollback already left, which the deploy log names (`/sdlc` reads it with `node scripts/sdlc-release.mjs previous`), and it must have a `release.env` asset; `<prev>` is its tag, such as `v1.2.2`.
Its images are pulled again by the digests in its `release.env`, never by tag, so no old images need keeping on the server.
The exception is the version deployed before the first release from the registry: it has no `release.env`, so roll back to it the old way, with `git checkout <its sha>` and `DAYBOOK_VERSION` set back to its 12 characters, which runs its image built on this server; keep that image (no `docker image prune -a`) until a second release from the registry is deployed.

v1.0.3 and earlier read only the old `DAYBOOK_*` names, and their `release.env` holds those names.
Before you roll back to one of them, check that `deploy/.env` and `~/.nowment-backup.env` have every setting production uses under its old name too, with the current value; the new lines can stay.
A setting that is there only under its new name counts as not set in those versions: only the required ones stop Compose, and without the old ping URLs the nightly backup and the alert check do not run.
The version check in [Deploy step 4](deploy-a-release.md#steps) reads `NOWMENT_VERSION`, so run it with `DAYBOOK_VERSION` for these versions.

Going back to v1.0.3 or earlier also reaches into people's browsers, because those versions know only the old browser names ([ADR 0098](../adr/0098-internal-names-are-nowment.md)):

- Everyone is signed out, and unlocks their journal again after signing in.
- Unsent drafts that the newer version has already moved to the new names are hidden.
  Before you roll back, ask people to open Nowment and save their drafts.

The Compose file of those versions also names the project, the volumes, the database and its user `daybook`.
On a stack that 1.1.0 or later made, it starts an empty stack instead of the journal, so do not go back to them there; on the Windows PC, follow [Go back to version 1.0.3](move-the-pc-to-the-nowment-names.md#go-back-to-version-103).

## Roll back

After any of the cases below, tell `/sdlc` the rollback is done, with the tag and the time, so it records the rollback.

- **No migration in the release:** run `git checkout <prev>` and put the three lines of its release's `release.env` in `deploy/.env` (as in [Deploy step 4](deploy-a-release.md#steps)), then `dc up -d --no-deps --force-recreate proxy`, then `dc up -d --no-build`.
  The order matters: the checkout swaps the bind-mounted Caddyfile under the running proxy, and recreated first the proxy carries the previous static policy, which allows both builds' scripts, while the reverse order leaves the pre-1e web behind 1e's `?` default policy, which blocks Next's inline scripts on every page.
- **With migrations:** N is the number of migrations in the release (current version minus the pre-deploy version from [Deploy step 1](deploy-a-release.md#steps)).
  Rollback by `down` is unsafe when any of those down files contains `DROP TABLE` or `DROP COLUMN` (for example `000008`'s down drops `push_subscriptions` and three `app_settings` columns), except a down that only drops a table or column added in the same release and holding only derived data, which is safe (`000009`'s `journal_versions`, `000014`'s search columns, indexes and `pg_trgm`, `000016`'s `mail_daily_counts`, `000017`'s `users.storage_bytes` and its triggers; `000015`'s `reminder_claims` too, since its down first copies each user's latest claim back into `app_settings`), or when it reaches `000006`, whose down refuses to run while any local account exists, so a rollback past it is safe only on an empty `users` table.
  Unsafe: check out `<prev>` and follow "[Restore production](restore-production.md)" with the [Deploy step 1](deploy-a-release.md#steps) dump; writes made since the deploy are lost.
  Safe: while the new checkout still holds the down files, run `POSTGRES_PASSWORD=$(grep '^POSTGRES_PASSWORD=' deploy/.env | cut -d= -f2-)` (keeps the value out of shell history), then `dc run --rm migrate -path=/migrations -database "postgres://nowment:$POSTGRES_PASSWORD@db:5432/nowment?sslmode=disable" down N`, then follow the step above.
  Never run a bare `down`.
  `000018`'s down drops the `passkeys` people added, which are not derived, but it loses no writing: prefer it to a restore, which loses every write since the deploy, and tell people first that their passkeys are gone and that they sign in with their password and add them again (ADR 0071).
  `000020`'s down drops `media` and `users.media_bytes`: every photo and recording added since the deploy loses its row, and the api's hourly sweep deletes their files once an api with photos and audio runs again; a restore loses them too, so tell people first (ADR 0077).
  `000021`'s down drops the `place` columns of `daily_entries` and `thoughts`: every place added since the deploy is lost, and a restore loses them too, so tell people first (ADR 0078); since `000021` is additive, prefer the additive rollback below, which keeps the places.
- **Additive migrations in the release:** keep the new checkout, so the migration files stay and the schema stays at the new version (the previous api image runs against an additive schema).
  Run `git checkout <prev> -- deploy/Caddyfile deploy/compose.yaml deploy/compose.prod.yaml`, put the three lines of `<prev>`'s `release.env` in `deploy/.env`, then `dc up -d --no-deps --force-recreate proxy`, then `dc up -d --no-build` (the same order as above, for the same reason).
  Before the next deploy, run `git checkout HEAD -- deploy/` to restore those files from the new checkout.
