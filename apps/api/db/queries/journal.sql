-- name: GetDailyEntry :one
SELECT date, content, created_at, updated_at
FROM daily_entries
WHERE user_id = $1 AND date = $2;

-- name: SaveDailyEntry :one
INSERT INTO daily_entries (user_id, date, content, created_at, updated_at)
VALUES ($1, $2, $3, $4, $4)
ON CONFLICT (user_id, date) DO UPDATE
SET content = EXCLUDED.content,
    updated_at = EXCLUDED.updated_at
RETURNING date, content, created_at, updated_at;

-- name: HasJournalEntries :one
SELECT EXISTS (
    SELECT 1
    FROM daily_entries
    WHERE user_id = $1
      AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
);

-- name: ListJournalMonth :many
SELECT date
FROM daily_entries
WHERE user_id = $1
  AND date >= $2
  AND date < $3
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
ORDER BY date;

-- name: ListStreakEntries :many
SELECT date
FROM daily_entries
WHERE user_id = $1
  AND date <= $2
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
ORDER BY date DESC;
