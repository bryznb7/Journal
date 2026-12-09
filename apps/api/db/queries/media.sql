-- name: LockMediaBytes :one
SELECT media_bytes FROM users WHERE id = $1 FOR UPDATE;

-- name: ThoughtBelongsTo :one
SELECT EXISTS (SELECT 1 FROM thoughts WHERE user_id = $1 AND id = $2);

-- name: InsertMedia :one
INSERT INTO media (user_id, id, kind, entry_date, thought_id, bytes, thumb_bytes, meta, created_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (user_id, id) DO NOTHING
RETURNING id;

-- name: ListMediaForDate :many
SELECT id, kind, entry_date, thought_id, bytes, thumb_bytes, meta, created_at
FROM media WHERE user_id = $1 AND entry_date = $2
ORDER BY created_at, id;

-- name: ListMediaForThought :many
SELECT id, kind, entry_date, thought_id, bytes, thumb_bytes, meta, created_at
FROM media WHERE user_id = $1 AND thought_id = $2
ORDER BY created_at, id;

-- name: ListMediaForRange :many
SELECT id, kind, entry_date, thought_id, bytes, thumb_bytes, meta, created_at
FROM media WHERE user_id = $1 AND entry_date BETWEEN sqlc.arg(from_date)::date AND sqlc.arg(to_date)::date
ORDER BY entry_date, created_at, id;

-- name: ListAllMedia :many
SELECT id, kind, entry_date, thought_id, bytes, thumb_bytes, meta, created_at
FROM media WHERE user_id = $1
ORDER BY entry_date NULLS LAST, thought_id, created_at, id;

-- name: GetMedia :one
SELECT id, kind, entry_date, thought_id, bytes, thumb_bytes, meta, created_at
FROM media WHERE user_id = $1 AND id = $2;

-- name: DeleteMedia :execrows
DELETE FROM media WHERE user_id = $1 AND id = $2;

-- name: MediaIDs :many
SELECT id FROM media WHERE user_id = $1;

-- name: UserExists :one
SELECT EXISTS (SELECT 1 FROM users WHERE id = $1);

-- name: MediaUsage :one
SELECT media_bytes FROM users WHERE id = $1;
