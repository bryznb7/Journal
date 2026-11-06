# Daily Push Reminders Design

This spec adds an opt-in daily journaling reminder. It is delivered by Web Push to the installed PWA, or to any browser that supports push. The retired single-user app listed notifications and reminders as non-goals (`specs/2026-09-02-journal-web-app-design.md:45,265`), and this spec replaces that decision. The task plan comes next, in `docs/superpowers/plans/2026-11-05-push-reminders.md`.

**Dependency and build order:** this feature needs the offline-shell spec (`docs/superpowers/specs/2026-11-05-offline-shell-design.md`), which must merge first. That spec owns:
- `apps/web/public/sw.js`: a classic worker with scope `/` that calls `skipWaiting` and `clients.claim`.
- `components/service-worker.tsx`: it runs `navigator.serviceWorker.register("/sw.js")`, in production only.
- The rule that `CACHE` changes whenever `sw.js` changes.
- The `node:vm` harness in `apps/web/test/service-worker.test.ts`.
- The sign-out flow: the draft confirm and `signOutDevice` in `lib/drafts.ts`.

This feature then adds two listeners to the same `sw.js` and bumps `CACHE`.

## Goal and boundary

**Problem:** Daybook cannot nudge anyone to write, so a missed day goes unnoticed until the next visit.

**For:** a signed-in user who wants one reminder a day, on the devices they choose.

**In scope:**
- **Setting.** One reminder per account, off by default. When on, it holds a local `HH:MM` time and the device's IANA zone, set from a "Daily reminder" card in Settings.
- **Data and routes.** Migration `000008_add_push_reminders` adds three nullable `app_settings` columns and a `push_subscriptions` table. Queries go in `apps/api/db/queries/reminders.sql`. The routes are `GET`, `PUT` and `DELETE /api/reminder`, plus `POST` and `DELETE /api/reminder/device` for this device's endpoint.
- **Keys.** VAPID keys live in `deploy/.env` and are listed in `deploy/.env.example`. A `vapid-keys` argument to the API binary generates them.
- **Scheduler.** It runs inside the Go API, sends at most one reminder per user per local day, and skips the user when today's entry is written.
- **Worker.** `push` and `notificationclick` listeners.
- **Other browsers.** What iOS and browsers without push show, and turning reminders off from them.
- **Cleanup.** Subscriptions are deleted when the push service answers 404 or 410, when this device signs out or resubscribes, and when the account's sessions are revoked.
- **Also covered:** limits, tests and `docs/CODEBASE.md`.

**Non-goals:**
- Any payload: the body is empty and the worker supplies fixed text.
- More than one reminder a day, weekday schedules, snooze, varied wording, or a time or switch per device.
- Email reminders, and a "send a test" button.
- A `pushsubscriptionchange` handler, and worker calls to `/api`.
- Leader election or a separate worker process. Running several instances is described, not built.
- A request limiter on `/api/reminder`.
- Backup export, and using the stored zone anywhere else.
- Offline caching, the fetch handler, and worker updates. These belong to offline-shell.

## Current evidence

**Web code to reuse**
- **Today's entry.** `app/manifest.ts` has `scope` `/`. Its `/journal` shortcut already opens today, because `app/(authenticated)/journal/page.tsx` replaces the URL with `/journal/{localDateString()}`. The worker therefore opens `/journal` and computes no date.
- **Device detection.** `apps/web/lib/install.ts` has `isIosDevice(userAgent, maxTouchPoints)` and `isStandaloneApp()`.
- **Install hint.** `components/install-button.tsx` has the SSR-safe `useSyncExternalStore` pattern and the iOS hint.
- **Settings patterns.** `features/settings/settings-page.tsx:94-144` has the `settings-card`s, the `role="status"` loading line and the `role="alert"` Retry pattern.
- **Status and sign-out.** `setStatus` comes from `useDaybook()` (`app-shell.tsx:129`). `signOut` is at `app-shell.tsx:124-127`; offline-shell replaces its body with the draft confirm and `signOutDevice`.
- **API errors.** `api<T>()` (`lib/api.ts:43`) throws an `Error` with the server's `error.message`; a network failure surfaces as the `fetch` `TypeError`.

**Storage**
- **Settings row.** Every user has an `app_settings` row (`apps/api/internal/auth/routes.go:190`).
- **Explicit column lists.** `GetSettings`, `UpdateSettings` (`db/queries/settings.sql`), `RestoreSettings` (`db/queries/backup.sql:64-67`) and `backup.Parse` all name their columns. New columns therefore change neither the strict `PUT /api/settings` nor backup `schemaVersion` 4.
- **Transaction pattern.** `LockBackupUser` (`backup.sql:26-30`) plus `transactionStarter` (`internal/postgres/backup.go:69-71`).
- **"Written" predicate.** The `btrim` list in `HasJournalEntries` (`db/queries/journal.sql:14-20`).
- **Zone checks.** `readmodels.location` (`readmodels.go:408`) and the rule "`UTC` or contains `/`" (`readmodels.go:140`).
- **Session revocation.** Password change (`internal/auth/account.go:74`) and the reset and email-confirm token paths (`internal/auth/routes.go:400-403`) run `DELETE FROM sessions WHERE user_id = $1` inside a transaction.
- **Database tests.** `internal/postgres/store_test.go` runs each test in one transaction that is rolled back (`testPool`, `pool.Begin`, `Rollback` at `:20`).

**HTTP and process**
- **Routes.** The `store` interface is at `httpapi/handler.go:21-28` and the `registerXRoutes` calls at `:80-84`. `readJSONObject`, `writeJSON` and `writeError` are in `httpapi/response.go`. The exact-Origin check for non-GET requests is in `auth/auth.go:99-106`.
- **Startup.** `cmd/api/main.go` has no background goroutine; its shutdown ctx is at `:28`, and its `slog` JSON logger at `:21`. `config.go:58-62` rejects partial SMTP credentials.
- **One instance.** The account limiter is process-local (`auth.go:133`), and `deploy/compose.yaml` runs one `api` container.

**Go Web Push library: none added**
- **Current dependencies.** `apps/api/go.mod` (Go 1.27.1) requires only pgx v5.11.0 and x/crypto v0.43.0.
- **Docker build.** `apps/api/Dockerfile` runs `go mod download` and then `CGO_ENABLED=0 go build`, with no vendoring. `ENTRYPOINT ["daybook-api"]` passes `compose run` arguments through.
- **webpush-go.** It would build with no Dockerfile change, but it pulls in `golang-jwt/jwt` and RFC 8291 encryption that an empty push never uses.
- **What is needed instead.** An empty push needs only a VAPID ES256 JWT (RFC 8292). That is about 30 lines using `crypto/ecdsa` (`ParseRawPrivateKey`, `ParseUncompressedPublicKey`, `Bytes`), `crypto/sha256` and `encoding/base64`.
- **Precedent.** Earlier specs avoided dependencies (`specs/2026-11-04-features-1-8-design.md` D6). A dependency is not justified.

