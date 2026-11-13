-- name: ListDashboardEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = $1 AND date >= $2 AND date < $3
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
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
-- shortcut: per-user to_tsvector at query time; add expression GIN indexes on these exact expressions if one account's search passes ~200 ms
SELECT date, content, created_at, updated_at
FROM daily_entries
WHERE user_id = sqlc.arg(user_id)
  AND (sqlc.narg(pattern)::text IS NULL
       OR lower(content) LIKE sqlc.narg(pattern)::text ESCAPE '\'
       OR (sqlc.narg(tsq)::text IS NOT NULL
           AND to_tsvector('simple'::regconfig, left(content, 200000)) @@ to_tsquery('simple'::regconfig, sqlc.narg(tsq)::text)))
  AND (sqlc.narg(from_date)::date IS NULL OR date >= sqlc.narg(from_date)::date)
  AND (sqlc.narg(to_date)::date IS NULL OR date <= sqlc.narg(to_date)::date)
  AND (sqlc.narg(tag_pattern)::text IS NULL OR content ~* sqlc.narg(tag_pattern)::text)
ORDER BY coalesce(ts_rank(to_tsvector('simple'::regconfig, left(content, 200000)), to_tsquery('simple'::regconfig, sqlc.narg(tsq)::text)), 0) DESC,
         updated_at DESC, date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: SearchAllThoughts :many
-- shortcut: per-user to_tsvector at query time; add expression GIN indexes on these exact expressions if one account's search passes ~200 ms
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (sqlc.narg(pattern)::text IS NULL
       OR lower(coalesce(thoughts.title, '')) LIKE sqlc.narg(pattern)::text ESCAPE '\'
       OR lower(thoughts.content) LIKE sqlc.narg(pattern)::text ESCAPE '\'
       OR lower(coalesce(thought_types.name, '')) LIKE sqlc.narg(pattern)::text ESCAPE '\'
       OR (sqlc.narg(tsq)::text IS NOT NULL
           AND to_tsvector('simple'::regconfig, left(coalesce(thoughts.title, '') || ' ' || thoughts.content, 200000)) @@ to_tsquery('simple'::regconfig, sqlc.narg(tsq)::text)))
  AND (sqlc.narg(created_from)::timestamptz IS NULL OR thoughts.created_at >= sqlc.narg(created_from)::timestamptz)
  AND (sqlc.narg(created_to)::timestamptz IS NULL OR thoughts.created_at < sqlc.narg(created_to)::timestamptz)
  AND (sqlc.narg(tag_pattern)::text IS NULL
       OR coalesce(thoughts.title, '') ~* sqlc.narg(tag_pattern)::text
       OR thoughts.content ~* sqlc.narg(tag_pattern)::text)
ORDER BY coalesce(ts_rank(to_tsvector('simple'::regconfig, left(coalesce(thoughts.title, '') || ' ' || thoughts.content, 200000)), to_tsquery('simple'::regconfig, sqlc.narg(tsq)::text)), 0) DESC,
         thoughts.updated_at DESC, thoughts.id DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: SearchWishlist :many
SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at
FROM wishlist_items
WHERE user_id = sqlc.arg(user_id)
  AND (lower(title) LIKE sqlc.arg(pattern)::text ESCAPE '\'
       OR lower(notes) LIKE sqlc.arg(pattern)::text ESCAPE '\'
       OR lower(category) LIKE sqlc.arg(pattern)::text ESCAPE '\')
ORDER BY updated_at DESC, id DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListFirstMemoryEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = sqlc.arg(user_id)
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
ORDER BY date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListNextMemoryEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND date < sqlc.arg(before_date)
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
ORDER BY date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListFirstMemoryThoughts :many
SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (btrim(coalesce(thoughts.title, ''), E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
       OR btrim(thoughts.content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> '')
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
  AND (btrim(coalesce(thoughts.title, ''), E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
       OR btrim(thoughts.content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> '')
ORDER BY thoughts.created_at DESC, thoughts.id DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListOnThisDayEntries :many
-- shortcut: per-user scan, switch to per-year range ORs if one account passes ~10k rows
SELECT date, content
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND date < sqlc.arg(before_date)
  AND to_char(date, 'MM-DD') = ANY(sqlc.arg(days)::text[])
  AND btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
ORDER BY date DESC
LIMIT 21;

-- name: ListOnThisDayThoughts :many
-- shortcut: per-user scan, switch to per-year range ORs if one account passes ~10k rows
SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND thoughts.created_at < sqlc.arg(before)
  AND to_char(thoughts.created_at AT TIME ZONE sqlc.arg(time_zone)::text, 'MM-DD') = ANY(sqlc.arg(days)::text[])
  AND (btrim(coalesce(thoughts.title, ''), E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
       OR btrim(thoughts.content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> '')
ORDER BY thoughts.created_at DESC, thoughts.id DESC
LIMIT 21;
