-- name: ListDashboardEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = $1 AND date >= $2 AND date < $3
  AND btrim(content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
ORDER BY date;

-- name: ListWrittenDates :many
SELECT date
FROM daily_entries
WHERE user_id = $1
  AND btrim(content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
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
WHERE user_id = sqlc.arg(user_id)
  AND (sqlc.narg(pattern)::text IS NULL
       OR lower(content) LIKE sqlc.narg(pattern)::text ESCAPE '\'
       OR (sqlc.narg(tsq)::text IS NOT NULL
           AND search_vector @@ to_tsquery('simple'::regconfig, sqlc.narg(tsq)::text)))
  AND (sqlc.narg(from_date)::date IS NULL OR date >= sqlc.narg(from_date)::date)
  AND (sqlc.narg(to_date)::date IS NULL OR date <= sqlc.narg(to_date)::date)
  AND (sqlc.narg(tag_pattern)::text IS NULL OR content ~* sqlc.narg(tag_pattern)::text)
ORDER BY coalesce(ts_rank(search_vector, to_tsquery('simple'::regconfig, sqlc.narg(tsq)::text)), 0) DESC,
         updated_at DESC, date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: SearchAllThoughts :many
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (sqlc.narg(pattern)::text IS NULL
       OR thoughts.id IN (
           SELECT matching.id
           FROM thoughts AS matching
           WHERE matching.user_id = sqlc.arg(user_id)
             AND (lower(coalesce(matching.title, '')) LIKE sqlc.narg(pattern)::text ESCAPE '\'
                  OR lower(matching.content) LIKE sqlc.narg(pattern)::text ESCAPE '\'
                  OR (sqlc.narg(tsq)::text IS NOT NULL
                      AND matching.search_vector @@ to_tsquery('simple'::regconfig, sqlc.narg(tsq)::text)))
           UNION ALL
           SELECT typed.id
           FROM thoughts AS typed
           JOIN thought_types AS matching_types ON matching_types.user_id = typed.user_id AND matching_types.id = typed.type_id
           WHERE typed.user_id = sqlc.arg(user_id)
             AND lower(matching_types.name) LIKE sqlc.narg(pattern)::text ESCAPE '\'))
  AND (sqlc.narg(created_from)::timestamptz IS NULL OR thoughts.created_at >= sqlc.narg(created_from)::timestamptz)
  AND (sqlc.narg(created_to)::timestamptz IS NULL OR thoughts.created_at < sqlc.narg(created_to)::timestamptz)
  AND (sqlc.narg(tag_pattern)::text IS NULL
       OR coalesce(thoughts.title, '') ~* sqlc.narg(tag_pattern)::text
       OR thoughts.content ~* sqlc.narg(tag_pattern)::text)
ORDER BY coalesce(ts_rank(thoughts.search_vector, to_tsquery('simple'::regconfig, sqlc.narg(tsq)::text)), 0) DESC,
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
  AND btrim(content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
ORDER BY date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListNextMemoryEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND date < sqlc.arg(before_date)
  AND btrim(content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
ORDER BY date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListFirstMemoryThoughts :many
SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (btrim(coalesce(thoughts.title, ''), E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
       OR btrim(thoughts.content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> '')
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
  AND (btrim(coalesce(thoughts.title, ''), E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
       OR btrim(thoughts.content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> '')
ORDER BY thoughts.created_at DESC, thoughts.id DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: GetOnThisDayBounds :one
SELECT (SELECT min(date) FROM daily_entries WHERE daily_entries.user_id = sqlc.arg(user_id))::date AS first_date,
       (SELECT max(date) FROM daily_entries WHERE daily_entries.user_id = sqlc.arg(user_id))::date AS last_date,
       (SELECT min(created_at) FROM thoughts WHERE thoughts.user_id = sqlc.arg(user_id))::timestamptz AS first_created_at,
       (SELECT max(created_at) FROM thoughts WHERE thoughts.user_id = sqlc.arg(user_id))::timestamptz AS last_created_at;

-- name: ListOnThisDayEntries :many
SELECT date, content
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND date = ANY(sqlc.arg(dates)::date[])
  AND btrim(content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
ORDER BY date DESC
LIMIT 21;

-- name: ListOnThisDayThoughts :many
SELECT matches.id, matches.title, matches.content, matches.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM unnest(sqlc.arg(spans)::tstzrange[]) AS spans (span)
CROSS JOIN LATERAL (
    SELECT thoughts.id, thoughts.user_id, thoughts.type_id, thoughts.title, thoughts.content, thoughts.created_at
    FROM thoughts
    WHERE thoughts.user_id = sqlc.arg(user_id)
      AND thoughts.created_at >= lower(spans.span) AND thoughts.created_at < upper(spans.span)
      AND thoughts.created_at < sqlc.arg(before)
      AND to_char(thoughts.created_at AT TIME ZONE sqlc.arg(time_zone)::text, 'MM-DD') = ANY(sqlc.arg(days)::text[])
      AND (btrim(coalesce(thoughts.title, ''), E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> ''
           OR btrim(thoughts.content, E'\t\n\x0b\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279) || chr(133)) <> '')
    ORDER BY thoughts.created_at DESC, thoughts.id DESC
    LIMIT 21
) AS matches
LEFT JOIN thought_types ON thought_types.user_id = matches.user_id AND thought_types.id = matches.type_id
ORDER BY matches.created_at DESC, matches.id DESC
LIMIT 21;
