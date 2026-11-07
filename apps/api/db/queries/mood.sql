-- name: UpsertMood :one
INSERT INTO mood_checkins (user_id, date, mood)
VALUES ($1, $2, $3)
ON CONFLICT (user_id, date) DO UPDATE
SET mood = EXCLUDED.mood,
    updated_at = now()
RETURNING date, mood;

-- name: DeleteMood :exec
DELETE FROM mood_checkins WHERE user_id = $1 AND date = $2;

-- name: ListMoods :many
SELECT date, mood
FROM mood_checkins
WHERE user_id = sqlc.arg(user_id)
  AND date BETWEEN sqlc.arg(from_date) AND sqlc.arg(to_date)
ORDER BY date;
