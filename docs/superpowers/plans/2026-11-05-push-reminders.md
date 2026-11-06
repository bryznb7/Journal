# Daily Push Reminders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an opt-in daily journaling reminder. It is one per account, off by default, and set from a "Daily reminder" card in Settings. The server sends an empty Web Push to each of the user's registered devices once per local day, inside a 60-minute window after the chosen time, and only while today's entry is still blank. The worker shows fixed text, and a click focuses an open journal window or opens `/journal`.

**Architecture:**
- **Database.** Migration `000008_add_push_reminders` adds three nullable `app_settings` columns (`reminder_time`, `reminder_time_zone`, `reminder_sent_on`) with a pair CHECK, and a `push_subscriptions(endpoint PK, user_id, created_at)` table. Queries go in `db/queries/reminders.sql`. `ClaimDueReminders` is one atomic cross-tenant `UPDATE … RETURNING user_id` that makes delivery at most once.
- **Go domain packages.** `internal/reminder` parses the PUT body. `internal/push` holds the hand-written VAPID ES256 sender (stdlib only), key generation and parsing, and the one-minute `Scheduler`. `readmodels.TimeZone` is a new export shared with `ParseOnThisDay`.
- **Store and HTTP.** `internal/postgres/reminders.go` holds the tenant-scoped store. `SaveReminder` runs in one transaction under `LockBackupUser`, with the 5-device cap. `internal/httpapi/push_routes.go` adds `GET`/`PUT`/`DELETE /api/reminder` and `POST`/`DELETE /api/reminder/device`. The auth revocation transactions also delete the user's subscriptions.
- **Process and config.** `cmd/api/main.go` gains a `vapid-keys` subcommand and starts the scheduler when the three `VAPID_*` values are set.
- **Web.** `lib/push.ts` holds the pure helpers and the injected click orchestration. `features/settings/reminder-card.tsx` is the card. `public/sw.js` gains `push` and `notificationclick` listeners and bumps `CACHE` to `daybook-static-v2`. `app-shell.tsx` sign-out awaits `forgetThisDevice()`.

**Tech Stack:**
- Go 1.27.1, pgx v5.11.0 and sqlc 1.31.1 (Docker only), with stdlib `crypto/ecdsa`, `crypto/sha256`, `encoding/base64` and `net/http`.
- PostgreSQL 18, with `AT TIME ZONE` and `pg_timezone_names`.
- Next.js 16.3.3 App Router, React 19.3, TypeScript 5.9, and the browser Push, Notification and Service Worker APIs.
- node:test via `tsx`, with `node:vm` for the worker. Playwright 1.63 against the Compose stack.
- No new Go module and no new npm package.

**Spec:** `docs/superpowers/specs/2026-11-05-push-reminders-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- **Precondition: offline-shell must already be merged. Task 0 enforces this.** Task 13 needs `apps/web/public/sw.js` and the `loadWorker` harness in `apps/web/test/service-worker.test.ts` (offline-shell Task 5). Task 15 needs `signOutDevice` in `apps/web/lib/drafts.ts` (offline-shell Task 2) and `signOutNow` in `app-shell.tsx` (offline-shell Task 8). The card relies on the registration in `apps/web/components/service-worker.tsx` (offline-shell Task 6).
  - None of these exists on `main` or on `feature/pwa-polish` today. They come only from `docs/superpowers/plans/2026-11-05-offline-shell.md`. This plan does not author them: Task 0 brings them in by merging the finished offline-shell branch, or stops.
  - Spec Open question 6 defaults to "push waits", so the whole feature ships after offline-shell. Do not write a stand-in `sw.js`, harness or `signOutDevice` here.
- Work on the current feature branch. Commit each task once its tests are green. Never push, and never touch live data without asking.
- Read `docs/CODEBASE.md`, `apps/web/AGENTS.md` and the spec before starting. Source and tests win over docs.
- Go and sqlc run only in Docker, from Git Bash at the repository root:
  - Go tests against a disposable PostgreSQL: `PKG=./internal/<pkg>/... bash scripts/test-api.sh [-run TestName]`. The script fails if any database test skips.
  - Generate: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`.
  - Drift check: the same command with `diff`.
  - Run `docker info` first. If it fails, report Go and sqlc as blocked, not passed (workflow lesson).
- Web unit tests: one file is `cd apps/web && npx tsx --test test/<file>.test.ts`; the package is `npm --prefix apps/web test`; everything is `npm test`.
- **No new dependency.** `git diff main -- apps/api/go.mod apps/api/go.sum apps/web/package.json` stays empty. Only the empty push is built: no RFC 8291 encryption and no webpush-go.
- **Tenant scoping.**
  - Every new query is keyed on `user_id = $1`, except `ClaimDueReminders`, which is the only cross-tenant statement and returns only `user_id`.
  - Writes after a claim are keyed on the claimed `user_id` plus the endpoint.
  - The user id comes only from `auth.UserID`.
  - Every store method gets a two-user test.
- **Privacy.**
  - The push body is always empty.
  - Endpoints are never logged, never returned by the API (GET returns only `devices` and `thisDevice`), and never put in a URL.
  - The scheduler logs only `user_id` and status. A `*url.Error` from the HTTP client contains the endpoint, so `Send` must unwrap it before returning.
  - The claim never selects `content`.
- **Backup.** `schemaVersion` stays 4. `GetSettings`, `UpdateSettings`, `RestoreSettings` and `backup.Parse` stay byte-for-byte unchanged. `PUT /api/settings` stays strict.
- **Limits.**
  - An endpoint is 1 to 1024 bytes.
  - A PUT body is at most 4096 bytes, and a device-route body at most 2048 bytes.
  - There are at most 5 subscriptions per user, checked under the `users` row lock.
  - The send window is `local::time >= reminder_time AND local::time - reminder_time < interval '1 hour'`, so it never wraps past midnight.
  - The client has a 10 s timeout and never follows redirects. Only the allowlisted HTTPS push hosts on the default port are accepted.
- **Copy is verbatim from the spec:**
  - Card: "Daily reminder"; "One nudge a day to write, sent only when today's entry is still empty. Your browser's push service can tell which days a reminder was sent."; "Loading reminder…"; "Could not load the reminder."; "Retry reminder"; "Reminders aren't set up on this server yet."; "This browser can't show reminders."; "Add Daybook to your Home Screen (iOS 16.4 or later), open it from there and sign in, then turn reminders on."; "Notifications are blocked for Daybook. Allow them in this browser's site settings, then reload this page."; "Reminders are on for {devices} device(s) at {time} in {timeZone}."; "Turn off reminders"; "Remind me to write"; "Reminder time"; "Save reminder"; "Sent at this time in {zone}. Never includes what you wrote."
  - Notes: the four `reminderCardState` notes, and "Save to switch to {deviceZone}."
  - Status: "Notifications are blocked for Daybook."; "This browser could not turn on reminders."; "Could not save the reminder."; "Reminder saved."; "Could not turn the reminder off."; "Reminder turned off."
  - API: "Invalid reminder."; "Invalid time zone."; "This push service is not supported."; "Too many devices. Turn reminders off, then on again on the devices you use."; "Reminders are not set up on this server."
  - Worker: "Daybook" / "A moment to write today's entry."
- **Accessibility and layout.** The card uses native controls with visible labels and reuses `.settings-card`, `.type-form`, `.install-hint`, `role="status"` and `role="alert"`. Outcomes go through `setStatus` (`#status`, `aria-live="polite"`). No new CSS. There is no horizontal scroll at 360 px.
- **Database tests.** Follow `internal/postgres/store_test.go`: a `pool.Begin` transaction rolled back in `t.Cleanup`, `NewStore(tx)` and `newTestUser`. Assert only on the test's own user ids, because the claim is cross-tenant. AC-27 alone commits, following `TestConcurrentRestoresCommitOneWholeDocument` (`backup_test.go:103`).

## Review Focus

1. `ClaimDueReminders`: atomic, at most once, with the window, DST and blank-entry rules, and no `content` (AC-9 to AC-11, AC-26, AC-27).
2. Tenant scoping: every write keyed on `user_id = $1`; `previousEndpoint` and the device DELETE never touch another user's row (AC-5, AC-6, AC-8, AC-25, AC-30).
3. No endpoint in logs or errors: `Send` unwraps `*url.Error`, and the scheduler logs only user id and status (AC-14, AC-15).
4. Session revocation deletes subscriptions in the same transaction (AC-28).
5. The client never leaves an orphaned local subscription or a dead server row on failure (AC-33 to AC-35).

## Acceptance coverage

Every spec AC (AC-1 to AC-36) has a covering task:

