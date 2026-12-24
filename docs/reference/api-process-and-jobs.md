# API process and jobs

Use this page to look up what the API starts, which package owns what, and which jobs run in the background.

## Process

- `apps/api/cmd/api/main.go` loads configuration, opens a pgx pool, creates the account service and product store, then serves HTTP with `ReadHeaderTimeout` 5 seconds, `ReadTimeout` 5 minutes (bounds request bodies, sized for a 72 MiB restore) and `IdleTimeout` 120 seconds, set in `newServer`, which also sets `ErrorLog` to the JSON logger at error level so a handler panic writes one `"level":"ERROR"` line.
- `apps/api/internal/httpapi/` owns product routes and API response handling; `apps/api/internal/postgres/` owns tenant-scoped storage using queries in `apps/api/db/queries/` and generated code in `internal/postgres/gen/`; `apps/api/internal/media/` owns the limits and the files of photos and audio (see [Photos and audio in the API](photos-and-audio-in-the-api.md)).
- The Go API checks every private request against an internal numeric user ID attached by `apps/api/internal/auth/`.
- The old Node server and vanilla browser have been removed.
- SQLite is not part of the running app.
- `apps/api/internal/reminder/` parses and validates the `PUT /api/reminder` body, and the reminder and push-subscription queries are in `apps/api/db/queries/reminders.sql`.

## Reminder scheduler

- `main.go` also handles the `vapid-keys` argument (prints the keys and exits) and, when the `VAPID_*` values are set, starts the `internal/push` scheduler, which ticks every minute (`push.TickInterval`) and sends through a pool of eight workers; on shutdown `main` waits for it, within the shutdown timeout, so it can release the claims it did not finish.

## Hourly purge

- `main.go` always starts `auth.Service.RunPurge` on an hourly tick: `PurgeUnverified` deletes never-verified local accounts (no `email_verified_at`, a password hash, `created_at` older than `unverifiedLifetime`, 7 days) with `app_settings` and the rest going by cascade; signing up again resets `created_at`, so the 7 days restart, an account with an unexpired `verify` token is skipped (a resent link keeps it for that link's 24 hours), and verified accounts and legacy rows without a password hash are never touched.
- Each tick then runs `PurgeExpired`, which deletes expired sessions, account tokens and passkey ceremonies, the `reminder_claims` rows of days more than `reminderClaimDays` (2) before today in UTC, and the daily mail counts (`mail_daily_counts`, no user data) of days before yesterday in UTC, and empties the unused `reminder_sent_on` and `reminder_sent_time` columns; each purge logs its own error and the tick carries on.

## Rate-limit pruning

- `main.go` also starts `auth.Service.RunPrune`, which deletes expired rate-limit entries from memory every 30 seconds until the server context ends (see [Rate limits](rate-limits.md)).

## Media sweep

- When `DAYBOOK_MEDIA_DIR` is set, `main.go` builds the `media.Files` for that directory, passes it to the handler as `Options.Media` and starts `runMediaSweep`, which runs `media.Files.Sweep` once at start and then every hour until the server context ends.
- The sweep reads each numeric user folder under the directory, asks `Store.KnownMediaIDs` for that user's `media` ids, deletes every file older than `media.OrphanAge` (one hour) that has no row, staged `.tmp-` files included, and removes the folder of an account that no longer exists once it is empty; it logs `sweep media files` at Error when it fails and `swept media files` with a count when it removed something.
- When `DAYBOOK_MEDIA_DIR` is unset, `main.go` logs the warning `DAYBOOK_MEDIA_DIR is not set: photos and audio are turned off`, starts no sweep, and the media routes that touch files answer 503 `media_unavailable`.

## Statements that cross tenants

- The cross-tenant statements are `ClaimDueReminders` and `UpsertPushSubscription` (in `reminders.sql`; the upsert moves an existing endpoint to the signed-in account, since an endpoint belongs to one browser), `PurgeUnverified`, and in `PurgeExpired` the three expired-row deletes, the old reminder claims delete and the update that empties the two unused reminder columns (ADR 0015).
