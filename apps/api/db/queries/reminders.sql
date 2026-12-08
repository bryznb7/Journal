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
INSERT INTO push_subscriptions (endpoint, user_id)
VALUES ($2, $1)
ON CONFLICT (endpoint) DO UPDATE
SET user_id = EXCLUDED.user_id;

-- name: ClaimDueReminders :many
WITH timed AS (
    SELECT s.user_id,
           s.reminder_time,
           (sqlc.arg(now)::timestamptz AT TIME ZONE s.reminder_time_zone) - s.reminder_time::interval AS since
    FROM app_settings s
    WHERE s.reminder_time IS NOT NULL
      AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = s.user_id)
), due AS (
    SELECT t.user_id, t.reminder_time, t.since
    FROM timed t
    JOIN users u ON u.id = t.user_id
    WHERE t.since::time < interval '1 hour'
    FOR KEY SHARE OF u SKIP LOCKED
), claimable AS (
    SELECT d.user_id, d.since::date AS day, d.reminder_time
    FROM due d
    WHERE NOT EXISTS (
          SELECT 1
          FROM reminder_claims c
          WHERE c.user_id = d.user_id
            AND c.day = d.since::date
            AND c.reminder_time = d.reminder_time
            AND (c.done OR c.claimed_at > sqlc.arg(stale_before)::timestamptz)
      )
      AND NOT EXISTS (
          SELECT 1
          FROM daily_entries e
          WHERE e.user_id = d.user_id
            AND e.date = d.since::date
            AND btrim(e.content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
      )
), claimed AS (
    INSERT INTO reminder_claims AS c (user_id, day, reminder_time, claimed_at)
    SELECT r.user_id, r.day, r.reminder_time, sqlc.arg(now)::timestamptz
    FROM claimable r
    ON CONFLICT (user_id, day, reminder_time) DO UPDATE
    SET claimed_at = EXCLUDED.claimed_at
    WHERE NOT c.done
      AND c.claimed_at <= sqlc.arg(stale_before)::timestamptz
    RETURNING c.user_id, c.day
), pruned AS (
    DELETE FROM reminder_claims earlier
    USING claimed k
    WHERE earlier.user_id = k.user_id
      AND earlier.day < k.day - 1
)
SELECT k.user_id
FROM claimed k;

-- name: CompleteReminderClaim :exec
UPDATE reminder_claims
SET done = true
WHERE user_id = $1
  AND claimed_at = sqlc.arg(claimed_at)::timestamptz;

-- name: ReleaseReminderClaim :exec
DELETE FROM reminder_claims
WHERE user_id = $1
  AND claimed_at = sqlc.arg(claimed_at)::timestamptz
  AND NOT done;