**Serving the worker.** Next serves `public/` with `max-age=0`, and Caddy passes `/sw.js` through (offline-shell evidence). So `next.config.ts`, `deploy/Caddyfile` and the registration options stay unchanged.

## Behavior

**Card start state.** On load the card looks up this browser's subscription with `navigator.serviceWorker.getRegistration()` and `getSubscription()`, never registering a worker. With a subscription it calls `POST /api/reminder/device` with that endpoint; without one it calls `GET /api/reminder`. Both return the same shape, and `thisDevice` says whether the server holds this endpoint for this account. The reminder is **on** when `time` is set and `devices > 0`. The box starts ticked only when the reminder is on and `thisDevice` is true. A local subscription alone never ticks the box.

**What Save does** (`saveAction(startTicked, ticked)` in `lib/push.ts`):
- Ticked: turn on or update (step 1).
- Was ticked, now unticked: turn off (step 3).
- Unticked at the start and still unticked: nothing. Save is disabled, so a Save on a device that was never added cannot turn anything off.

1. **Turn on.** The user ticks "Remind me to write", keeps 20:00 or picks a time, and clicks "Save reminder". `saveReminder(deps, {time, timeZone, publicKey})` runs inside that click, with `Notification`, `navigator.serviceWorker`, `api` and `setStatus` injected:
   1. If `Notification.permission` is `default`, call `Notification.requestPermission()`. Any result other than `granted` stops here with `setStatus("Notifications are blocked for Daybook.", "error")`, and the server is not called.
   2. `await navigator.serviceWorker.register("/sw.js")`. This is the same idempotent call `service-worker.tsx` makes. Then wait for `.ready`.
   3. Reuse `pushManager.getSubscription()` when `sameKey(options.applicationServerKey, publicKey)`. Otherwise remember its endpoint as `previousEndpoint`, unsubscribe it, and call `pushManager.subscribe({userVisibleOnly: true, applicationServerKey: base64UrlBytes(publicKey)})`.
   4. `PUT /api/reminder` with the time, `Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"`, `reminderBody(...)` and, when step 3 replaced a subscription, `previousEndpoint`. The server deletes that old row under the same lock, so a resubscribe never leaves a dead row behind.
   5. `setStatus("Reminder saved.", "success")`. The card state comes from the PUT response.

   **Failures.** Each one ends with `setStatus(…, "error")`, sends nothing further, and leaves the card's loaded state and start tick unchanged, so the user can retry.
   - `register`, `ready` or `subscribe` rejects (for example `AbortError`, or a Chromium fork with no push service): "This browser could not turn on reminders." No PUT is sent.
   - PUT rejects: the server's message (for example "Too many devices…"), or "Could not save the reminder." for a network `TypeError`. When step 3 created the subscription in this click, it is unsubscribed (errors ignored), so no local subscription is left without a server row. When step 3 also dropped a `previousEndpoint`, `DELETE /api/reminder/device` is sent for it (errors ignored), so the dead row does not hold a place under the device cap.
2. **Change the time.** The same Save upserts the endpoint and overwrites the time and zone. `reminder_sent_on` is kept, so a time change never sends a second reminder that day.
3. **Turn off.** The user unticks a box that started ticked and saves. `turnOffReminder(deps)` sends `DELETE /api/reminder` first. Only after it succeeds does it call `unsubscribe()` on this browser's subscription, without awaiting it and ignoring errors, then `setStatus("Reminder turned off.", "success")`. If DELETE fails, it calls `setStatus(<server message, or "Could not turn the reminder off." for a network TypeError>, "error")` and leaves the local subscription alone. Turning off is account-wide. When other devices are registered the card warns before the save (see UI).
4. **Another device.** When the reminder is on but `thisDevice` is false, the box is unticked and the card shows "Reminders are on for {devices} other device(s). Tick the box and save to add this device." Saving with the box ticked adds this device and replaces the account's time and zone with this device's.
5. **Send.** The scheduler (`internal/push/scheduler.go`) ticks every minute. `RunOnce` calls `ClaimDueReminders(now)`, then `ListPushEndpoints` for each claimed user, then `Send` to each endpoint in turn.
   - A user is due when the local time in `reminder_time_zone` is at or after `reminder_time` and less than 60 minutes past it, within the same local day.
   - In addition, `reminder_sent_on` must not be that local date, a subscription must exist, and the local date must have no `daily_entries` row that the `btrim` rule counts as non-blank.
   - The claim happens before the send, so delivery is at most once. A crash between the two loses that day's reminder.
   - If the claim itself fails, `RunOnce` logs one line with the error and no user id, sends nothing, and tries again on the next tick.
6. **Show and click.** The worker always shows "Daybook" / "A moment to write today's entry." with `icon` `/icon-192.png` and `tag` `daily-reminder`. A click calls `event.notification.close()`. The worker then looks through `clients.matchAll({type: "window"})` for a window whose URL path starts with `/journal/` and only calls `focus()` on it. Otherwise it calls `clients.openWindow("/journal")`. It never navigates an existing window, so a window mid-edit keeps its autosave and draft. A signed-out device lands on `/sign-in` through the existing shell redirect.
7. **Sign out.** After offline-shell's draft confirm and before `signOutDevice` POSTs `/api/auth/sign-out`, `signOut` awaits `forgetThisDevice()`. That helper never rejects and resolves within 2 s (`Promise.race` with a timer). It reads this browser's subscription without registering a worker; when there is one, it sends `DELETE /api/reminder/device` with the endpoint and then calls `unsubscribe()`, whether or not the DELETE succeeded, so a shared browser stops getting this account's pushes. Errors and the timeout are ignored, so a hung `unsubscribe()` or an offline device cannot stop the session from being revoked. If the DELETE did not get through, the row stays until a send gets a 404 or 410.
8. **Session revocation.** Password change, password reset and email-change confirmation already revoke every session. In the same transaction they now also run `DELETE FROM push_subscriptions WHERE user_id = $1`. `reminder_time` and the zone are kept, so the card shows that each device must save again.

