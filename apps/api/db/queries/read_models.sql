-- name: ListDashboardEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = $1 AND date >= $2 AND date < $3
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
ORDER BY date;

-- name: ListRecentThoughts :many
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = $1
ORDER BY thoughts.updated_at DESC, thoughts.id DESC
LIMIT 3;

-- name: ListDashboardWishlist :many
SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at
FROM wishlist_items
WHERE user_id = $1;

-- name: SearchJournal :many
SELECT date, content, created_at, updated_at
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND lower(content) LIKE sqlc.arg(pattern)::text ESCAPE '\'
ORDER BY updated_at DESC, date DESC
LIMIT 10;

-- name: SearchAllThoughts :many
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (lower(coalesce(thoughts.title, '')) LIKE sqlc.arg(pattern)::text ESCAPE '\'
       OR lower(thoughts.content) LIKE sqlc.arg(pattern)::text ESCAPE '\'
       OR lower(coalesce(thought_types.name, '')) LIKE sqlc.arg(pattern)::text ESCAPE '\')
ORDER BY thoughts.updated_at DESC, thoughts.id DESC
LIMIT 10;

-- name: SearchWishlist :many
SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at
FROM wishlist_items
WHERE user_id = sqlc.arg(user_id)
  AND (lower(title) LIKE sqlc.arg(pattern)::text ESCAPE '\'
       OR lower(notes) LIKE sqlc.arg(pattern)::text ESCAPE '\'
       OR lower(category) LIKE sqlc.arg(pattern)::text ESCAPE '\')
ORDER BY updated_at DESC, id DESC
LIMIT 10;

-- name: ListFirstMemoryEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = sqlc.arg(user_id)
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
ORDER BY date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListNextMemoryEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND date < sqlc.arg(before_date)
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
ORDER BY date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListFirstMemoryThoughts :many
SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (btrim(coalesce(thoughts.title, ''), E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
       OR btrim(thoughts.content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> '')
ORDER BY thoughts.created_at DESC, thoughts.id DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListNextMemoryThoughts :many
SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (thoughts.created_at < sqlc.arg(before_created_at)
       OR (thoughts.created_at = sqlc.arg(before_created_at) AND thoughts.id < sqlc.arg(before_id)))
  AND (btrim(coalesce(thoughts.title, ''), E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
       OR btrim(thoughts.content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> '')
ORDER BY thoughts.created_at DESC, thoughts.id DESC
LIMIT sqlc.arg(row_limit)::int;