- Task 1: AC-1 (constraint), AC-13. Task 3: AC-2. Task 4: AC-14. Task 5: AC-15, AC-31. Task 6: AC-16.
- Task 7: AC-1 (store), AC-5 to AC-12, AC-25 to AC-27, AC-30 (store). Task 8: AC-28. Task 9: AC-3, AC-4, AC-29, AC-30 (route).
- Task 11: AC-17, AC-18, AC-32. Task 12: AC-33, AC-34, AC-35 (helper). Task 13: AC-19. Task 15: AC-35 (source read). Task 16: AC-21, AC-36.
- Final Task: AC-20 (docs test), and the manual checks AC-22, AC-23, AC-24.

---

### Task 0: Bring in offline-shell (gate)

**Files:** none authored here. The merge brings in offline-shell's `apps/web/public/sw.js`, `apps/web/components/service-worker.tsx`, `apps/web/test/service-worker.test.ts`, `apps/web/lib/drafts.ts` and its `app-shell.tsx` changes.

**Covers:** none. Tasks 13 and 15 depend on it.

**Difficulty:** easy

- [x] **Check:** `git ls-files apps/web/public/sw.js apps/web/components/service-worker.tsx apps/web/test/service-worker.test.ts` lists all three. `git grep -n "export .*signOutDevice" apps/web/lib/drafts.ts`, `git grep -n "loadWorker" apps/web/test/service-worker.test.ts` and `git grep -n "const signOutNow" apps/web/components/app-shell.tsx` each print a line. If all pass, skip to Task 1.
- [x] **Otherwise merge:** if a branch carries the finished offline-shell work (`git branch --list "feature/offline-shell*"`, or ask the user which one) and its tip passes `npm test`, run `git merge --no-ff <that branch>` into the current branch, then repeat the check.
- [x] **Otherwise stop.** Report "push reminders waits for offline-shell (spec Open question 6)" and tell the user to run daybook-feature with `{plan: "docs/superpowers/plans/2026-11-05-offline-shell.md"}` first. Do not start Task 1.
- [x] **Run it and see it pass:** the check passes and `npm test` is green, including offline-shell's `service-worker.test.ts` and its `signOutDevice` test (its AC-37).

### Task 1: Migration 000008

**Files:**
- Create: `apps/api/db/migrations/000008_add_push_reminders.up.sql`
- Create: `apps/api/db/migrations/000008_add_push_reminders.down.sql`
- Create: `apps/api/internal/postgres/reminders_test.go`

**Covers:** AC-1 (the constraint half), AC-13

**Difficulty:** hard (a migration on existing rows)

- [x] **Write the failing tests** in `reminders_test.go`, using the rollback pattern:
  - `TestReminderMigrationPairConstraint` (AC-1). For a `newTestUser`, raw `SELECT reminder_time, reminder_time_zone, reminder_sent_on FROM app_settings WHERE user_id = $1` gives three NULLs. Then, inside a nested `tx.Begin(ctx)` (a pgx savepoint, so the outer transaction stays usable), `UPDATE app_settings SET reminder_time = '20:00' WHERE user_id = $1` fails with a `*pgconn.PgError` whose `ConstraintName == "app_settings_reminder_pair"`.
  - `TestPushSubscriptionsCascadeOnUserDelete` (AC-13). Insert two `push_subscriptions` rows for user A and one for B, then `DELETE FROM users WHERE id = A`. A's count is 0 and B's is 1.
- [x] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'TestReminderMigration|TestPushSubscriptionsCascade'`. It fails because the columns and the table do not exist.
- [x] **Implement:**
  - The up migration is the SQL in the spec's Data model, verbatim: three `ADD COLUMN`s, the `app_settings_reminder_pair` CHECK, `push_subscriptions` with `endpoint text PRIMARY KEY CHECK (length(endpoint) <= 1024)`, `user_id … REFERENCES users(id) ON DELETE CASCADE`, `created_at`, and `push_subscriptions_user_id_idx`.
  - The down migration runs `DROP TABLE push_subscriptions;` and then `ALTER TABLE app_settings DROP CONSTRAINT app_settings_reminder_pair, DROP COLUMN reminder_sent_on, DROP COLUMN reminder_time_zone, DROP COLUMN reminder_time;`.
  - No existing row changes, because NULL means off. The registration `INSERT` (`auth/routes.go:190`) stays as it is.
- [x] **Run it and see it pass:** run the same command, then `PKG=./internal/postgres/... bash scripts/test-api.sh`. The existing settings and backup tests must stay green, which proves the explicit column lists are untouched.

### Task 2: sqlc queries and generated code

**Files:**
- Create: `apps/api/db/queries/reminders.sql`
- Generated: `apps/api/internal/postgres/gen/reminders.sql.go`, and `gen/models.go` (the new `AppSetting` fields and `PushSubscription`)

**Covers:** none directly. AC-1, AC-5 to AC-11, AC-25 to AC-27 and AC-30 exercise these queries in Task 7.

**Difficulty:** hard (the cross-tenant claim, time zones)

- [x] **Write the failing check:** add `reminders.sql` before generating.
- [x] **Run it and see it fail:** `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`. It reports drift, because `gen/reminders.sql.go` is missing.
- [x] **Implement** the queries in `reminders.sql`. Every query except the claim is keyed on `user_id = $1`. `UpdateSettings` already mixes `$n` with `sqlc.arg`, so that mix is accepted.
  - `GetReminder :one`: `SELECT s.reminder_time, s.reminder_time_zone, (SELECT count(*) FROM push_subscriptions p WHERE p.user_id = $1) AS devices, EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = $1 AND p.endpoint = sqlc.narg(endpoint)) AS this_device FROM app_settings s WHERE s.user_id = $1;`. A NULL endpoint compares to NULL, so `this_device` is false.
  - `SetReminder :execrows`: `UPDATE app_settings SET reminder_time = sqlc.arg(reminder_time)::time, reminder_time_zone = sqlc.arg(reminder_time_zone)::text WHERE user_id = $1 AND EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = sqlc.arg(reminder_time_zone)::text);`. It never touches `reminder_sent_on`. The view is schema-qualified because sqlc 1.31.1 rejects the bare name (`relation "pg_timezone_names" does not exist`).
  - `ClearReminder :exec`: sets `reminder_time` and `reminder_time_zone` to NULL. It never touches `reminder_sent_on`.
  - `DeleteUserPushSubscriptions :exec`, `CountOtherPushSubscriptions :one` (`WHERE user_id = $1 AND endpoint <> $2`), `ListPushEndpoints :many` (`SELECT endpoint … WHERE user_id = $1 ORDER BY created_at, endpoint`) and `DeletePushSubscription :exec` (`WHERE user_id = $1 AND endpoint = $2`).
  - `UpsertPushSubscription :exec`: `INSERT INTO push_subscriptions (endpoint, user_id) VALUES ($2, $1) ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id;`. The ownership move is deliberate.
  - `ClaimDueReminders :many`. Write `local` out each time as `(sqlc.arg(now)::timestamptz AT TIME ZONE s.reminder_time_zone)`; sqlc makes the repeats one parameter. Copy the `btrim` character list exactly from `journal.sql:14-20`.
    ```sql
    UPDATE app_settings s
    SET reminder_sent_on = (local)::date
    WHERE s.reminder_time IS NOT NULL
      AND (local)::time >= s.reminder_time
      AND (local)::time - s.reminder_time < interval '1 hour'
      AND s.reminder_sent_on IS DISTINCT FROM (local)::date
      AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = s.user_id)
      AND NOT EXISTS (SELECT 1 FROM daily_entries e WHERE e.user_id = s.user_id AND e.date = (local)::date
                      AND btrim(e.content, E'\t\n\v\f\r ' || chr(160) || … || chr(65279)) <> '')
    RETURNING s.user_id;
    ```
  - Then run `generate`.
- [x] **Run it and see it pass:** run `diff` again (no output), then `PKG=./internal/postgres/... bash scripts/test-api.sh`. Vet and the build pass.

### Task 3: `readmodels.TimeZone` and `reminder.Parse`

**Files:**
- Modify: `apps/api/internal/readmodels/readmodels.go` (around `location` at `:408` and `ParseOnThisDay` at `:131-151`)
- Modify: `apps/api/internal/readmodels/readmodels_test.go`
- Modify: `apps/api/internal/postgres/store.go` (add the `ReminderInput` type next to `SettingsUpdate`)
- Create: `apps/api/internal/reminder/reminder.go`
- Create: `apps/api/internal/reminder/reminder_test.go`

**Covers:** AC-2

**Difficulty:** medium

- [x] **Write the failing tests:**
  - `readmodels_test.go`: `TestTimeZoneRule` checks that `TimeZone("UTC")` and `TimeZone("Asia/Taipei")` succeed, and that `""`, `CET`, `Local`, `Nowhere/Zone` and a 101-byte name return `ErrInvalidTimeZone`. The existing `ParseOnThisDay` tests stay green.
  - `reminder_test.go`: `TestParseAcceptsSpecExamples` and `TestParseRejects`. These are table tests over the exact inputs in AC-2, built from a valid base object (the PUT example with a 65-byte `p256dh` and a 16-byte `auth`, base64url-encoded without padding):
    - It accepts the PUT example, the example without `previousEndpoint`, `https://web.push.apple.com/x` and `https://wns2-par02p.notify.windows.com/w/?token=x`. It checks the returned `postgres.ReminderInput`: `Time`, `TimeZone`, `Endpoint`, and `PreviousEndpoint` nil or set.
    - `ErrInvalidReminder` for: an extra top-level key, `subscription.expirationTime`, a missing `keys.auth`, `previousEndpoint` `5`, a 1025-byte `previousEndpoint`, the times `8:00`, `24:00` and `20:00:00`, a 64-byte `p256dh`, and a 15-byte `auth`.
    - `ErrInvalidTimeZone` for `""`, `CET`, `Local` and `Nowhere/Zone`.
    - `ErrUnsupportedPushService` for `http://fcm.googleapis.com/x`, `https://u@fcm.googleapis.com/x`, `https://fcm.googleapis.com:8443/x` and `https://push.apple.com.evil.example/x`.
    - Use `errors.Is`, and check that each error's message is the spec's text.