**Edge cases**
- **Blank entries.** An empty or whitespace-only entry, including NBSP and U+3000, counts as unwritten, so the reminder is sent. Writing after the reminder changes nothing.
- **Duplicates.** The claim is one atomic `UPDATE … RETURNING`. Two ticks, two tabs, a restart or a second API instance cannot claim the same user twice for one local date (AC-27 runs two claims at once).
- **Window boundaries.**
  - Saving inside the window sends on the next tick. Example: saving 20:00 at 20:10 with nothing sent yet that day.
  - `time − time` is an interval, so the window never wraps: a 23:30 window ends at local midnight, and 23:59 gets one tick.
  - On a spring-forward day, a 02:30 America/New_York reminder (2027-03-14) sends at 03:00 local, because part of its window lies after the gap.
  - A reminder whose whole window falls inside the gap is skipped that day. Example: 02:00 America/New_York on 2027-03-14, where local time jumps from 01:59 to 03:00 and `03:00 − 02:00` is not under an hour.
  - A repeated autumn hour sends once.
- **Outages.** If the API is down longer than the window, that day's reminder is skipped, not sent late.
- **Travel.** The zone changes only on Save. When the saved zone differs from the device's, the card shows "Save to switch to {device zone}."
- **Push service answers.**
  - 404 and 410 delete that user's row for that endpoint.
  - 429, 5xx, other 4xx (for example 403 after a VAPID key change), network errors and the 10 s timeout are logged with only the user id and status. The row stays, and there is no retry that day.
- **Stale rows.** A device that resubscribes sends `previousEndpoint`, and sign-out deletes this device's row, so the 5-device cap and the `devices` count stay honest without waiting for a 404. Cleared site data or a reinstalled PWA still leaves an old row until a send gets a 404 or 410.
- **VAPID key change, or a dump restored onto a stack with other keys.** Every existing row answers 403 forever. The operator runs `DELETE FROM push_subscriptions`, and each device saves again (`deploy/.env.example` says so).
- **Stored zone missing from Postgres tzdata.** The zone is checked against `pg_timezone_names` only on save. If a later Postgres image drops a stored zone, `AT TIME ZONE` fails inside the shared claim, and every tick logs the claim error until the row is fixed. Recovery: `UPDATE app_settings SET reminder_time = NULL, reminder_time_zone = NULL WHERE reminder_time_zone NOT IN (SELECT name FROM pg_timezone_names)`. `docs/CODEBASE.md` tells operators to run this check after bumping the postgres image.
- **Shared browsers and the device cap.**
  - When another account saves the same endpoint, the row moves to that account. The first account's card then shows `thisDevice` false.
  - A sixth distinct endpoint is rejected. Re-saving an existing endpoint always works.
  - When tabs save at once, the last PUT wins, and the `users` row lock serialises the cap check.
- **No devices left.** When `time` is set but `devices` is 0 (after revocation, an ownership move, or a 404/410), the reminder counts as off: the box starts unticked, the saved time is pre-filled, and the card says each device must save again.
- **Revoked permission.** The push service soon answers 404 or 410, so the row is deleted, and the card shows `denied`.
- **No VAPID keys.** `publicKey` is null, the scheduler does not start, and PUT returns 400. `DELETE` and the device routes still work, so a leftover reminder can be turned off.
- **Development builds.** Offline-shell registers its worker only in production, so `reminderMode` is `unsupported` in development.
- **Size limits.** No free text is stored. An endpoint is at most 1024 bytes, a PUT body at most 4096 bytes, and a device-route body at most 2048 bytes.
- **Restore and deletion.** Restore leaves reminders and subscriptions untouched. Account deletion cascades to both.

## Data model

`apps/api/db/migrations/000008_add_push_reminders.up.sql`:
```sql
ALTER TABLE app_settings
  ADD COLUMN reminder_time time,
  ADD COLUMN reminder_time_zone text,
  ADD COLUMN reminder_sent_on date,
  ADD CONSTRAINT app_settings_reminder_pair CHECK ((reminder_time IS NULL) = (reminder_time_zone IS NULL));
CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 1024),
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_id_idx ON push_subscriptions (user_id);
```
- **Down migration.** `.down.sql` drops the table, then the constraint, then the three columns.
- **Defaults.** A NULL `reminder_time` means off, so existing rows and the registration `INSERT` stay unchanged.
- **Encryption keys are not stored.** An empty push needs only the endpoint. PUT still validates `p256dh` and `auth` so the request shape does not change if the encrypted fallback in Open question 5 is ever needed; that fallback adds the columns in a later migration, and each device saves once.

**Queries** (`apps/api/db/queries/reminders.sql`). Every query is keyed on `user_id = $1`, except the claim.
- **`GetReminder :one`** returns the time, the zone, a `count(*)` of the user's subscriptions as `devices`, and `this_device`: `EXISTS (… WHERE user_id = $1 AND endpoint = sqlc.narg(endpoint))`, which is false for a NULL endpoint.
- **`SetReminder :execrows`** sets time `$2` and zone `$3` `WHERE user_id = $1 AND EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = $3)`. Zero rows means an invalid zone. This stops a zone that Go accepts but Postgres rejects from breaking the shared claim. It never touches `reminder_sent_on`.
- **`ClearReminder :exec`** sets the time and zone to NULL. It never touches `reminder_sent_on`, so turning off and on again the same day does not resend.
- **`DeleteUserPushSubscriptions :exec`** deletes all of the user's subscriptions.
- **`CountOtherPushSubscriptions :one`** counts subscriptions `WHERE user_id = $1 AND endpoint <> $2`.
- **`UpsertPushSubscription :exec`** inserts `(endpoint, user_id)` with `ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id`. The ownership move is deliberate (see Security and privacy).
- **`ListPushEndpoints :many`** returns `endpoint` only.
- **`DeletePushSubscription :exec`** deletes `WHERE user_id = $1 AND endpoint = $2`.
- **`ClaimDueReminders :many`** is the only cross-tenant statement in the codebase. Let `local = sqlc.arg(now)::timestamptz AT TIME ZONE s.reminder_time_zone`. It runs `UPDATE app_settings s SET reminder_sent_on = local::date … RETURNING s.user_id`, for rows where all of these hold:
  - `reminder_time IS NOT NULL`
  - `local::time >= reminder_time`
  - `local::time - reminder_time < interval '1 hour'`
  - `reminder_sent_on IS DISTINCT FROM local::date`
  - the user has a subscription (`EXISTS`)
  - there is no `daily_entries` row with `e.user_id = s.user_id AND e.date = local::date` and a non-blank `btrim` (the list copied from `journal.sql:14-20`) (`NOT EXISTS`)

  It never selects `content`.

**Store** (`apps/api/internal/postgres/reminders.go`)
- **`Reminder`** is `{Time *string "time"; TimeZone *string "timeZone"; Devices int "devices"; ThisDevice bool "thisDevice"}`. Times are formatted as `15:04`.
- **`GetReminder(ctx, userID, endpoint *string)`.**
- **`SaveReminder(ctx, userID, input)`**, where input holds the time, zone, endpoint and optional previous endpoint. It runs in one transaction:
  1. `LockBackupUser`.
  2. When a previous endpoint is given and differs from the endpoint, `DeletePushSubscription(userID, previous)`.
  3. `CountOtherPushSubscriptions`. A count of 5 or more returns `ErrTooManyDevices` and rolls back.
  4. `UpsertPushSubscription`.
  5. `SetReminder`. Zero rows returns `ErrInvalidTimeZone` and rolls back.
