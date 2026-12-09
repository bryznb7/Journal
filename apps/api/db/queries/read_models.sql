-- name: ListDashboardEntries :many
SELECT date, words
FROM daily_entries
WHERE user_id = $1 AND date >= $2 AND date < $3
  AND words > 0
ORDER BY date;

-- name: ListWrittenDates :many
SELECT date
FROM daily_entries
WHERE user_id = $1
  AND words > 0
ORDER BY date;

-- name: ListRecentThoughts :many
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.place, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = $1
ORDER BY thoughts.updated_at DESC, thoughts.id DESC
LIMIT 3;

-- name: ListDashboardWishlist :many
SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at
FROM wishlist_items
WHERE user_id = $1;

-- name: ListFirstMemoryEntries :many
SELECT date, words, excerpt
FROM daily_entries
WHERE user_id = sqlc.arg(user_id)
  AND words > 0
ORDER BY date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListNextMemoryEntries :many
SELECT date, words, excerpt
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND date < sqlc.arg(before_date)
  AND words > 0
ORDER BY date DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListFirstMemoryThoughts :many
SELECT thoughts.id, thoughts.title, thoughts.excerpt, thoughts.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND thoughts.words > 0
ORDER BY thoughts.created_at DESC, thoughts.id DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: ListNextMemoryThoughts :many
SELECT thoughts.id, thoughts.title, thoughts.excerpt, thoughts.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (thoughts.created_at < sqlc.arg(before_created_at)
       OR (thoughts.created_at = sqlc.arg(before_created_at) AND thoughts.id < sqlc.arg(before_id)))
  AND thoughts.words > 0
ORDER BY thoughts.created_at DESC, thoughts.id DESC
LIMIT sqlc.arg(row_limit)::int;

-- name: GetOnThisDayBounds :one
SELECT (SELECT min(date) FROM daily_entries WHERE daily_entries.user_id = sqlc.arg(user_id))::date AS first_date,
       (SELECT max(date) FROM daily_entries WHERE daily_entries.user_id = sqlc.arg(user_id))::date AS last_date,
       (SELECT min(created_at) FROM thoughts WHERE thoughts.user_id = sqlc.arg(user_id))::timestamptz AS first_created_at,
       (SELECT max(created_at) FROM thoughts WHERE thoughts.user_id = sqlc.arg(user_id))::timestamptz AS last_created_at;

-- name: ListOnThisDayEntries :many
SELECT date, words, excerpt
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND date = ANY(sqlc.arg(dates)::date[])
  AND words > 0
ORDER BY date DESC
LIMIT 21;

-- name: ListOnThisDayThoughts :many
SELECT matches.id, matches.title, matches.excerpt, matches.created_at,
       coalesce(thought_types.name, 'Uncategorized')::text AS type_name
FROM unnest(sqlc.arg(spans)::tstzrange[]) AS spans (span)
CROSS JOIN LATERAL (
    SELECT thoughts.id, thoughts.user_id, thoughts.type_id, thoughts.title, thoughts.excerpt, thoughts.created_at
    FROM thoughts
    WHERE thoughts.user_id = sqlc.arg(user_id)
      AND thoughts.created_at >= lower(spans.span) AND thoughts.created_at < upper(spans.span)
      AND thoughts.created_at < sqlc.arg(before)
      AND to_char(thoughts.created_at AT TIME ZONE sqlc.arg(time_zone)::text, 'MM-DD') = ANY(sqlc.arg(days)::text[])
      AND thoughts.words > 0
    ORDER BY thoughts.created_at DESC, thoughts.id DESC
    LIMIT 21
) AS matches
LEFT JOIN thought_types ON thought_types.user_id = matches.user_id AND thought_types.id = matches.type_id
ORDER BY matches.created_at DESC, matches.id DESC
LIMIT 21;
