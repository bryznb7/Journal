# Settings

Use this page to look up what each setting in `deploy/.env` does, which service reads it, and what an empty or wrong value does.
How the invite list, backups and time zones behave at their edges is in [Production settings edge cases](production-settings-edge-cases.md).

## Where settings live

- `deploy/.env.example` lists every setting with its local default, including the three `VAPID_*` values for reminders (all empty to disable them); [Send real email from a local stack](../how-to/send-real-email-from-a-local-stack.md) says how to fill in the mail settings, and [Launch the production server](../how-to/launch-the-production-server.md) for production.
- The `POSTGRES_PASSWORD` of `deploy/.env.example` is empty, so the base file's `nowment-local` default applies locally and the production overlay refuses to load until it is set: its guard sits on the `db` service, and a failed guard stops the whole project loading, so `migrate` and `api` cannot start with the local default either.
- Real secret values (a production `POSTGRES_PASSWORD`, `SMTP_PASSWORD`, `VAPID_PRIVATE_KEY` and `TURNSTILE_SECRET_KEY`) go only in the ignored `deploy/.env`, never in `deploy/.env.example` or Git.
- `deploy/.env` and `data/` are ignored.

## Old names

- Up to v1.0.3, every `NOWMENT_*` setting was called `DAYBOOK_*`.
- Compose, `scripts/backup-postgres.sh` and `scripts/ops-alert.sh` read the new name first and the old one second, so a settings file with the old names keeps working.
- A blank new value counts as not set, so to clear a setting, clear its old line too.
- A required setting that is missing under both names stops Compose, and the message gives the new name.
- The containers get only the new names, so the api and the web app never read an old one.
- The old names work for at least 90 days after the production deploy of the new ones, and then a later release stops reading them ([ADR 0098](../adr/0098-internal-names-are-nowment.md)); rename the lines before that.
- v1.0.3 and earlier read only the old names, so keep the old lines while a rollback to one of them is possible ([Roll back a release](../how-to/roll-back-a-release.md#choose-the-previous-version)).

## Sign-up, bot check and storage

- `NOWMENT_SIGNUP_ALLOWLIST` is passed to the api only.
- `NOWMENT_MEDIA_DIR` (api only, set in `deploy/compose.yaml` and not in `deploy/.env.example`) is the directory for photos and audio: it must be an absolute path or the api refuses to start, and when it is empty the api starts with photos and audio turned off (see [API process and jobs](api-process-and-jobs.md#media-sweep)).
- `TURNSTILE_SECRET_KEY` is passed to the api only and `TURNSTILE_SITE_KEY` to both api and web (the web container must never get the secret); both are empty in `deploy/.env.example`, and the api and web need a restart after a change.
- The load test runs with Cloudflare's test pair instead ([Load test](../how-to/operate-the-server.md#load-test)).

## Email

- `NOWMENT_EMAIL_DAILY_LIMIT` (api only) is the provider plan's daily send limit (for a monthly plan such as Postmark's, the monthly limit divided by 30): empty means 0 (off), anything else must be a whole number of at least 1 or the api refuses to start.
- `main.go` wraps the SMTP sender in `auth.DailyCount` (`mail.go`), which counts accepted messages per UTC day in the `mail_daily_counts` table (migration `000016`, a day and a number, no addresses), with one upsert per accepted message, so an api restart keeps the day's count.
  It logs `email sending near daily limit` at Warn when a send crosses 80% and `email daily limit reached` at Error at the limit, each once per day, deciding from the count the upsert returns, so concurrent sends and restarts still log each line once.
- `NearLimit()` answers from a copy in memory, read from the table once per UTC day and raised by each send, so `/api/health` costs no query.
- When the upsert fails, the api logs `count sent mail` at Error and counts that message in memory only; when the daily read fails, it logs `read mail count` at Error and starts the day's copy at 0.
- The hourly purge deletes the counts of days before yesterday.
- `SMTP_FROM` is the sender address, one email address, or the api refuses to start; `deploy/compose.yaml` and `deploy/.env.example` default it to `nowment@localhost`, and a value set in `deploy/.env` wins.
- `SMTP_FROM_NAME` is the sender name inboxes show: one line of at most 64 characters, or the api refuses to start.

## Reminders

- Generate the `VAPID_*` keys once with the API image's `vapid-keys` command, which prints the two key lines; `VAPID_SUBJECT` is a `mailto:` or `https:` contact.
- Changing the keys needs `DELETE FROM push_subscriptions` and a save of the reminder on each device.

## Android app

- `NOWMENT_ANDROID_PACKAGE` and `NOWMENT_ANDROID_CERT_SHA256` are passed to the web service only, for `/.well-known/assetlinks.json` (empty in `deploy/.env.example`; restart the web container after a change); [Publish on Google Play](../how-to/publish-on-google-play.md) is the store runbook.

## Feature flags and the site notice

- `NOWMENT_FLAGS` is passed to the web service only: a comma-separated list of names from `apps/web/lib/flags.json` to turn on beyond the flags already on there (empty by default; unknown names are ignored; restart the web container after a change).
- `scripts/e2e-ci.sh` sets it to every registered name.
- `NOWMENT_NOTICE` is passed to the web service only: the site notice shown to signed-out visitors on the landing page, such as during an outage (empty by default, cut at 280 characters; restart the web container after a change, see [Site notice](../how-to/operate-the-server.md#site-notice)).
- `scripts/e2e-ci.sh` sets it to a sample sentence that the public pages spec expects on `/`.

## Contact address

- `NOWMENT_CONTACT_EMAIL` is passed to the web service only and read on each request by `/privacy` and `/terms`: a valid address is shown as a `mailto:` link, and when it is empty or invalid the pages say contact details have not been set up; restart the web container after changing it.
- `NOWMENT_CONTACT_EMAIL` also feeds `/.well-known/security.txt`, which answers 404 without a valid address.
- The web service also receives `NOWMENT_ORIGIN`, for the `Canonical` line of that file.