- **`ClearReminder`** runs `DeleteUserPushSubscriptions` and the `ClearReminder` query in one transaction.
- **Also:** `ClaimDueReminders(ctx, now)`, `ListPushEndpoints` and `DeletePushSubscription`.

**Auth** (`internal/auth/account.go`, `internal/auth/routes.go`). Next to each `DELETE FROM sessions WHERE user_id = $1` in the password-change, reset and email-confirm transactions, add `DELETE FROM push_subscriptions WHERE user_id = $1`.

**Backup and restore are unchanged.** `schemaVersion` stays 4. The new columns and the new table are neither exported nor touched by restore.

## API contract

The routes live in `apps/api/internal/httpapi/push_routes.go` and are registered by `registerPushRoutes(protected, options)`.
- **Auth.** They sit behind `auth.Service.Middleware`. The user id comes only from `auth.UserID`.
- **Origin.** `PUT`, `POST` and `DELETE` need the exact `Origin`, or they return 403 `FORBIDDEN_ORIGIN`.
- **Wiring.** `httpapi.Options` gains `VAPIDPublicKey string`, and `store` embeds `pushStore`.
- **Shape.** Every route returns 200 with `{"time","timeZone","devices","thisDevice","publicKey"}`. `publicKey` is `null` when VAPID is not configured.

**`GET /api/reminder`** returns `{"time":"20:00","timeZone":"Europe/London","devices":2,"thisDevice":false,"publicKey":"BOr…"}`. It has no endpoint, so `thisDevice` is always false. When the reminder is off it returns `{"time":null,"timeZone":null,"devices":0,"thisDevice":false,"publicKey":…}`.

**`POST /api/reminder/device`** reads `readJSONObject(request, 2048)` with exactly `{"endpoint":"<string, 1 to 1024 bytes>"}` and returns the shape with `thisDevice` computed for that endpoint. It is a lookup and changes nothing. It is a POST so the endpoint never appears in a URL or access log.

**`DELETE /api/reminder/device`** takes the same body, deletes only this user's row for that endpoint, keeps the time and zone, and returns the shape with `thisDevice` false. An unknown endpoint changes nothing.

**`PUT /api/reminder`** reads `readJSONObject(request, 4096)` and returns the shape with `thisDevice` true. Request:
```json
{"time":"20:00","timeZone":"Europe/London","subscription":{"endpoint":"https://fcm.googleapis.com/fcm/send/…","keys":{"p256dh":"<base64url, 65 bytes>","auth":"<base64url, 16 bytes>"}},"previousEndpoint":"https://fcm.googleapis.com/fcm/send/…"}
```
The VAPID check runs first: with an empty `VAPIDPublicKey`, PUT returns "Reminders are not set up on this server." before the body is parsed or the store is called. Then `internal/reminder/reminder.go` `Parse` validates the body in the `settings.ParseUpdate` style and returns one of three exported errors:
- **`ErrInvalidReminder`** ("Invalid reminder."): exact keys at every level, so `expirationTime` is rejected; `previousEndpoint` is the only optional key and must be a string of 1 to 1024 bytes; `time` must round-trip through `time.Parse("15:04")`; `p256dh` and `auth` must base64url-decode to exactly 65 and 16 bytes.
- **`ErrInvalidTimeZone`** ("Invalid time zone."): a new exported `readmodels.TimeZone` combines `location` with the "`UTC` or contains `/`" rule. `ParseOnThisDay` uses it too.
- **`ErrUnsupportedPushService`** ("This push service is not supported."): the endpoint must be `https`, with no user info and no explicit port. The host must be `fcm.googleapis.com`, `updates.push.services.mozilla.com` or `web.push.apple.com`, or end in `.push.apple.com` or `.notify.windows.com`.

**PUT errors**, in the shape `{"error":{"code":…,"message":…}}`. Each of these is 400 `invalid_input`, with the message as given:
- the three `Parse` errors;
- the store's `ErrInvalidTimeZone` as "Invalid time zone.";
- `ErrTooManyDevices` as "Too many devices. Turn reminders off, then on again on the devices you use.";
- an empty `VAPIDPublicKey` as "Reminders are not set up on this server."

The other errors on every route are 400 `invalid_content_type` or `invalid_json`, 413 `request_too_large`, 401 `UNAUTHENTICATED`, 403 `FORBIDDEN_ORIGIN` and 500 `storage_error`. A device-route body that is not exactly `{endpoint}` is 400 `invalid_input` "Invalid reminder."

**`DELETE /api/reminder`** takes no body and returns the off shape. Calling it again changes nothing. It works without VAPID keys.

**Web type** (`apps/web/lib/types.ts`): `Reminder = { time: string | null; timeZone: string | null; devices: number; thisDevice: boolean; publicKey: string | null }`.

**Outbound request** (`internal/push/push.go`)
- **`Sender`** is `struct { Client *http.Client; Now func() time.Time; PublicKey, Subject string; Key *ecdsa.PrivateKey }`. `Send(ctx, endpoint string) (int, error)` sends `POST <endpoint>` with an empty body and returns the status code.
- **Headers.** `TTL: 3600`, `Urgency: normal` and `Authorization: vapid t=<JWT>, k=<PublicKey>`.
- **Client.** `NewClient()` returns an `http.Client` with a 10 s `Timeout` and `CheckRedirect` returning `http.ErrUseLastResponse`. `Send` does not check the scheme, so tests can point it at an `httptest` server; `Parse` already limits stored endpoints to HTTPS.
- **JWT.** Header `{"typ":"JWT","alg":"ES256"}`. Claims `{"aud":"<endpoint scheme://host>","exp":<Now()+12h>,"sub":"<Subject>"}`. The signature is a raw 64-byte `r||s`, base64url-encoded without padding.

**Scheduler** (`internal/push/scheduler.go`)
- **`Store`** interface: `ClaimDueReminders(ctx, now time.Time) ([]int64, error)`, `ListPushEndpoints(ctx, userID int64) ([]string, error)`, `DeletePushSubscription(ctx, userID int64, endpoint string) error`.
- **`Scheduler`** is `struct { Store Store; Send func(ctx context.Context, endpoint string) (int, error); Now func() time.Time; Logger *slog.Logger }`.
- **`RunOnce(ctx)`** does one claim and its sends (Behavior 5).
- **`Run(ctx, ticks <-chan time.Time)`** calls `RunOnce` on each tick and returns when `ctx` is done. It does not run at start, so the first send can come one minute after boot.

