-- name: GetReminder :one
SELECT s.reminder_time,
       s.reminder_time_zone,
       (SELECT count(*) FROM push_subscriptions p WHERE p.user_id = $1) AS devices,
       EXISTS (
           SELECT 1 FROM push_subscriptions p
           WHERE p.user_id = $1 AND p.endpoint = sqlc.narg(endpoint)
       ) AS this_device
FROM app_settings s
WHERE s.user_id = $1;

-- name: SetReminder :execrows
UPDATE app_settings
SET reminder_time = sqlc.arg(reminder_time)::time,
    reminder_time_zone = sqlc.arg(reminder_time_zone)::text
WHERE user_id = $1
  AND EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = sqlc.arg(reminder_time_zone)::text);

-- name: ClearReminder :exec
UPDATE app_settings
SET reminder_time = NULL,
    reminder_time_zone = NULL
WHERE user_id = $1;

-- name: DeleteUserPushSubscriptions :exec
DELETE FROM push_subscriptions
WHERE user_id = $1;

-- name: CountOtherPushSubscriptions :one
SELECT count(*)
FROM push_subscriptions
WHERE user_id = $1 AND endpoint <> $2;

-- name: ListPushEndpoints :many
SELECT endpoint
FROM push_subscriptions
WHERE user_id = $1
ORDER BY created_at, endpoint;

-- name: DeletePushSubscription :exec
DELETE FROM push_subscriptions
WHERE user_id = $1 AND endpoint = $2;

-- name: UpsertPushSubscription :exec
-- An endpoint belongs to one browser, so a re-subscribe moves it to the signed-in account.
INSERT INTO push_subscriptions (endpoint, user_id)
VALUES ($2, $1)
ON CONFLICT (endpoint) DO UPDATE
SET user_id = EXCLUDED.user_id;

-- name: ClaimDueReminders :many
-- The only cross-tenant statement: the scheduler claims each due account once per local day and reminder time.
-- The reminder's day is (local time - reminder_time)::date, so a window that crosses local midnight stays on the day it started.
-- shortcut: only the last claimed time is kept, so moving back to an earlier time still inside its window resends; store a set of times per day if that matters.
UPDATE app_settings s
SET reminder_sent_on = ((sqlc.arg(now)::timestamptz AT TIME ZONE s.reminder_time_zone) - s.reminder_time::interval)::date,
    reminder_sent_time = s.reminder_time
WHERE s.reminder_time IS NOT NULL
  AND ((sqlc.arg(now)::timestamptz AT TIME ZONE s.reminder_time_zone) - s.reminder_time::interval)::time < interval '1 hour'
  AND NOT (s.reminder_sent_on IS NOT DISTINCT FROM ((sqlc.arg(now)::timestamptz AT TIME ZONE s.reminder_time_zone) - s.reminder_time::interval)::date
           AND s.reminder_sent_time IS NOT DISTINCT FROM s.reminder_time)
  AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = s.user_id)
  AND NOT EXISTS (
      SELECT 1
      FROM daily_entries e
      WHERE e.user_id = s.user_id
        AND e.date = ((sqlc.arg(now)::timestamptz AT TIME ZONE s.reminder_time_zone) - s.reminder_time::interval)::date
        AND btrim(e.content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
  )
RETURNING s.user_id;

-- name: ReleaseReminderClaim :exec
-- Hands a claim back after no device accepted, so a later tick in the window retries; the date guard keeps a newer day's claim.
UPDATE app_settings
SET reminder_sent_on = NULL
WHERE user_id = $1
  AND reminder_sent_on = ((sqlc.arg(now)::timestamptz AT TIME ZONE reminder_time_zone) - reminder_sent_time::interval)::date;
