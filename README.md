# Nowment

Nowment is a self-hosted, end-to-end encrypted journal. The browser app uses Next.js, the API uses Go, and PostgreSQL stores journal and account data. Docker Compose runs these together with Caddy and a local email inbox called Mailpit.

## Start on Windows

1. Install and start Docker Desktop.
2. Double-click `start.cmd` in this folder, or run `npm start` here.
3. Choose **Create account** at <http://127.0.0.1:4318/>, which the script opens for you.
4. Open the verification message in the local inbox at <http://127.0.0.1:8025/> and follow its link.

For a guided first run, follow the tutorial [Set up Nowment locally](docs/tutorials/set-up-nowment-locally.md). To stop the stack, change its port or find its data, see [Run the local stack](docs/how-to/run-the-local-stack.md).

## Documentation

- [Tutorials](docs/tutorials/README.md): learn by doing.
- [How-to guides](docs/how-to/README.md): complete one task.
- [Reference](docs/reference/README.md): look up a fact.
- [Explanation](docs/explanation/README.md): understand why.
- [Architecture decision records](docs/adr/README.md): the decisions behind the code.

## Production server

The production runbook is a set of how-to pages under `docs/how-to/`, with reference pages under `docs/reference/` for the details.

- [Back up the local database](docs/how-to/back-up-the-local-database.md): back up every account on the stack on your own Windows PC, with its photos and recordings, and restore it.
- [Launch the production server](docs/how-to/launch-the-production-server.md): set up a new production server and pass the go/no-go gates.
- [Migrate the PC data to the server](docs/how-to/migrate-the-pc-data-to-the-server.md): move the journal data from your PC to the production server, once, at launch.
- [Deploy a release](docs/how-to/deploy-a-release.md): put a new release on the production server.
- [Roll back a release](docs/how-to/roll-back-a-release.md): return to the previous release when a deploy goes wrong.
- [Restore production](docs/how-to/restore-production.md): rebuild the database from a backup after an unsafe rollback, a damaged database or a lost VPS.
- [Run the restore drill](docs/how-to/run-the-restore-drill.md): prove each month that the off-server backup restores.
- [Operate the server](docs/how-to/operate-the-server.md): read logs, answer alerts, post a site notice, and do the weekly and monthly checks.
- [Respond to a breach](docs/how-to/respond-to-a-breach.md): contain, assess and report a suspected leak of personal data.
- [Rotate secrets](docs/how-to/rotate-secrets.md): replace a production secret or end every session.
- [Invite someone](docs/how-to/invite-someone.md): let one more person sign up while sign-up is invite-only.
- [Publish on Google Play](docs/how-to/publish-on-google-play.md): ship the Android app and fill in its store forms.
- [Backups](docs/reference/backups.md): look up what the nightly backup script and its `--check` run do.
- [Production settings edge cases](docs/reference/production-settings-edge-cases.md): look up how the invite list, backups and time zones behave at their edges.
- [Personal data register](docs/reference/personal-data.md): look up what personal data Nowment keeps, where, and for how long.

## Development checks

Run `npm --prefix apps/web install` once, then `npm test`. [Run the checks](docs/how-to/run-the-checks.md) has the full gate, and [CODING_STANDARDS.md](CODING_STANDARDS.md) what a review looks for.

Specs, plans and reports under `docs/superpowers/` are history and are not startup instructions.