**Configuration** (`internal/config/config.go`)
- **Formats.** `VAPID_PUBLIC_KEY` is a base64url 65-byte uncompressed P-256 point. `VAPID_PRIVATE_KEY` is a base64url 32-byte scalar. `VAPID_SUBJECT` is a `mailto:` or `https:` URI.
- **Validation.** Like `SMTP_*`, the three must be all set or all empty; anything else fails at startup. The private key must derive the given public key.
- **Compose.** `deploy/compose.yaml` passes each value as `${VAPID_…:-}`.
- **Example file.** `deploy/.env.example` lists the three empty, with SMTP-style comments: generate them once with `docker compose -f deploy/compose.yaml run --rm --no-deps api vapid-keys`; keep `VAPID_PRIVATE_KEY` only in `deploy/.env`, and keep a copy of the keys with the database backups; after changing the keys, or after restoring a dump onto a stack with other keys, run `DELETE FROM push_subscriptions` and save the reminder again on each device.
- **`main.go`.** Before `config.Load`, it handles `os.Args[1] == "vapid-keys"`: it prints `VAPID_PUBLIC_KEY=…` and `VAPID_PRIVATE_KEY=…` from `push.GenerateVAPIDKeys(rand.Reader)` and exits. When the keys are set, it builds a `Sender` with `NewClient()` and `time.Now`, and starts `go scheduler.Run(ctx, time.NewTicker(time.Minute).C)` on the existing shutdown ctx with the existing logger. This wiring is covered only by the manual AC-22.

**More than one API instance.** The atomic claim already guarantees one reminder per user per day, so extra replicas only add redundant ticks. The only gap is the existing process-local account limiter.

**Throughput shortcut.** Sends run sequentially. The code marks this as `shortcut: sequential sends, switch to a bounded worker pool when a tick overruns a minute`.

## UI

`apps/web/features/settings/reminder-card.tsx` renders `<section className="settings-card" aria-labelledby="reminder-heading">` after "Life in weeks".
- **Header.** `<h2 id="reminder-heading">Daily reminder</h2>` and the muted line "One nudge a day to write, sent only when today's entry is still empty. Your browser's push service can tell which days a reminder was sent."
- **Data.** It loads through `api<T>()` as described in Behavior (card start state). It does not use `createSettingsSaver` or the restore lock.
- **Disabled controls.** Controls are disabled while a save is pending or while `restoring`.

**States**
- **Loading.** `<p role="status">Loading reminder…</p>`.
- **Error.** `<div role="alert"><p>Could not load the reminder.</p><button>Retry reminder</button></div>`.
- **`not-configured`.** "Reminders aren't set up on this server yet."
- **`unsupported`.** "This browser can't show reminders."
- **`ios-install`.** `<p className="install-hint">Add Daybook to your Home Screen (iOS 16.4 or later), open it from there and sign in, then turn reminders on.</p>`.
- **`denied`.** "Notifications are blocked for Daybook. Allow them in this browser's site settings, then reload this page."
- **Off switch in every non-ready state.** When the reminder is on, each of the four states above also shows "Reminders are on for {devices} device(s) at {time} in {timeZone}." and a "Turn off reminders" button. It sends `DELETE /api/reminder` with the same status messages as Behavior 3, and never touches the push manager.
- **`ready`.** A `.type-form` with:
  - `<label><input type="checkbox"> Remind me to write</label>`, ticked per the card start state.
  - `<label>Reminder time <input type="time" required></label>`, set to the saved time or 20:00.
  - The submit button "Save reminder", disabled when `saveAction` is `none`.
  - The muted line "Sent at this time in {zone}. Never includes what you wrote.", followed by the note and zone lines from `reminderCardState`.

**`apps/web/lib/push.ts`** holds pure, tested helpers:
- **`reminderMode({configured, hasPush, isIos, standalone, permission})`** checks in this order: not configured, then iOS outside standalone, then no push, then `denied`, else ready. `hasPush` is `process.env.NODE_ENV === "production" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window`.
- **`reminderCardState({reminder, localSubscribed, deviceZone})`** returns `{on, ticked, note, zoneNote, summary}`:
  - `on` is `time !== null && devices > 0`; `ticked` is `on && thisDevice`.
  - `note` is the first that applies, else null:
    1. time set, `devices` 0: "Reminders stopped on every device. Tick the box and save on each device you want reminded."
    2. on, not `thisDevice`, `localSubscribed`: "This device stopped receiving reminders. Tick the box and save to turn them back on."
    3. on, not `thisDevice`: "Reminders are on for {devices} other device(s). Tick the box and save to add this device."
    4. on, `thisDevice`, `devices > 1`: "Unticking and saving turns reminders off on all {devices} devices."
  - `zoneNote` is "Save to switch to {deviceZone}." when on and `timeZone !== deviceZone`, else null.
  - `summary` is the non-ready line "Reminders are on for {devices} device(s) at {time} in {timeZone}." when on, else null.
- **`saveAction(startTicked, ticked)`** returns `"save"`, `"turn-off"` or `"none"` (Behavior).
- **`base64UrlBytes(value: string): Uint8Array`** and **`sameKey(buffer: ArrayBuffer | null, publicKey: string): boolean`**.
- **`reminderBody(time, timeZone, subscription.toJSON(), previousEndpoint?)`**, which keeps only `endpoint`, `keys.p256dh` and `keys.auth`, and adds `previousEndpoint` only when given.
- **`saveReminder(deps, input)`** and **`turnOffReminder(deps)`** hold the click orchestration from Behavior 1 and 3, with the browser objects, `api` and `setStatus` injected.
- **`forgetThisDevice(deps, timeoutMs = 2000)`** is the sign-out helper from Behavior 7.

**Accessibility.** The controls are native and have visible labels. Enter submits, and focus stays on Save. Outcomes go through `#status` (`aria-live="polite"`). `.type-form` stacks at widths of 760px or less.

**Worker** (`public/sw.js`, after offline-shell)
- **`push`** calls `event.waitUntil(self.registration.showNotification(...))` with the fixed text. It never reads `event.data`.
- **`notificationclick`** behaves as described in Behavior step 6, inside `event.waitUntil`.
- **`CACHE`** bumps from `daybook-static-v1` to `daybook-static-v2`.

## Security and privacy

