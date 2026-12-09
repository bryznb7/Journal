-- name: GetDailyEntry :one
SELECT date, content, words, excerpt, place, created_at, updated_at
FROM daily_entries
WHERE user_id = $1 AND date = $2;

-- name: SaveDailyEntry :one
INSERT INTO daily_entries (user_id, date, content, words, excerpt, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $6)
ON CONFLICT (user_id, date) DO UPDATE
SET content = EXCLUDED.content,
    words = EXCLUDED.words,
    excerpt = EXCLUDED.excerpt,
    updated_at = EXCLUDED.updated_at
RETURNING date, content, place, created_at, updated_at;

-- name: SetDayPlace :exec
INSERT INTO daily_entries (user_id, date, place, created_at, updated_at)
VALUES ($1, $2, $3, $4, $4)
ON CONFLICT (user_id, date) DO UPDATE
SET place = EXCLUDED.place;

-- name: ClearDayPlace :exec
UPDATE daily_entries
SET place = NULL
WHERE user_id = $1 AND date = $2 AND place IS NOT NULL;

-- name: HasJournalEntries :one
SELECT EXISTS (
    SELECT 1
    FROM daily_entries
    WHERE user_id = $1
      AND words > 0
);

-- name: ListJournalMonth :many
SELECT date
FROM daily_entries
WHERE user_id = $1
  AND date >= $2
  AND date < $3
  AND words > 0
ORDER BY date;

-- name: ListStreakEntries :many
SELECT date
FROM daily_entries
WHERE user_id = $1
  AND date <= $2
  AND words > 0
ORDER BY date DESC;

-- name: InsertJournalVersion :exec
INSERT INTO journal_versions (user_id, date, content, words, excerpt, saved_at, created_at)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: LatestJournalVersionCreatedAt :one
SELECT created_at
FROM journal_versions
WHERE user_id = $1 AND date = $2
ORDER BY id DESC
LIMIT 1;

-- name: PruneJournalVersions :exec
DELETE FROM journal_versions AS pruned
WHERE pruned.user_id = $1 AND pruned.date = $2
  AND pruned.id NOT IN (
      SELECT kept.id
      FROM journal_versions kept
      WHERE kept.user_id = $1 AND kept.date = $2
      ORDER BY kept.id DESC
      LIMIT $3
  );

-- name: ListJournalVersions :many
SELECT content, saved_at
FROM journal_versions
WHERE user_id = $1 AND date = $2
ORDER BY id DESC
LIMIT $3;

-- name: ListJournalVersionIDs :many
SELECT id
FROM journal_versions
WHERE user_id = $1 AND date = $2
ORDER BY id DESC
LIMIT $3;

-- name: GetJournalVersion :one
SELECT id, saved_at, content
FROM journal_versions
WHERE user_id = $1 AND date = $2 AND id = $3;

-- name: ListJournalVersionPreviews :many
SELECT id, saved_at, words, excerpt
FROM journal_versions
WHERE user_id = $1 AND date = $2
ORDER BY id DESC
LIMIT $3;

-- name: DeleteJournalVersions :exec
DELETE FROM journal_versions
WHERE user_id = $1 AND date = $2;

-- name: ListDailyEntriesByDates :many
SELECT date, octet_length(content)::bigint AS content_bytes, octet_length(excerpt)::bigint AS excerpt_bytes, words
FROM daily_entries
WHERE user_id = sqlc.arg(user_id) AND date = ANY(sqlc.arg(dates)::date[]);

-- name: CopyJournalVersionsForDates :exec
INSERT INTO journal_versions (user_id, date, content, words, excerpt, saved_at, created_at)
SELECT stored.user_id, stored.date, stored.content, stored.words, stored.excerpt, stored.updated_at, GREATEST(stored.updated_at, sqlc.arg(created_at)::timestamptz)
FROM daily_entries AS stored
WHERE stored.user_id = sqlc.arg(user_id)::bigint AND stored.date = ANY(sqlc.arg(dates)::date[])
ORDER BY stored.date;

-- name: PruneJournalVersionsForDates :exec
DELETE FROM journal_versions AS pruned
WHERE pruned.user_id = sqlc.arg(user_id)::bigint
  AND pruned.id IN (
      SELECT ranked.id
      FROM (
          SELECT kept.id, row_number() OVER (PARTITION BY kept.date ORDER BY kept.id DESC) AS position
          FROM journal_versions AS kept
          WHERE kept.user_id = sqlc.arg(user_id)::bigint AND kept.date = ANY(sqlc.arg(dates)::date[])
      ) AS ranked
      WHERE ranked.position > sqlc.arg(keep)::bigint
  );

-- name: ImportDailyEntries :exec
INSERT INTO daily_entries (user_id, date, content, words, excerpt, created_at, updated_at)
SELECT sqlc.arg(user_id)::bigint, imported.date, imported.content, imported.words, imported.excerpt, sqlc.arg(now)::timestamptz, sqlc.arg(now)::timestamptz
FROM (SELECT unnest(sqlc.arg(dates)::date[]) AS date, unnest(sqlc.arg(contents)::text[]) AS content,
             unnest(sqlc.arg(words)::integer[]) AS words, unnest(sqlc.arg(excerpts)::text[]) AS excerpt) AS imported
ON CONFLICT (user_id, date) DO UPDATE
SET content = EXCLUDED.content,
    words = EXCLUDED.words,
    excerpt = EXCLUDED.excerpt,
    updated_at = GREATEST(daily_entries.updated_at, EXCLUDED.updated_at);
