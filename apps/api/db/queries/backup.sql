-- name: BackupDailyEntries :many
SELECT date, content, words, excerpt, place, created_at, updated_at
FROM daily_entries
WHERE user_id = $1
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

-- name: BackupNewestChange :one
SELECT greatest(
    (SELECT max(updated_at) FROM daily_entries WHERE daily_entries.user_id = $1),
    (SELECT max(updated_at) FROM thoughts WHERE thoughts.user_id = $1),
    (SELECT max(updated_at) FROM wishlist_items WHERE wishlist_items.user_id = $1)
)::timestamptz AS newest;

-- name: BackupDailyEntryMarks :many
SELECT date,
       (CASE WHEN left(content_start, 3) = 'e1.' THEN content_start ELSE content END)::text AS content, words,
       (CASE WHEN left(excerpt, 3) = 'e1.' THEN left(excerpt, 19) ELSE excerpt END)::text AS excerpt, place, created_at, updated_at,
       octet_length(content) AS content_bytes
FROM (SELECT *, left(content, 19) AS content_start FROM daily_entries WHERE user_id = $1 OFFSET 0) AS started
ORDER BY date;

-- name: BackupThoughtMarks :many
SELECT id, type_id, title,
       (CASE WHEN left(content_start, 3) = 'e1.' THEN content_start ELSE content END)::text AS content, words,
       (CASE WHEN left(excerpt, 3) = 'e1.' THEN left(excerpt, 19) ELSE excerpt END)::text AS excerpt, place, created_at, updated_at,
       octet_length(content) AS content_bytes
FROM (SELECT *, left(content, 19) AS content_start FROM thoughts WHERE user_id = $1 OFFSET 0) AS started
ORDER BY id;

-- name: BackupChangedDailyEntries :many
SELECT date, content, words, excerpt, place, created_at, updated_at
FROM daily_entries
WHERE user_id = @user_id AND date = ANY(@dates::date[])
ORDER BY date;

-- name: BackupChangedThoughts :many
SELECT id, type_id, title, content, words, excerpt, place, created_at, updated_at
FROM thoughts
WHERE user_id = @user_id AND id = ANY(@ids::bigint[])
ORDER BY id;