- **Tenant isolation.** Every query uses the session's `user_id = $1`, except `ClaimDueReminders`, which returns only `user_id`. Writes after a claim are keyed on the claimed `user_id` plus the endpoint. `DELETE /api/reminder/device` and `previousEndpoint` delete only `WHERE user_id = $1 AND endpoint = $2`. Each store method gets a two-user test.
- **Ownership move.** `ON CONFLICT (endpoint)` hands a row to the last account that saved it. An endpoint is an unguessable capability that only its own browser holds, so a browser is reminded for at most one account.
- **Auth.** Mutations and the device lookup inherit the session check and the exact-Origin check. The worker never calls `/api`, and offline-shell's fetch handler leaves `/api/*` alone.
- **SSRF.** The server posts only to allowlisted HTTPS push hosts on the default port. It never follows redirects, always sends an empty body, and times out after 10 s.
- **What could leak.**
  - The push service (Google, Mozilla, Apple or Microsoft) sees which local days a reminder was sent, tied to a device identifier. Because a reminder is sent only when today's entry is still empty by the reminder time, that tells it which days the user had not yet written. It never sees entry text, a name or a date. The card's header line says this, so opting in is an informed choice.
  - Endpoints are never logged (only `user_id` and status), never in the per-account JSON export, and never returned by the API. GET returns only a count and a boolean.
  - Full `pg_dump` backups include `push_subscriptions` endpoints and the reminder columns. An endpoint alone cannot push to a device without the matching VAPID private key, which is not in the dump.
  - `VAPID_PRIVATE_KEY` lives only in the ignored `deploy/.env`.
- **Abuse limits.** At most 5 subscriptions per user, enforced under a row lock. At most one reminder per user per local day, enforced in the database. A 4096-byte body cap. There is no request limiter, because a PUT is one small upsert.
- **Lifecycle.** Account deletion cascades. Every session revocation (password change, reset, email-change confirmation) deletes all of the user's subscriptions, so a lost phone or an evicted browser stops getting the daily signal. Sign-out deletes this device's row and unsubscribes it, best effort and capped at 2 s. Every push shows a notification, as `userVisibleOnly` requires.

## Acceptance criteria

Database ACs assert only on the test's own user ids, because the claim is cross-tenant and other rows may exist.

- **AC-1 (go, store):** after migration 000008, a new user's `GetReminder(nil)` returns null time, null zone, 0 devices and `thisDevice` false. Setting `reminder_time` without a zone fails `app_settings_reminder_pair`.
- **AC-2 (go):** `reminder.Parse` accepts the PUT example, the example without `previousEndpoint`, `https://web.push.apple.com/x` and `https://wns2-par02p.notify.windows.com/w/?token=x`. It returns:
  - `ErrInvalidReminder` for an extra key, `expirationTime`, a missing `keys.auth`, a non-string or 1025-byte `previousEndpoint`, the times `8:00`, `24:00` and `20:00:00`, a 64-byte `p256dh` and a 15-byte `auth`;
  - `ErrInvalidTimeZone` for the zones `""`, `CET`, `Local` and `Nowhere/Zone`;
  - `ErrUnsupportedPushService` for the endpoints `http://fcm.googleapis.com/x`, `https://u@fcm.googleapis.com/x`, `https://fcm.googleapis.com:8443/x` and `https://push.apple.com.evil.example/x`.
- **AC-3 (go, route, fake store):** with `VAPIDPublicKey` set to `BKey`, `GET` for a user with the reminder off returns exactly `{"time":null,"timeZone":null,"devices":0,"thisDevice":false,"publicKey":"BKey"}`. With an empty key, `publicKey` is null, and `PUT` with a valid body or with `{}` returns 400 "Reminders are not set up on this server." without calling the store.
- **AC-4 (go, route):** `PUT` returns 413 for a 4097-byte body and 400 `invalid_content_type` for `text/plain`. Each `Parse` error, the store's `ErrInvalidTimeZone` and `ErrTooManyDevices` map to 400 `invalid_input` with their messages. `DELETE` returns the off shape, also with an empty `VAPIDPublicKey`. The store receives the user id from the context.
- **AC-5 (go, store, two users):** A saves 5 endpoints. A sixth returns `ErrTooManyDevices` and stores nothing. Re-saving one of the five succeeds.
- **AC-6 (go, store):** A saves endpoint E, then B saves E. One row remains, owned by B. `GetReminder(A, E)` gives 0 devices and `thisDevice` false; `GetReminder(B, E)` gives 1 device and `thisDevice` true.
- **AC-7 (go, store):** `SaveReminder` with zone `Nowhere/Zone` returns `ErrInvalidTimeZone` and leaves A's time, zone and subscriptions unchanged.
- **AC-8 (go, store):** `ClearReminder(A)` clears A's time and zone and deletes only A's rows. `DeletePushSubscription(B, A's endpoint)` deletes nothing.
- **AC-9 (go, store):** at 2026-11-05T12:05:00Z, with users A to E set to 20:00 Asia/Taipei (E to 21:00) and each but D given one subscription:
  - the claim returns exactly {A (no entry), B (entry dated 2026-11-05 `"  \n　"`)} among these users;
  - it does not return C (entry dated 2026-11-05 "Hi"), D (no subscription) or E (21:00);
  - a repeat claim returns none of them;
  - at 2026-11-06T12:05:00Z it returns exactly {A, B, C}, because nobody has an entry for 2026-11-06, and still not D or E.
- **AC-10 (go, store):** each probe uses a fresh user. A 20:00 Asia/Taipei reminder is not claimed at 19:59:59 local, is claimed at 20:59:59 local, and is not claimed at 21:00:00 local. A 23:30 Europe/London reminder is claimed at 23:59 and not at 00:10 the next day.
- **AC-11 (go, store):** a 02:30 America/New_York reminder is claimed at 2027-03-14T07:00:00Z, with `reminder_sent_on` set to 2027-03-14. A 02:00 America/New_York reminder (a fresh user) is not claimed at 2027-03-14T07:00:00Z.
- **AC-12 (go, store):** for a user with a reminder and 2 subscriptions, `ExportBackup` has `schemaVersion` 4, and its JSON contains neither "reminder" nor "endpoint". `RestoreBackup` of that export leaves the three columns and the subscription count unchanged.
- **AC-13 (go, store):** deleting the `users` row deletes that user's `push_subscriptions` rows.
- **AC-14 (go):** a `Sender` with `Client: NewClient()`, a fixed `Now` and a test key sends to an `httptest` server a POST with an empty body, `TTL: 3600`, `Urgency: normal` and `Authorization: vapid t=…, k=<public key>`. The JWT has `alg` ES256, `aud` equal to the server origin, `exp` equal to the fixed now plus 12h, and `sub` equal to the subject. Its `r||s` signature passes `ecdsa.Verify`. A 302 is returned as is, not followed.
- **AC-15 (go, fake store, fake `Send`, captured `slog` buffer):** `RunOnce` for one claimed user with six endpoints, where the fake `Send` answers 201, 404, 410, 429, 500 and `(0, context.DeadlineExceeded)`, deletes exactly the 404 and 410 rows for that user. When the fake claim returns an error, `RunOnce` sends nothing and logs one line. The captured log contains no endpoint URL.
- **AC-16 (go):** `config.Load` accepts all-empty VAPID values (push off), `mailto:` and `https:` subjects, and a pair from `push.GenerateVAPIDKeys`. It rejects one or two of the three values set, a mismatched public key, and the subject `admin@example.com`.
- **AC-17 (web-unit):** `reminderMode` returns:
  - `not-configured` whenever `configured` is false;
  - `ios-install` for iOS outside standalone, even when `hasPush` is false;
  - `unsupported` otherwise when there is no push;
  - `denied` for a denied permission;
  - `ready` in every other case.