- [x] **Run it and see it fail:** `PKG=./internal/readmodels/... bash scripts/test-api.sh -run TestTimeZoneRule`, then `PKG=./internal/reminder/... bash scripts/test-api.sh`.
- [x] **Implement:**
  - `readmodels.TimeZone(value string) (*time.Location, error)` is `location(value)` plus `value != "UTC" && !strings.Contains(value, "/")` → `ErrInvalidTimeZone`. `ParseOnThisDay` calls it in place of its two checks.
  - In `postgres/store.go`: `type ReminderInput struct { Time, TimeZone, Endpoint string; PreviousEndpoint *string }`.
  - `reminder.go`, in the `settings.ParseUpdate` style (exact key sets via `map[string]json.RawMessage` at every level, and `json.Unmarshal` into strings):
    - `ErrInvalidReminder = errors.New("Invalid reminder.")`, `ErrInvalidTimeZone = readmodels.ErrInvalidTimeZone` (the same message), and `ErrUnsupportedPushService = errors.New("This push service is not supported.")`.
    - `Parse(object map[string]json.RawMessage) (postgres.ReminderInput, error)`:
      - The top-level keys are exactly `time`, `timeZone` and `subscription`, plus an optional `previousEndpoint`. `subscription` is exactly `{endpoint, keys}`, and `keys` is exactly `{p256dh, auth}`.
      - `time` must round-trip: `t, err := time.Parse("15:04", v); err == nil && t.Format("15:04") == v`.
      - `p256dh` and `auth` must `base64.RawURLEncoding.DecodeString` to exactly 65 and 16 bytes.
      - `previousEndpoint` must be a string of 1 to 1024 bytes.
      - The zone goes through `readmodels.TimeZone`.
      - The endpoint is 1 to 1024 bytes, then `pushEndpoint(endpoint)`.
    - `ParseDevice(object) (string, error)`: exactly `{endpoint}`, a string of 1 to 1024 bytes, else `ErrInvalidReminder`. It has no host check, because sign-out may send a stale endpoint.
    - `pushEndpoint(raw)`: `url.Parse` must give `Scheme == "https"`, `User == nil` and `Port() == ""`, and the host must be `fcm.googleapis.com`, `updates.push.services.mozilla.com` or `web.push.apple.com`, or end with `.push.apple.com` or `.notify.windows.com`. Otherwise it returns `ErrUnsupportedPushService`.
    - Check the order so that each AC-2 input gets its listed error: shape, then time, then keys, then zone, then endpoint.
- [x] **Run it and see it pass:** run the same commands, then `PKG=./internal/... bash scripts/test-api.sh -run 'TestParse|TestTimeZone|OnThisDay'`.

### Task 4: VAPID sender and key helpers (`internal/push/push.go`)

**Files:**
- Create: `apps/api/internal/push/push.go`
- Create: `apps/api/internal/push/push_test.go`

**Covers:** AC-14

**Difficulty:** medium

