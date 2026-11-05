-- name: ListThoughtTypes :many
SELECT id, name
FROM thought_types
WHERE user_id = $1
ORDER BY translate(name, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') COLLATE "C", id;

-- name: GetThoughtType :one
SELECT id, name
FROM thought_types
WHERE user_id = $1 AND id = $2;

-- name: CreateThoughtType :one
INSERT INTO thought_types (user_id, name)
VALUES ($1, $2)
ON CONFLICT DO NOTHING
RETURNING id, name;

-- name: RenameThoughtType :one
UPDATE thought_types
SET name = $3
WHERE user_id = $1 AND id = $2
RETURNING id, name;

-- name: DeleteThoughtType :execrows
DELETE FROM thought_types
WHERE user_id = $1 AND id = $2;

-- name: TypeExists :one
SELECT EXISTS (
    SELECT 1 FROM thought_types WHERE user_id = $1 AND id = $2
);

-- name: GetThought :one
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = $1 AND thoughts.id = $2;

-- name: CreateThought :one
INSERT INTO thoughts (user_id, type_id, title, content, created_at, updated_at)
VALUES ($1, $2, $3, $4, $5, $5)
RETURNING id;

-- name: UpdateThought :one
UPDATE thoughts
SET type_id = $3, title = $4, content = $5, updated_at = $6
WHERE user_id = $1 AND id = $2
RETURNING id;

-- name: DeleteThought :execrows
DELETE FROM thoughts
WHERE user_id = $1 AND id = $2;

-- name: SearchThoughts :many
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND (lower(coalesce(thoughts.title, '')) LIKE sqlc.arg(pattern)::text ESCAPE '\'
       OR lower(thoughts.content) LIKE sqlc.arg(pattern)::text ESCAPE '\')
ORDER BY thoughts.updated_at DESC, thoughts.id DESC;

-- name: SearchThoughtsByType :many
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id) AND thoughts.type_id = sqlc.arg(type_id)
  AND (lower(coalesce(thoughts.title, '')) LIKE sqlc.arg(pattern)::text ESCAPE '\'
       OR lower(thoughts.content) LIKE sqlc.arg(pattern)::text ESCAPE '\')
ORDER BY thoughts.updated_at DESC, thoughts.id DESC;

-- name: ListThoughtsCreatedBetween :many
SELECT thoughts.id, thoughts.type_id, coalesce(thought_types.name, 'Uncategorized')::text AS type_name,
       thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
FROM thoughts
LEFT JOIN thought_types ON thought_types.user_id = thoughts.user_id AND thought_types.id = thoughts.type_id
WHERE thoughts.user_id = sqlc.arg(user_id)
  AND thoughts.created_at >= sqlc.arg(created_from)
  AND thoughts.created_at < sqlc.arg(created_to)
ORDER BY thoughts.created_at, thoughts.id;
