-- name: BackupDailyEntries :many
SELECT date, content, words, excerpt, place, created_at, updated_at
FROM daily_entries
WHERE user_id = $1
ORDER BY date;

-- name: ExportDaysInRange :many
SELECT date, content, words, excerpt, place, created_at, updated_at
FROM daily_entries
WHERE user_id = @user_id AND date BETWEEN @from_date AND @to_date
ORDER BY date;

-- name: BackupThoughtTypes :many
SELECT id, name
FROM thought_types
WHERE user_id = $1
ORDER BY id;

-- name: BackupThoughts :many
SELECT id, type_id, title, content, words, excerpt, place, created_at, updated_at
FROM thoughts
WHERE user_id = $1
ORDER BY id;

-- name: BackupWishlistItems :many
SELECT id, title, notes, timeframe, category, progress, starts_on, ends_on,
       completed_at, dropped_at, created_at, updated_at
FROM wishlist_items
WHERE user_id = $1
ORDER BY id;

-- name: LockBackupUser :one
SELECT id
FROM users
WHERE id = $1
FOR UPDATE;

-- name: ClearBackupThoughts :exec
DELETE FROM thoughts WHERE user_id = $1;

-- name: ClearBackupWishlistItems :exec
DELETE FROM wishlist_items WHERE user_id = $1;

-- name: ClearBackupThoughtTypes :exec
DELETE FROM thought_types WHERE user_id = $1;

-- name: ClearBackupDailyEntries :exec
DELETE FROM daily_entries WHERE user_id = $1;

-- name: RestoreDailyEntry :exec
INSERT INTO daily_entries (user_id, date, content, words, excerpt, place, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: RestoreThoughtType :one
INSERT INTO thought_types (user_id, name)
VALUES ($1, $2)
RETURNING id;

-- name: RestoreThought :exec
INSERT INTO thoughts (user_id, type_id, title, content, words, excerpt, place, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);

-- name: RestoreWishlistItem :exec
INSERT INTO wishlist_items (
    user_id, title, notes, timeframe, category, progress, starts_on, ends_on,
    completed_at, dropped_at, created_at, updated_at
)
VALUES ($1, $2, $3, 'custom', $4, $5, $6, $7, $8, $9, $10, $11);

-- name: RestoreSettings :exec
UPDATE app_settings
SET appearance_mode = $2, accent_color = $3, birth_date = $4
WHERE user_id = $1;