- [x] **Write the failing tests** in `push_test.go`:
  - `TestSenderPostsEmptyVAPIDRequest` (AC-14):
    - Create a key pair with `GenerateVAPIDKeys(rand.Reader)` and parse it with `ParseKeys`.
    - Point an `httptest.NewServer` at a handler that records the request and answers 201.
    - Build `Sender{Client: NewClient(), Now: fixed 2026-11-05T12:00:00Z, PublicKey, Subject: "mailto:ops@example.test", Key}` and call `Send(ctx, server.URL+"/push/abc")`.
    - The result is `(201, nil)`. The request is a POST with an empty body and `ContentLength` 0, `TTL: 3600` and `Urgency: normal`. `Authorization` matches `^vapid t=([^,]+), k=(.+)$`, and `k` equals `PublicKey`.
    - Split the JWT. The header decodes to `{"typ":"JWT","alg":"ES256"}`. The claims have `aud == server.URL` (scheme://host with no path), `exp == fixed.Add(12*time.Hour).Unix()` and `sub` equal to the subject. The signature is 64 bytes, and `ecdsa.Verify(&key.PublicKey, sha256(header+"."+claims), r, s)` is true.
  - `TestSenderDoesNotFollowRedirects`: the server answers 302 with `Location: /elsewhere` and counts hits. The result is `(302, nil)`, with one hit.
  - `TestSendErrorHidesEndpoint`: `Send` to a closed server's URL (start it, take the URL, then close it) returns an error whose `Error()` does not contain that URL. This is the privacy constraint.
  - `TestParseKeysRejectsMismatch`: two generated pairs; `ParseKeys(pub1, priv2)` errors. Also `ParseKeys` rejects a 31-byte private key and a 64-byte public key.
- [x] **Run it and see it fail:** `PKG=./internal/push/... bash scripts/test-api.sh`.
- [x] **Implement** with stdlib only:
  - `GenerateVAPIDKeys(random io.Reader) (public, private string, err error)`: `ecdsa.GenerateKey(elliptic.P256(), random)`. The public key is `key.PublicKey.Bytes()` (65 bytes) and the private key is `key.Bytes()` (32 bytes), both `base64.RawURLEncoding`.
  - `ParseKeys(public, private string) (*ecdsa.PrivateKey, error)`: decode both. `ecdsa.ParseRawPrivateKey(elliptic.P256(), priv)`. Then `ecdsa.ParseUncompressedPublicKey(elliptic.P256(), pub)` must succeed, and `bytes.Equal(key.PublicKey.Bytes(), pub)` must hold.
  - `NewClient()` is `&http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}`.
  - `Sender.Send(ctx, endpoint)`:
    - Build the JWT: `b64(header) + "." + b64(claims)`. Sign with `ecdsa.Sign(rand.Reader, s.Key, sha256(...))`, then `r.FillBytes(sig[:32])` and `s.FillBytes(sig[32:])`.
    - Call `http.NewRequestWithContext(ctx, "POST", endpoint, nil)` and set the three headers.
    - On a `Client.Do` error, `var urlError *url.Error; if errors.As(err, &urlError) { err = urlError.Err }` and return `0, err`.
    - Close the body and return `resp.StatusCode`.
    - It does no scheme check, so tests can use `httptest` over HTTP.
- [x] **Run it and see it pass:** run the same command.

### Task 5: Scheduler (`internal/push/scheduler.go`)

**Files:**
- Create: `apps/api/internal/push/scheduler.go`
- Create: `apps/api/internal/push/scheduler_test.go`

**Covers:** AC-15, AC-31

**Difficulty:** medium

- [ ] **Write the failing tests:**
  - `TestRunOnceDeletesOnlyGoneEndpoints` (AC-15):
    - The fake `Store` claims `[]int64{7}` and lists six endpoints `https://fcm.googleapis.com/fcm/send/e1` to `e6`.
    - The fake `Send` answers, by endpoint, 201, 404, 410, 429, 500 and `(0, context.DeadlineExceeded)`.
    - The `Logger` is `slog.New(slog.NewJSONHandler(&buffer, nil))`.
    - Afterwards, `deleted == [{7,e2},{7,e3}]` and all six endpoints were sent. The buffer contains no `fcm.googleapis.com` and contains `"user_id":7`.
  - `TestRunOnceStopsWhenClaimFails`: the claim returns `errors.New("boom")`. Then `Send` is never called, and the buffer has exactly one line.
  - `TestRunCallsOncePerTick` (AC-31):
    - `ticks := make(chan time.Time)`. Start `go func() { scheduler.Run(ctx, ticks); close(done) }()`.
    - After a short wait (`runtime.Gosched` plus a 20 ms sleep), the claim count is 0.
    - Send two ticks; the count is 2 (read under a mutex or with `atomic.Int32`).
    - `cancel()`, then `<-done` within 1 s.
- [ ] **Run it and see it fail:** `PKG=./internal/push/... bash scripts/test-api.sh -run 'TestRunOnce|TestRunCalls'`.
- [ ] **Implement** the `Store` interface and the `Scheduler` struct exactly as in the spec's API contract.
  - `RunOnce(ctx)`:
    - `ids, err := s.Store.ClaimDueReminders(ctx, s.Now())`. On error, log `s.Logger.ErrorContext(ctx, "claim reminders", "error", err)` and return.
    - For each id, `ListPushEndpoints`. On error, log `"user_id", id` and continue.
    - Mark the loop over endpoints with the comment `// shortcut: sequential sends, switch to a bounded worker pool when a tick overruns a minute`. For each endpoint, `status, err := s.Send(ctx, endpoint)`:
      - 404 or 410: `DeletePushSubscription(ctx, id, endpoint)`, logging only the user id on error.
      - Any `err` or other non-2xx: `s.Logger.WarnContext(ctx, "push send", "user_id", id, "status", status)`. On error, add only `errors.Is(err, context.DeadlineExceeded)` as `"timeout"`. Never log `err` itself, the endpoint or the request.
  - `Run(ctx, ticks <-chan time.Time)`: `for { select { case <-ctx.Done(): return; case <-ticks: s.RunOnce(ctx) } }`. It does no run at start.
- [ ] **Run it and see it pass:** `PKG=./internal/push/... bash scripts/test-api.sh`.

### Task 6: VAPID configuration

**Files:**
- Modify: `apps/api/internal/config/config.go`
- Modify: `apps/api/internal/config/config_test.go`

**Covers:** AC-16

**Difficulty:** medium

- [x] **Write the failing test** `TestVAPIDConfig` in `config_test.go`. It reuses the `values` and `get` setup from `TestLocalAccountConfig`, with a pair from `push.GenerateVAPIDKeys(rand.Reader)`. It asserts:
  - all three VAPID values empty: no error, `VAPIDKey == nil` (push off);
  - all three set, with the subjects `mailto:ops@example.test` and `https://daybook.example`: no error, `VAPIDKey != nil`, and `VAPIDPublicKey` and `VAPIDSubject` echoed back;
  - an error for each one-of-three and two-of-three combination, for a public key from a second pair, and for the subject `admin@example.com`.
- [x] **Run it and see it fail:** `PKG=./internal/config/... bash scripts/test-api.sh`.
- [x] **Implement:**
  - `Config` gains `VAPIDPublicKey`, `VAPIDSubject string` and `VAPIDKey *ecdsa.PrivateKey`.
  - In `Load`, after the SMTP pair check, trim the three values.
    - If some but not all are set, return `errors.New("VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must all be set or all be empty")`.
    - When all are set:
      - `push.ParseKeys(public, private)`; on failure, `errors.New("VAPID_PRIVATE_KEY must match VAPID_PUBLIC_KEY (base64url P-256)")`.
      - The subject must `url.Parse` with `Scheme` `mailto` (non-empty `Opaque`) or `https` (non-empty `Host`).
  - `config` importing `push` is safe, because `push` imports no internal package.
- [x] **Run it and see it pass:** run the same command.

### Task 7: Reminder store (`internal/postgres/reminders.go`)

**Files:**
- Create: `apps/api/internal/postgres/reminders.go`
- Modify: `apps/api/internal/postgres/reminders_test.go`

**Covers:** AC-1 (store half), AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-11, AC-12, AC-25, AC-26, AC-27, AC-30 (store half)

**Difficulty:** hard (tenant scoping, time zones and DST, concurrency)

- [x] **Write the failing tests** in `reminders_test.go`. Add the helpers `save(t, store, user, time, zone, endpoint, previous *string)`, `claimed(ids []int64, user int64) bool` and `at(zone, "2006-01-02 15:04:05") time.Time`, which builds instants with `time.ParseInLocation`. Endpoints look like `https://fcm.googleapis.com/fcm/send/<test>-<n>`.
  - AC-1: a new user's `GetReminder(ctx, A, nil)` returns `Reminder{}`: nil time, nil zone, 0 devices and false.
  - AC-5: A saves 5 endpoints. A sixth returns `ErrTooManyDevices`, and A's count stays 5. Re-saving endpoint 3 succeeds. B, with 0 endpoints, can still save.
  - AC-6: A saves E, then B saves E. `count(*) WHERE endpoint = E` is 1, owned by B. `GetReminder(A,&E)` gives `{Devices:0, ThisDevice:false}` and `GetReminder(B,&E)` gives `{Devices:1, ThisDevice:true}`.
  - AC-7: A saves 20:00 Asia/Taipei with E1. Saving `Nowhere/Zone` with E2 returns `ErrInvalidTimeZone`. A's time, zone and devices (1, E1 only) are unchanged.
  - AC-8: A and B each save one endpoint. `ClearReminder(A)` makes A's time and zone nil and devices 0, and leaves B's untouched. `DeletePushSubscription(B, A's endpoint)` deletes nothing (A re-saved first).
  - AC-9: users A to E, saved as the AC lists. D's reminder is set with a raw `UPDATE`, so D has no subscription. Entries are seeded with `SaveDailyEntry` or a raw insert. The claim runs at `2026-11-05T12:05:00Z`, again at the same time, and then at `2026-11-06T12:05:00Z`, each asserting the AC's sets filtered to {A to E}. B's entry content is `"  \n　"`.
  - AC-10: four fresh users, one per probe:
    - 20:00 Asia/Taipei is not claimed at `19:59:59` local and is claimed at `20:59:59` local.
    - A third fresh user is not claimed at `21:00:00` local.
    - 23:30 Europe/London is claimed at `23:59`, and a fresh user is not claimed at `00:10` the next day.
  - AC-11: a 02:30 America/New_York user is claimed at `2027-03-14T07:00:00Z`, and raw `reminder_sent_on` is `2027-03-14`. A fresh 02:00 user is not claimed then.
  - AC-12: A saves a reminder with 2 endpoints. `ExportBackup` gives `SchemaVersion == 4`, and its `json.Marshal` contains neither `reminder` nor `endpoint`. `RestoreBackup(A, export)` leaves the raw three columns and the count (2) unchanged.
  - AC-25:
    - A has 5 endpoints, including P. `SaveReminder(A, {Endpoint: N, PreviousEndpoint: &P})` succeeds. The count is 5, P is gone and N is present.
    - `SaveReminder(B, {Endpoint: M, PreviousEndpoint: &A's Q})` leaves Q owned by A.
  - AC-26:
    - A is set to 20:00 Asia/Taipei and claimed at 20:05 local.
    - Save 20:30, claim at 20:35: not claimed.
    - `ClearReminder(A)`, then save 20:40, claim at 20:45: not claimed.
    - Raw `reminder_sent_on` stays the same date throughout.
  - AC-30 (store): after A saves E, `GetReminder(A,&E)` is true. `GetReminder(B,&E)` is false and changes no row. `DeletePushSubscription(A,E)` keeps A's time and zone and gives devices 0.
  - AC-27, as `TestConcurrentClaimsClaimOnce`. It commits on purpose:
    - Use `pool := testPool(t)`, `store := NewStore(pool)` and `user := newTestUser(t, pool)`, with `t.Cleanup` deleting the user.
    - Save a 20:00 Asia/Taipei reminder with one endpoint.
    - Start two goroutines that wait on a `start` channel and then call `ClaimDueReminders(ctx, 20:05 local)`. `close(start)`, then collect both results.
    - Exactly one result contains `user`.
- [x] **Run it and see it fail:** `PKG=./internal/postgres/... bash scripts/test-api.sh -run 'Reminder|Push|Claim'`. It fails because the methods do not exist.
- [x] **Implement** `reminders.go`:
  - `type Reminder struct { Time *string `json:"time"`; TimeZone *string `json:"timeZone"`; Devices int `json:"devices"`; ThisDevice bool `json:"thisDevice"` }`.
  - `ErrTooManyDevices = errors.New("Too many devices. Turn reminders off, then on again on the devices you use.")` and `ErrInvalidTimeZone = errors.New("Invalid time zone.")`.
  - Time conversion: `pgtype.Time{Microseconds: int64(h*60+m) * 60_000_000, Valid: true}` from the `15:04` string, and back with `time.Time{}.Add(time.Duration(us) * time.Microsecond).Format("15:04")`.
  - `GetReminder(ctx, userID, endpoint *string)`: `gen.New(s.db).GetReminder`, with a nil endpoint mapping to `pgtype.Text{}`.
  - `SaveReminder(ctx, userID, input ReminderInput) (Reminder, error)` uses the `RestoreBackup` transaction pattern (`backup.go:130-141`): `s.db.(transactionStarter)`, `Begin`, a deferred `Rollback`, then `queries := gen.New(tx)`. In order:
    1. `LockBackupUser`.
    2. If `PreviousEndpoint != nil && *PreviousEndpoint != Endpoint`, call `DeletePushSubscription(userID, previous)`.
    3. `CountOtherPushSubscriptions(userID, Endpoint) >= 5` returns `ErrTooManyDevices`.
    4. `UpsertPushSubscription`.
    5. `SetReminder`; 0 rows returns `ErrInvalidTimeZone`.
    6. Read back with `GetReminder(userID, &Endpoint)` inside the transaction, then `Commit`.
  - `ClearReminder(ctx, userID) error`: one transaction with `DeleteUserPushSubscriptions` and the `ClearReminder` query.
  - `ClaimDueReminders(ctx, now time.Time) ([]int64, error)`, `ListPushEndpoints(ctx, userID) ([]string, error)` and `DeletePushSubscription(ctx, userID, endpoint) error` are thin wrappers. Their signatures match `push.Store`.
- [x] **Run it and see it pass:** run the same command, then `PKG=./internal/postgres/... bash scripts/test-api.sh`.

### Task 8: Session revocation deletes subscriptions

**Files:**
- Modify: `apps/api/internal/auth/account.go` (password change, around `:74`)
- Modify: `apps/api/internal/auth/routes.go` (token consume, around `:400-403`)
- Modify: `apps/api/internal/auth/integration_test.go`

**Covers:** AC-28

**Difficulty:** hard (auth)

- [x] **Write the failing test** in `TestLocalAccountFlow`:
  - Add a closure `seedPush(tag string)` that:
    - runs `UPDATE app_settings SET reminder_time = '20:00', reminder_time_zone = 'Europe/London'` for the test user (looked up by email);
    - inserts `https://fcm.googleapis.com/fcm/send/<tag>-<nanos>` for that user;
    - inserts one for an `other` user created once with `INSERT INTO users (created_at) VALUES (now()) RETURNING id` and an `app_settings` row, with a `t.Cleanup` delete.
  - Add `assertPushRevoked(step)`: the user's subscription count is 0, the time and zone are still set, and `other` still has its rows.
  - Call `seedPush` just before the reset POST (`:107`), the password PUT (`:123`) and the email verify POST (`:140`), and `assertPushRevoked` right after each.
- [x] **Run it and see it fail:** `PKG=./internal/auth/... bash scripts/test-api.sh -run TestLocalAccountFlow`.
- [x] **Implement:** after each `DELETE FROM sessions WHERE user_id = $1` in the same `tx`, run `DELETE FROM push_subscriptions WHERE user_id = $1`.
  - In `account.go`, the step name for `internalError` is `"revoke push subscriptions"`.
  - In `routes.go`, put it inside the existing `if purpose != "verify"` block.
  - Leave `app_settings` alone.
- [x] **Run it and see it pass:** run the same command, then `PKG=./internal/auth/... bash scripts/test-api.sh`.

### Task 9: HTTP routes (`internal/httpapi/push_routes.go`)

**Files:**
- Create: `apps/api/internal/httpapi/push_routes.go`
- Create: `apps/api/internal/httpapi/push_routes_test.go`
- Modify: `apps/api/internal/httpapi/handler.go` (the `store` interface `:21-28`, `Options`, and `registerPushRoutes` after `registerBackupRoutes` at `:84`)

**Covers:** AC-3, AC-4, AC-29, AC-30 (route half)

**Difficulty:** medium

- [x] **Write the failing tests** in `push_routes_test.go`:
  - Add no-op `GetReminder`, `SaveReminder`, `ClearReminder` and `DeletePushSubscription` methods on `*fakeSettingsStore`, as `backup_routes_test.go:36-42` does for backup, so every existing fake still satisfies `store`.
  - Add `fakePushStore struct { fakeSettingsStore; reminder postgres.Reminder; err error; userID int64; input postgres.ReminderInput; endpoint *string; deleted string; cleared, calls int }`, overriding the four methods to record their arguments.
  - Add `pushTestHandler(store, key string)`, which is `testHandler` plus `VAPIDPublicKey: key`. Add a `validPut` body constant with real-length base64url keys.
  - AC-3:
    - With key `BKey`, `GET /api/reminder` on an off reminder has a body exactly equal to `{"time":null,"timeZone":null,"devices":0,"thisDevice":false,"publicKey":"BKey"}\n`.
    - With `""`, `publicKey` is `null`.
    - With `""`, `PUT` with `validPut` and with `{}` both give 400 `invalid_input` "Reminders are not set up on this server.", and `store.calls == 0`.
  - AC-4:
    - A 4097-byte body (pad `previousEndpoint`) gives 413 `request_too_large`. A `text/plain` content type (build the request by hand) gives 400 `invalid_content_type`.
    - A table maps each `Parse` error input, `store.err = postgres.ErrInvalidTimeZone` and `store.err = postgres.ErrTooManyDevices` to 400 `invalid_input` with the exact message.
    - Any other `store.err` gives 500 `storage_error`.
    - `DELETE /api/reminder` with key `""` returns the off shape, `cleared == 1` and `userID == 7`.
  - AC-29: a valid PUT with `previousEndpoint` gives `store.userID == 7`, and `store.input` equal to the parsed time, zone, endpoint and previous endpoint. The response is 200, and `thisDevice` is true in the body.
  - AC-30 (route):
    - `POST /api/reminder/device` with `{"endpoint":"E"}` passes `&"E"` to `GetReminder` and echoes the store's `thisDevice`.
    - `DELETE /api/reminder/device` records `deleted == "E"` and returns `thisDevice` false.
    - `{"endpoint":"E","x":1}` gives 400 "Invalid reminder.", and so do `{}` and a 1025-byte endpoint.
    - A 2049-byte body gives 413.
  - Assert `assertHeaders` on one 200 response.
- [x] **Run it and see it fail:** `PKG=./internal/httpapi/... bash scripts/test-api.sh -run 'Reminder|Push'`.
- [x] **Implement:**
  - In `handler.go`, add `VAPIDPublicKey string` to `Options`, embed `pushStore` in `store`, and call `registerPushRoutes(protected, options)`.
  - `push_routes.go`:
    - `type pushStore interface { GetReminder(context.Context, int64, *string) (postgres.Reminder, error); SaveReminder(context.Context, int64, postgres.ReminderInput) (postgres.Reminder, error); ClearReminder(context.Context, int64) error; DeletePushSubscription(context.Context, int64, string) error }`.
    - `type reminderResponse struct { postgres.Reminder; PublicKey *string `json:"publicKey"` }`. Field order gives the AC-3 bytes. Add a `reply(response, reminder)` helper that sets `PublicKey` to nil when the key is empty.
    - Reuse the `userID` closure from `backup_routes.go:22-28`.
    - `GET /api/reminder`: `GetReminder(id, nil)`.
    - `PUT /api/reminder`:
      1. Empty key: 400 `invalid_input` "Reminders are not set up on this server.", before reading the body.
      2. `readJSONObject(request, 4096)`.
      3. `reminder.Parse`; any error is 400 `invalid_input` with `err.Error()`.
      4. `SaveReminder`. `errors.Is` `postgres.ErrInvalidTimeZone` or `postgres.ErrTooManyDevices` is 400 `invalid_input` with `err.Error()`. Anything else goes to `writeStorageError`, which logs only `err`; no endpoint reaches a pg error, because `Parse` caps its length.
    - `DELETE /api/reminder`: no body; `ClearReminder`, then reply with `postgres.Reminder{}`.
    - `POST /api/reminder/device`: `readJSONObject(request, 2048)`, then `reminder.ParseDevice` (`ErrInvalidReminder` is 400 `invalid_input`), then `GetReminder(id, &endpoint)`.
    - `DELETE /api/reminder/device`: the same parsing, then `DeletePushSubscription(id, endpoint)`, then `GetReminder(id, nil)`.
    - The exact-Origin check and the 401 come from `auth.Service.Middleware`; there is nothing new here.
- [x] **Run it and see it pass:** run the same command, then `PKG=./internal/httpapi/... bash scripts/test-api.sh`.

### Task 10: Process wiring, Compose and the env example

**Files:**
- Modify: `apps/api/cmd/api/main.go`
- Modify: `deploy/compose.yaml` (the `api` environment, next to the `SMTP_*` lines `:36-40`)
- Modify: `deploy/.env.example`

**Covers:** AC-22 (manual, in the Final Task). The spec makes this wiring manual-only.

**Difficulty:** medium

- [x] **Write the failing check:** `docker compose -f deploy/compose.yaml run --rm --no-deps --build api vapid-keys` currently exits non-zero (it starts the server and fails on config), instead of printing two lines.
- [x] **Run it and see it fail:** run that command.
- [x] **Implement:**
  - `main.go`, before `config.Load`: `if len(os.Args) > 1 && os.Args[1] == "vapid-keys" { public, private, err := push.GenerateVAPIDKeys(rand.Reader); …; fmt.Printf("VAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\n", public, private); return }`.
  - Pass `VAPIDPublicKey: cfg.VAPIDPublicKey` in `httpapi.Options`.
  - After the store is created, and only when `cfg.VAPIDKey != nil`:
    - Build `sender := push.Sender{Client: push.NewClient(), Now: time.Now, PublicKey: cfg.VAPIDPublicKey, Subject: cfg.VAPIDSubject, Key: cfg.VAPIDKey}` and `scheduler := push.Scheduler{Store: store, Send: sender.Send, Now: time.Now, Logger: logger}`.
    - Run `ticker := time.NewTicker(time.Minute); defer ticker.Stop(); go scheduler.Run(ctx, ticker.C)` on the existing shutdown `ctx`.
  - `compose.yaml`: `VAPID_PUBLIC_KEY: ${VAPID_PUBLIC_KEY:-}`, and the same for `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`.
  - `.env.example`: the three empty values, under SMTP-style comments that say:
    - generate the keys once with `docker compose -f deploy/compose.yaml run --rm --no-deps api vapid-keys`;
    - `VAPID_SUBJECT` is a `mailto:` or `https:` contact;
    - keep `VAPID_PRIVATE_KEY` only in `deploy/.env`, and keep a copy of the keys with the database backups;
    - after changing the keys, or restoring a dump onto a stack with other keys, run `DELETE FROM push_subscriptions` and save the reminder again on each device.
- [x] **Run it and see it pass:** the same command prints the two `VAPID_*=` lines and exits 0. Then `bash scripts/test-api.sh` (all packages; vet covers `main.go`).

### Task 11: Web type and pure helpers in `lib/push.ts`

**Files:**
- Modify: `apps/web/lib/types.ts` (add `Reminder`)
- Create: `apps/web/lib/push.ts`
- Create: `apps/web/test/push.test.ts`

**Covers:** AC-17, AC-18, AC-32

**Difficulty:** medium

- [x] **Write the failing tests** in `test/push.test.ts`:
  - `reminderMode picks the first blocking state` (AC-17): a table over `{configured, hasPush, isIos, standalone, permission}`:
    - `not-configured` whenever `configured` is false, even on iOS;
    - `ios-install` for iOS when not standalone, with `hasPush` false;
    - `unsupported` with no push;
    - `denied`;
    - `ready` for `default` and `granted`, and for iOS standalone with push.
  - `reminderBody keeps only the subscription fields` (AC-18):
    - `reminderBody("20:00","Europe/London",{endpoint,expirationTime:null,keys:{p256dh,auth}})` deep-equals `{time,timeZone,subscription:{endpoint,keys:{p256dh,auth}}}`.
    - With a fourth argument it also has `previousEndpoint`.
  - `base64UrlBytes and sameKey` (AC-18):
    - Use a fixed 65-byte vector whose unpadded base64url string contains both `-` and `_`. Generate it once with `Buffer.from(bytes).toString("base64url")` and paste both forms in.
    - `base64UrlBytes(vector)` deep-equals the bytes.
    - `sameKey(base64UrlBytes(k).buffer, k)` is true; `sameKey(null, k)` and `sameKey` against another key are false.
  - `reminderCardState notes, tick, zone and summary` (AC-32): a table test.
    - Note 1: time set and `devices` 0, with `localSubscribed` true and `thisDevice` false. Rule 1 wins over rules 2 and 3.
    - Notes 2, 3 and 4, and a null note when on with `thisDevice` and 1 device.
    - `ticked` is false for `devices` 0, and false for `thisDevice` false with `localSubscribed` true.
    - `zoneNote` is "Save to switch to Asia/Taipei." for a London reminder on a Taipei device, and null when the zones match or the reminder is off.
    - `summary` is "Reminders are on for 2 device(s) at 20:00 in Europe/London." when on, and null when off.
  - `saveAction` (AC-32): `(false,true)` and `(true,true)` give `save`, `(true,false)` gives `turn-off`, and `(false,false)` gives `none`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/push.test.ts`.
- [x] **Implement:**
  - `types.ts`: `export type Reminder = { time: string | null; timeZone: string | null; devices: number; thisDevice: boolean; publicKey: string | null };`.
  - `lib/push.ts`, with no React and no globals at module level:
    - `ReminderMode` is `"not-configured" | "ios-install" | "unsupported" | "denied" | "ready"`. `reminderMode` checks in the spec's order.
    - `reminderCardState` returns `{on, ticked, note, zoneNote, summary}`, with the four notes verbatim and in the spec's order.
    - `saveAction(startTicked, ticked)`.
    - `base64UrlBytes(value)`: replace `-` and `_`, pad to a multiple of 4, `atob`, then `Uint8Array.from`.
    - `sameKey(buffer, key)`: false for null; otherwise compare lengths and bytes against `base64UrlBytes(key)`.
    - `reminderBody(time, timeZone, json: PushSubscriptionJSON, previousEndpoint?)`.
- [x] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 12: Click orchestration: `saveReminder`, `turnOffReminder`, `forgetThisDevice`

**Files:**
- Modify: `apps/web/lib/push.ts`
- Modify: `apps/web/test/push.test.ts`

**Covers:** AC-33, AC-34, AC-35 (the helper half)

**Difficulty:** medium

- [x] **Write the failing tests** with injected fakes:
  - `fakeSubscription(endpoint, key)` records `unsubscribe` calls and returns `options.applicationServerKey` and `toJSON()`.
  - `fakeWorker({existing, subscribeRejects})` provides `register`, `ready`, `getRegistration` and `pushManager.{getSubscription, subscribe}`.
  - `fakeApi(responses)` records `[path, method, body]` and resolves or rejects per call.
  - `setStatus` is recorded.
  - AC-33 has one test per bullet:
    - With permission `denied`, or `default` with `requestPermission` resolving `denied`: the status is `["Notifications are blocked for Daybook.","error"]`, and there are no api calls and no `register`.
    - With a matching key, the existing subscription is reused and `subscribe` is never called. The PUT body has no `previousEndpoint`.
    - With a different key, the old subscription is unsubscribed, then `subscribe` is called with `{userVisibleOnly: true, applicationServerKey: <bytes>}`. The PUT has `previousEndpoint` set to the old endpoint.
    - When `subscribe` rejects, the status is "This browser could not turn on reminders." and there is no api call.
    - When the PUT rejects with `Error("Too many devices…")`, the status is that message with `error`. The new subscription is unsubscribed. After a key change, `DELETE /api/reminder/device` is sent with `{endpoint: old}`.
    - When the PUT rejects with a `TypeError`, the status is "Could not save the reminder.".
    - On success, the status is `["Reminder saved.","success"]`, the result is the PUT response, and the PUT is `/api/reminder` with method `PUT` and `content-type: application/json`.
  - AC-34 (the spec's signature `turnOffReminder(deps)`; the subscription travels in `deps.subscription`):
    - `turnOffReminder({api, setStatus, subscription: sub})` records DELETE `/api/reminder` before `unsubscribe`.
    - When DELETE rejects with `Error("x")`, the status is `["x","error"]` and there is no `unsubscribe`. A `TypeError` gives "Could not turn the reminder off.".
    - On success, the status is "Reminder turned off.".
    - With `subscription` null it only sends DELETE.
  - AC-35 (helper):
    - With `mock.timers.enable({ apis: ["setTimeout"] })` and an `unsubscribe` that never resolves, `forgetThisDevice(deps, 2000)` settles after `mock.timers.tick(2000)`.
    - With a rejecting DELETE, it still calls `unsubscribe` and resolves.
    - With no registration, it makes no api call and resolves.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/push.test.ts`.
- [x] **Implement** in `lib/push.ts`:
  - `localSubscription(serviceWorker?)`: `try { return (await (await serviceWorker?.getRegistration())?.pushManager?.getSubscription()) ?? null } catch { return null }`. It never registers.
  - `saveReminder(deps, {time, timeZone, publicKey})`, following Behavior 1 exactly:
    - The deps are `{ notification, serviceWorker, api, setStatus }`.
    - Track `created` and `previousEndpoint` so the PUT failure path unsubscribes `created` and sends `DELETE /api/reminder/device` for `previousEndpoint`, with errors ignored (`.catch(() => {})`).
    - The messages are `e instanceof TypeError ? "Could not save the reminder." : e.message`.
    - It returns `Reminder | null`.
  - `turnOffReminder(deps: { api, setStatus, subscription: Pick<PushSubscription, "unsubscribe"> | null })`, one argument as in the spec:
    - Await DELETE. On success, `void deps.subscription?.unsubscribe().catch(() => {})` and the success status.
    - On failure, the error status and nothing else.
  - `forgetThisDevice(deps: { serviceWorker?, api }, timeoutMs = 2000): Promise<void>`:
    - `Promise.race([work().catch(() => {}), new Promise((r) => setTimeout(r, timeoutMs))])`.
    - `work` calls `localSubscription`. When there is one: `await api(DELETE /api/reminder/device, {endpoint}).catch(() => {})`, then `await sub.unsubscribe()`.
- [x] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`.

### Task 13: Worker `push` and `notificationclick` listeners

**Files:**
- Modify: `apps/web/public/sw.js`
- Modify: `apps/web/test/service-worker.test.ts` (offline-shell's `loadWorker` harness)

**Covers:** AC-19

**Difficulty:** easy

**Depends on:** Task 0. Both files and `loadWorker` come from offline-shell Task 5; this task only modifies them.

- [x] **Precondition:** `git ls-files apps/web/public/sw.js apps/web/test/service-worker.test.ts` lists both, and `git grep -n "loadWorker" apps/web/test/service-worker.test.ts` prints a line. If not, Task 0 was skipped: stop and go back to it. Do not create either file.
- [x] **Write the failing tests:**
  - Extend `loadWorker` so that:
    - `self.registration.showNotification` records its arguments and returns a marker promise;
    - `self.clients.matchAll` resolves a configurable `windows` list, and `openWindow` records its URL;
    - a fake WindowClient factory gives `{url, focus, navigate}`, recording calls;
    - `dispatch` builds `push` and `notificationclick` events (`data`, `notification.close`) whose `waitUntil` promise is captured and awaited.
  - Tests:
    - `push shows the fixed notification and ignores data`: the event's `data.text()` returns "secret entry". `waitUntil` receives the `showNotification` promise, and the call is `("Daybook", {body: "A moment to write today's entry.", icon: "/icon-192.png", tag: "daily-reminder"})`.
    - `click opens /journal with no window`.
    - `click focuses an open journal window`: given `/journal/2026-11-05`, `focus` is called once and `navigate` never.
    - `click opens a new window over a settings window`: given only `/settings`, `openWindow("/journal")` is called and `navigate` never.
    - Every click test asserts that `notification.close` was called and that `waitUntil` got the focus or open promise.
    - Neither handler calls the fake `fetch`.
    - Rewrite offline-shell's AC-4 `activate` test: `keys()` returns `daybook-static-v1`, `daybook-static-v2` and `other-cache`, and only `daybook-static-v1` is deleted.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/service-worker.test.ts`.
- [x] **Implement** in `sw.js`:
  - Bump to `const CACHE = "daybook-static-v2";`. `// precache-hash` is unchanged, because the precached files did not change.
  - Add:
    ```js
    self.addEventListener("push", (event) => {
      event.waitUntil(self.registration.showNotification("Daybook", { body: "A moment to write today's entry.", icon: "/icon-192.png", tag: "daily-reminder" }));
    });
    self.addEventListener("notificationclick", (event) => {
      event.notification.close();
      event.waitUntil(self.clients.matchAll({ type: "window" }).then((windows) => {
        const open = windows.find((client) => new URL(client.url).pathname.startsWith("/journal/"));
        return open ? open.focus() : self.clients.openWindow("/journal");
      }));
    });
    ```
- [x] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test`. Offline-shell's precache-hash test (its AC-42) stays green.

### Task 14: The "Daily reminder" card in Settings

**Files:**
- Create: `apps/web/features/settings/reminder-card.tsx`
- Modify: `apps/web/features/settings/settings-page.tsx` (insert after the "Life in weeks" section, `:109-116`)
- Modify: `apps/web/test/push.test.ts` (one source-read test)

**Covers:** the UI for AC-21 and AC-36 (behaviour asserted end to end in Task 16)

**Difficulty:** medium

- [x] **Write the failing source-read test** `the reminder card follows Life in weeks`:
  - In `settings-page.tsx`, the index of `<ReminderCard` is greater than the index of `id="life-heading"` and less than the index of `id="backup-heading"`, and the element passes `restoring={restoring}`.
  - `reminder-card.tsx` contains `aria-labelledby="reminder-heading"` and does not contain `createSettingsSaver`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/push.test.ts`.
- [x] **Implement** `reminder-card.tsx` (`"use client"`), props `{ restoring: boolean }`:
  - It takes `api` and `setStatus` from `useDaybook()`. It reads `isIos` and `standalone` with the `useSyncExternalStore(never, …, () => false)` pattern from `install-button.tsx`, reusing `isIosDevice` and `isStandaloneApp` from `lib/install.ts`.
  - Inside the load effect, compute `hasPush = process.env.NODE_ENV === "production" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window`, `permission = "Notification" in window ? Notification.permission : "default"`, and `deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"`.
  - `load()`:
    - `sub = hasPush ? await localSubscription(navigator.serviceWorker) : null`.
    - With `sub`, POST `/api/reminder/device` `{endpoint: sub.endpoint}`; otherwise GET `/api/reminder`.
    - Store `{reminder, sub}`, and set `startTicked` from `reminderCardState(...).ticked`. Seed the controls: the tick from `startTicked`, and the time from `reminder.time ?? "20:00"`.
    - On error, show the alert state.
    - Guard against a stale response with a revision ref, as `settings-page.tsx` `load` does.
  - Render the spec's UI section exactly:
    - The heading and the muted privacy line.
    - Loading `role="status"`; the error `role="alert"` with "Retry reminder".
    - The non-ready states from `reminderMode({configured: publicKey !== null, …})`, with `ios-install` using `className="install-hint"`.
    - In each non-ready state, when `on`: the `summary` and a "Turn off reminders" button that calls `turnOffReminder({api, setStatus, subscription: null})` and then reloads the card state from its result (the off shape).
  - `ready` is a `.type-form`:
    - The checkbox "Remind me to write" and `<label>Reminder time <input type="time" required></label>`.
    - "Save reminder" is disabled when `saveAction(startTicked, ticked) === "none"`, while pending, or while `restoring`.
    - The muted zone line, then `note` and `zoneNote`.
  - On submit, `event.preventDefault()`, then by `saveAction`:
    - `save`: `saveReminder({notification: Notification, serviceWorker: navigator.serviceWorker, api, setStatus}, {time, timeZone: deviceZone, publicKey})`.
    - `turn-off`: `turnOffReminder({api, setStatus, subscription: sub})`.
    - On a non-null result, replace the reminder, re-read `sub` and reset `startTicked`. On failure, keep the state.
    - Focus stays on Save.
  - In `settings-page.tsx`, render `<ReminderCard restoring={restoring} />` between the two sections. Nothing else changes.
- [x] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test` and `npx tsc --noEmit -p apps/web`.

### Task 15: Sign-out forgets this device

**Files:**
- Modify: `apps/web/components/app-shell.tsx` (offline-shell's `signOutNow`)
- Modify: `apps/web/test/push.test.ts`

**Covers:** AC-35 (the source-read half). AC-24 is the manual check.

**Difficulty:** hard (sign-out and auth)

**Depends on:** Task 0 (offline-shell Task 2 adds `signOutDevice` to `lib/drafts.ts`; offline-shell Task 8 adds `signOutNow` and the draft-confirm `ConfirmDialog` to `app-shell.tsx`) and Task 12 (`forgetThisDevice`).

- [x] **Precondition:** `git grep -n "export .*signOutDevice" apps/web/lib/drafts.ts`, `git grep -n "const signOutNow" apps/web/components/app-shell.tsx` and `git grep -n "onConfirm={signOutNow}" apps/web/components/app-shell.tsx` each print a line. If not, Task 0 was skipped: stop and go back to it. Do not write `signOutNow` or `signOutDevice` here.
- [x] **Write the failing source-read test** `sign-out forgets this device before revoking the session`:
  - `app-shell.tsx` contains `await forgetThisDevice(`.
  - Its index is less than the index of `await signOutDevice(`.
  - Both lie inside the `signOutNow` callback: after `const signOutNow` and before the next `useCallback(` that follows it.
  - The draft-confirm `ConfirmDialog` still has `onConfirm={signOutNow}`, so the forget runs after the confirm.
  - The index of `const api = useMemo(` is less than the index of `const signOutNow` (and of `const signOut`, if offline-shell keeps a separate `signOut`). Without this, the `api` reference in the callback's dependency array is a temporal-dead-zone `ReferenceError` at render.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/push.test.ts`.
- [x] **Implement:**
  1. Move the `api` declaration up. Today `const signOut = useCallback(…)` is at `app-shell.tsx:124` and `const api = useMemo(() => createApiClient({ getUserId: identity.getUserId, onUnauthenticated: redirectToSignIn }), [identity])` is at `:145`. Offline-shell's `signOutNow` replaces `signOut` in the same place, so it also precedes `api`. Cut the whole `api` block, unchanged, and paste it directly before the first sign-out callback (`signOutNow`, or `signOut` if it comes first). It depends only on `identity` (`:88`) and the module-level `redirectToSignIn` (`:67`), so the move is safe. `settingsWriter` and the other later uses still come after it.
  2. Make the first line of `signOutNow` `await forgetThisDevice({ serviceWorker: "serviceWorker" in navigator ? navigator.serviceWorker : undefined, api });`. The session is still valid then, so `api` works. The helper never rejects and caps at 2 s, so `signOutDevice` always runs.
  3. Add `api` to `signOutNow`'s dependency list. If offline-shell's `signOut` wraps `signOutNow`, its own deps stay as they are.
- [x] **Run it and see it pass:** run the same command, then `npm --prefix apps/web test` and `npx tsc --noEmit -p apps/web`. Offline-shell's sign-out tests (its AC-19 and AC-37) stay green.

### Task 16: End-to-end checks on the live stack

**Files:**
- Modify: `apps/web/e2e/daybook.spec.ts`

**Covers:** AC-21, AC-36

**Difficulty:** hard (live stack, browser permission and API stubs)

- [x] **Write the failing e2e tests:** (written; not run in the push-reminders workflow, which must not touch the live stack. sw.js skips `/api/`, so no `serviceWorkers: "block"` was needed.)
  - Add `const reminder = (over = {}) => ({ time: null, timeZone: null, devices: 0, thisDevice: false, publicKey: null, ...over })`. The glob `**/api/reminder` does not match `/api/reminder/device`, so the device route is never stubbed by accident. Assert that no device request is made, because no subscription exists.
  - AC-21 (`reminder card states and retry`):
    1. `await context.grantPermissions(["notifications"])` before `page.goto("/settings")`.
    2. Route GET to `reminder()`. The headings in order have "Daily reminder" right after "Life in weeks" (compare `getByRole("heading", {level: 2})` texts). "Reminders aren't set up on this server yet." is visible, and the `getByLabel("Remind me to write")` count is 0.
    3. Reload with the route answering 500 `{error:{code:"x",message:"x"}}`, and expect the "Retry reminder" button.
    4. Switch the route to `reminder({publicKey: "BKey"})` and click Retry. The checkbox is not checked, `getByLabel("Reminder time")` has value `20:00`, and the "Notifications are blocked" text count is 0.
  - AC-36 (`reminder off switch in non-ready states`): the route answers GET with `reminder({time:"20:00", timeZone:"Europe/London", devices:2, publicKey:"BKey"})` and DELETE with `reminder({publicKey:"BKey"})`, recording methods.
    - `addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "denied" }))`. Expect the denied text, "Reminders are on for 2 device(s) at 20:00 in Europe/London." and "Turn off reminders". Click it: a `DELETE` was recorded and `#status` shows "Reminder turned off.".
    - In a new page with `addInitScript(() => { delete (window as any).PushManager; })`: "This browser can't show reminders." and the same button.
    - In a new page with `addInitScript` defining `navigator.userAgent` as the iPhone string from `test/install.test.ts`: the `ios-install` text.
- [x] **Run them and see them fail:** skipped. The web rebuild came first, so there was no run against the old image. Follow the live-stack procedure in the user's memory: real Gmail SMTP, an empty `.auth`, a throwaway account verified via psql, and clean up afterwards. Command: `DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318 DAYBOOK_E2E_STORAGE_STATE=<ignored state> npm --prefix apps/web run test:e2e -- -g reminder`. No trailing slash on the base URL: the spec sends it as the `Origin` header, which the API compares exactly (a trailing slash gives HTTP 403 in the restore setup).
- [x] **Implement:** rebuilt only web (`docker compose -p daybook-self -f deploy/compose.yaml up -d --no-deps --build web`). The specs stub `/api/reminder`, so api and migration 000008 were left alone. `serviceWorkers: "block"` was not needed. One test change: headless Chromium reports `Notification.permission` as `denied` even after `grantPermissions`, so `reminder card states and retry` stubs it as `default` with `addInitScript` instead.
- [x] **Run them and see them pass:** `-g reminder` passes on desktop and mobile (4 of 4). The full `daybook.spec.ts` and `public-pages.spec.ts` also pass as the throwaway user (83 passed, 1 skipped, 0 failed). `auth.spec.ts` was not run, because it sends more real mail.

### Final Task: verification and documentation

**Files:**
- Modify: `docs/CODEBASE.md`
- Modify: `apps/web/test/docs.test.ts`

**Covers:** AC-20, plus the manual AC-22, AC-23 and AC-24

**Difficulty:** easy

- [x] **Write the failing test** (AC-20): add `"/api/reminder"`, `"VAPID"` and `"push_subscriptions"` to the key-term list in `test/docs.test.ts`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/docs.test.ts`.
- [x] **Update `docs/CODEBASE.md`** with the spec's list. Line numbers are those of the current file; offline-shell may shift them.
  - Runtime, `:7`: users can set a daily reminder.
  - `:9`: the three `VAPID_*` values in `deploy/.env.example`, the `vapid-keys` command, and that changing the keys needs `DELETE FROM push_subscriptions` and a save on each device.
  - `:11`: the "Daily reminder" card in Settings, and that sign-out first deletes this device's subscription and unsubscribes it, capped at 2 s.
  - `:15`: extend offline-shell's worker sentence with:
    - the `push` and `notificationclick` listeners: an empty push, fixed text, and a click that focuses an open `/journal/…` window or opens `/journal`;
    - Web Push needs HTTPS or localhost, like install;
    - iOS push works only in the Home Screen app on 16.4 or later, after signing in there.
  - `:17`: `main.go` handles `vapid-keys` and starts the `internal/push` scheduler (every minute, sequential sends) when VAPID is set. `ClaimDueReminders` is the only cross-tenant statement. After bumping the postgres image, run the stored-zone check: `UPDATE app_settings SET reminder_time = NULL, reminder_time_zone = NULL WHERE reminder_time_zone NOT IN (SELECT name FROM pg_timezone_names)`.
  - `:21`: migration `000008` adds the reminder columns and `push_subscriptions` (endpoint and owner only).
  - `:25`: subscriptions cascade on account deletion; each user has a 5-device cap; password change, reset and email-change confirmation delete all of the user's subscriptions together with the sessions. The claim is safe across instances, while the account limiter stays process-local.
  - `:31`: `GET`, `PUT` and `DELETE /api/reminder`, and `POST` and `DELETE /api/reminder/device`, with the response shape `{time,timeZone,devices,thisDevice,publicKey}`, a 60-minute window, at most one reminder per local day, and no reminder when today's entry is non-blank.
  - `:35`: reminders and subscriptions are excluded from the per-account export and untouched by restore, and the backup schema stays v4. Full `pg_dump` backups include the endpoints and reminder columns. Keep the `deploy/.env` VAPID keys with the backups, or run `DELETE FROM push_subscriptions` after restoring onto a stack with other keys.
  - `:39`: push delivery is checked manually.
  - Remove any statement these changes make false.
- [x] **Run it and see it pass:** run the same command.
- [x] **daybook-verify:**
  1. `docker info`. If it fails, report Go and sqlc as blocked.
  2. `npm test`.
  3. `bash scripts/test-api.sh`, with 0 skipped.
  4. `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`, with no output.
  5. `npm --prefix apps/web run build`.
  6. `migrate down 1` then `up`, with `migrate/migrate:v4.20.1`, against a disposable database. Reuse the network and database pattern from `scripts/test-api.sh`, and check that `\d app_settings` matches 000007 after the down.
- [x] **Dependency review:** `git diff main -- apps/api/go.mod apps/api/go.sum apps/web/package.json` prints nothing. `git grep -n "endpoint" apps/api/internal/push` shows no logger call that takes an endpoint.
- [x] **Manual checks.** Record each result, or "not run" with the reason, in the commit message: Not run (needs real devices and HTTPS); AC-22, AC-23, AC-24 are all "not run".
  - AC-22 needs an HTTPS `DAYBOOK_ORIGIN` and an Android Chrome installed app. Save a time 2 minutes ahead: one notification with the fixed text arrives, and tapping it opens `/journal/{today}`. The next day, after writing first, nothing arrives.
  - AC-23 needs iOS 16.4 or later. A Safari tab shows the `ios-install` hint. The Home Screen app, after sign-in, subscribes and shows the empty push; this settles Open question 5.
  - AC-24: sign out with reminders on. `psql` shows this device's `push_subscriptions` row deleted right away.