- **AC-18 (web-unit):** `reminderBody("20:00","Europe/London",{endpoint,expirationTime:null,keys:{p256dh,auth}})` deep-equals `{time,timeZone,subscription:{endpoint,keys:{p256dh,auth}}}`, and with a fourth argument it also has `previousEndpoint`. `base64UrlBytes` decodes a fixed unpadded base64url vector of a 65-byte key that contains `-` and `_` to its known bytes. `sameKey(base64UrlBytes(k).buffer, k)` is true; `sameKey(null, k)` and `sameKey` with another key are false.
- **AC-19 (web-unit, offline-shell's `test/service-worker.test.ts` harness):** the harness gains a fake `self.registration.showNotification`, `clients.matchAll` and `clients.openWindow`, a fake WindowClient with `url`, `focus` and `navigate`, and events whose `waitUntil` promise the test awaits.
  - a `push` with data "secret entry" passes `waitUntil` the promise of `showNotification("Daybook", {body: "A moment to write today's entry.", icon: "/icon-192.png", tag: "daily-reminder"})`;
  - `notificationclick` calls `event.notification.close()` and passes its focus or open promise to `waitUntil`;
  - with no window it calls `openWindow("/journal")`;
  - with a window on `/journal/2026-11-05` it calls `focus()` on it and never `navigate`;
  - with only a window on `/settings` it calls `openWindow("/journal")` and never `navigate`;
  - neither handler calls the fake `fetch`;
  - offline-shell's AC-4 `activate` assertion is rewritten to keep `daybook-static-v2` and `other-cache` and delete `daybook-static-v1`.
- **AC-20 (web-unit):** `test/docs.test.ts` also requires "/api/reminder", "VAPID" and "push_subscriptions" in `docs/CODEBASE.md`.
- **AC-21 (e2e, `page.route` on `/api/reminder`):** the test calls `context.grantPermissions(["notifications"])` before visiting `/settings`. "Daily reminder" appears after "Life in weeks".
  - With `publicKey` null, it shows "Reminders aren't set up on this server yet." and no "Remind me to write" checkbox.
  - A 500 shows "Retry reminder".
  - A retry that returns a key shows an unticked checkbox and a "Reminder time" input with the value 20:00, and the "Notifications are blocked" text is absent.
- **AC-22 (manual; "not run" without an HTTPS `DAYBOOK_ORIGIN`):** in the Android Chrome installed app, save a time 2 minutes ahead. One notification with the fixed text arrives inside the window, and tapping it opens `/journal/{today}`. The next day, if the entry is written before the time, no notification arrives.
- **AC-23 (manual; "not run" without a device):** on iOS 16.4 or later, a Safari tab shows the `ios-install` hint. The Home Screen app, after signing in, subscribes and shows the empty push. This settles Open question 5.
- **AC-24 (manual):** sign out with reminders on. psql shows that device's row deleted right away.
- **AC-25 (go, store, two users):** A has 5 endpoints including P. `SaveReminder(A)` with a new endpoint and `previousEndpoint` P succeeds, leaves 5 rows, and P is gone. `SaveReminder(B)` with `previousEndpoint` set to one of A's endpoints leaves A's row in place.
- **AC-26 (go, store):** A is claimed at 20:05 local. `SaveReminder(A)` with 20:30 is not claimed at 20:35 local. `ClearReminder(A)` and then `SaveReminder(A)` with 20:40 is not claimed at 20:45 local. `reminder_sent_on` is unchanged throughout.
- **AC-27 (go, store, committed on purpose):** this test departs from the rollback pattern. It commits one due user on the pool, runs two `ClaimDueReminders(now)` calls at once on separate pool connections (two goroutines released by a barrier), and asserts that exactly one returns the user. `t.Cleanup` deletes the user.
- **AC-28 (go, auth, database):** for each of password change, password reset and email-change confirmation, the user's `push_subscriptions` rows are deleted and `reminder_time` and the zone are kept. Another user's rows are untouched.
- **AC-29 (go, route, fake store):** a valid `PUT` passes the store the context user id and the parsed time, zone, endpoint and `previousEndpoint`, and returns 200 with the shape and `thisDevice` true.
- **AC-30 (go, route and store):** `POST /api/reminder/device` returns `thisDevice` true for the user's own endpoint and false for another user's endpoint, and changes nothing. `DELETE /api/reminder/device` deletes only the caller's row for that endpoint, keeps the time and zone, and returns `thisDevice` false. A body with an extra key is 400 "Invalid reminder."
- **AC-31 (go):** `Scheduler.Run` with a test tick channel calls `RunOnce` once per tick, not before the first tick, and returns when `ctx` is cancelled.
- **AC-32 (web-unit):** a table test of `reminderCardState` covers each `note` (1 to 4) and null, including that rule 1 wins over rules 2 and 3, `ticked` false when `devices` is 0 or `thisDevice` is false even with a local subscription, `zoneNote` present and absent, and `summary`. `saveAction` returns `save` for ticked, `turn-off` for true→false and `none` for false→false.
- **AC-33 (web-unit, injected fakes):** `saveReminder`:
  - with permission `denied`, or `requestPermission` resolving `denied`, sets "Notifications are blocked for Daybook." and makes no request;
  - with a matching key, reuses the subscription and never calls `subscribe`;
  - with a different key, unsubscribes, then subscribes, and sends the old endpoint as `previousEndpoint`;
  - when `subscribe` rejects, sets "This browser could not turn on reminders." and sends no PUT;
  - when PUT rejects with `Error("Too many devices…")`, sets that message as `error`, unsubscribes the subscription it created and, after a key change, sends `DELETE /api/reminder/device` for the old endpoint; with a `TypeError` it sets "Could not save the reminder.";
  - on success, sets "Reminder saved." and returns the response.
- **AC-34 (web-unit, injected fakes):** `turnOffReminder` sends DELETE before calling `unsubscribe`. When DELETE rejects, it sets the error status and never calls `unsubscribe`. On success it sets "Reminder turned off."
- **AC-35 (web-unit):** `forgetThisDevice` with an `unsubscribe` that never resolves resolves within its timeout (fake timers); with a rejecting DELETE it still calls `unsubscribe` and resolves. A source read of `app-shell.tsx` shows `signOut` awaiting `forgetThisDevice` after the draft confirm and before `signOutDevice`.
- **AC-36 (e2e, `page.route` and `addInitScript`):** with the route returning the reminder on for 2 devices at 20:00 Europe/London:
  - `Notification.permission` stubbed to `denied` shows the denied text, "Reminders are on for 2 device(s) at 20:00 in Europe/London." and "Turn off reminders"; clicking it sends `DELETE /api/reminder` and shows "Reminder turned off.";
  - `window.PushManager` removed shows "This browser can't show reminders." and the same off button;
  - an iPhone `navigator.userAgent` shows the `ios-install` text.

## Alternatives considered

- **Data-first.** It adds a separate `push_reminders` table, two more routes, failure counters, a DNS check for private IPs, a subscribe limiter, and webpush-go with golang-jwt. That doubles the diff for state nobody asked for. We kept its Postgres zone check, `VAPID_SUBJECT`, the cap lock, the zone hint and the round-trip test.
- **User-first.** It needs four routes, webpush-go, a reconcile effect in AppShell, and a `pushsubscriptionchange` POST that only Firefox fires. Its `local_time + 60 min` window also wraps at midnight. We kept its not-configured state and its key-length checks.
- **Reminder fields on `PUT /api/settings`.** These break the strict two-to-three-key contract and backup `Parse`. A restore would also switch reminders on for a device that has no subscription.
- **A fixed encrypted payload.** It needs RFC 8291 code for no gain, and an empty body is the stronger guarantee that no entry text leaves the server. It stays only as the iOS fallback.
- **An advisory lock or leader election.** Not needed, because the atomic claim is already safe across instances.
- **Endpoint in a GET query string for `thisDevice`.** Rejected: it would put the capability URL in access logs. The POST lookup keeps it in the body.

## Open questions

1. **Default reminder time?** Default: 20:00 local.
2. **Notification wording?** Default: "Daybook" / "A moment to write today's entry."
3. **On by default?** Default: no. NULL means off, and off is the recommendation, partly because the push service learns which days had no entry by the reminder time.
4. **Send window, and what happens when a save lands inside it?** Default: a 60-minute window, and a save inside it sends within a minute.
5. **Does Apple deliver a payload-less push to an iOS 16.4+ Home Screen app?** Default: ship the empty push and store no `p256dh` or `auth`. If AC-23 fails, add nullable key columns in a later migration, store the keys PUT already validates, and add stdlib RFC 8291 `aes128gcm` (`crypto/ecdh`, `crypto/hkdf`, `crypto/aes`) with the fixed payload `{}`, tested against the RFC 8291 Appendix A vector. Each iOS device saves once more. **Status (2026-11-06):** the empty push was delivered and its click opened today's `/journal` on Android Chrome over HTTPS. iOS is still unverified.
6. **What if push must ship before offline-shell?** Default: push waits. If the order is forced, push creates `public/sw.js` with its two listeners only (no fetch handler) and adds offline-shell's `service-worker.tsx` registration. Offline-shell then extends those files rather than replacing them. Sign-out then calls `forgetThisDevice` before today's `fetch("/api/auth/sign-out")`.
7. **Should a password change or reset drop other devices' subscriptions?** Default: yes, together with email-change confirmation, in the same transaction that revokes sessions. The reminder time is kept, and each device saves again.
8. **Push hosts outside the allowlist?** Default: reject them, and add a host when a real browser reports one.
9. **A traveller's stored zone?** Default: it updates only on Save, and the card shows the hint.
10. **Is off per device or per account?** Default: per account, with one switch. `DELETE /api/reminder/device` exists for sign-out and is not exposed as a per-device switch.
11. **Save with the box unticked on a device that was never added?** Default: Save is disabled, so it can never turn reminders off elsewhere.
12. **Should a 403 from the push service delete the row?** Default: no, because a 403 can also come from a temporary server misconfiguration. After a key change the operator runs `DELETE FROM push_subscriptions`.
13. **A reminder time whose whole window falls in a DST gap?** Default: skipped that day and documented, rather than widening the window.
14. **Clicking a notification while a window is open on another page?** Default: open a new `/journal` window rather than navigate the existing one, so no edit is interrupted.

## Verification and documentation

**Commands**
1. Run `docker info` first. If it fails, report the Go and sqlc checks as blocked, not passed (workflow lesson).
2. `npm test`.
3. `bash scripts/test-api.sh`. No database test may be skipped.
4. `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`.
5. `npm --prefix apps/web run build`.
6. One manual `migrate down 1` followed by `up`, using `migrate/migrate:v4.20.1` against a disposable database.

AC-22 to AC-24 need real devices and an HTTPS origin. Report them as "not run" until they have been run.

**`docs/CODEBASE.md` edits in the same change**
- **:7.** Users can set a daily reminder.
- **:9.** The three `VAPID_*` keys in `deploy/.env.example`, the `vapid-keys` command, and that changing the keys needs `DELETE FROM push_subscriptions` and a re-save on each device.
- **:11.** The "Daily reminder" card, and that sign-out deletes this device's subscription and unsubscribes it, capped at 2 s.
- **:15.** Extend offline-shell's worker sentence with:
  - the push and click listeners, with an empty push and fixed text, and a click that focuses an open journal window or opens a new one;
  - Web Push needs HTTPS or localhost, like install;
  - on iOS, push works only in the Home Screen app on 16.4 or later, after signing in there.
- **:17.** `main.go` starts the `internal/push` scheduler when VAPID is set. `ClaimDueReminders` is the only cross-tenant statement. After bumping the postgres image, run the stored-zone check query from this spec.
- **:21.** Migration 000008 adds the reminder columns and `push_subscriptions` (endpoint and owner only).
- **:25.** Subscriptions cascade on account deletion, and each user has a 5-device cap. Password changes, resets and email-change confirmations delete all of the user's subscriptions along with the sessions. The claim is safe across several instances, while the account limiter stays process-local.
- **:31.** `GET`, `PUT` and `DELETE /api/reminder` and `POST` and `DELETE /api/reminder/device`, with their shapes.
- **:35.** Reminders and subscriptions are excluded from the per-account export and untouched by restore; the backup schema stays v4. Full `pg_dump` backups include the endpoints and reminder columns. Keep the `deploy/.env` VAPID keys with the backups, or run `DELETE FROM push_subscriptions` after restoring a dump onto a stack with other keys.
- **:39.** Push delivery is checked manually.
