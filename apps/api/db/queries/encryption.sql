-- name: GetEncryptionKeys :one
SELECT encryption_state, key_version, key_password, key_recovery FROM users WHERE id = $1;

-- name: LockEncryptionState :one
SELECT encryption_state FROM users WHERE id = $1 FOR UPDATE;

-- name: JournalIsEmpty :one
SELECT NOT EXISTS (SELECT 1 FROM daily_entries d WHERE d.user_id = $1)
    AND NOT EXISTS (SELECT 1 FROM thoughts t WHERE t.user_id = $1)
    AND NOT EXISTS (SELECT 1 FROM wishlist_items w WHERE w.user_id = $1);

-- name: DeleteThoughtTypes :exec
DELETE FROM thought_types WHERE user_id = $1;

-- name: InsertThoughtTypes :exec
INSERT INTO thought_types (user_id, name)
SELECT @user_id::bigint, type_name FROM unnest(@names::text[]) WITH ORDINALITY AS given(type_name, position) ORDER BY position;

-- name: SetEncryptionKeys :execrows
UPDATE users SET encryption_state = @state, key_version = 1, key_password = @key_password, key_recovery = @key_recovery
WHERE id = @id AND encryption_state = 'none';

-- name: FinishEncryption :execrows
UPDATE users SET encryption_state = 'on' WHERE id = $1 AND encryption_state = 'migrating';

-- name: CountPlainRows :one
SELECT ((SELECT count(*) FROM daily_entries d WHERE d.user_id = $1 AND NOT is_envelope(d.content))
    + (SELECT count(*) FROM journal_versions v WHERE v.user_id = $1 AND NOT is_envelope(v.content))
    + (SELECT count(*) FROM thoughts t WHERE t.user_id = $1 AND (NOT is_envelope(t.content) OR (t.title IS NOT NULL AND NOT is_envelope(t.title))))
    + (SELECT count(*) FROM thought_types y WHERE y.user_id = $1 AND NOT is_envelope(y.name))
    + (SELECT count(*) FROM wishlist_items w WHERE w.user_id = $1 AND (NOT is_envelope(w.title) OR NOT is_envelope(w.category) OR (w.notes <> '' AND NOT is_envelope(w.notes))))
    )::bigint AS plain_rows;

-- name: CountAllRows :one
SELECT ((SELECT count(*) FROM daily_entries d WHERE d.user_id = $1)
    + (SELECT count(*) FROM journal_versions v WHERE v.user_id = $1)
    + (SELECT count(*) FROM thoughts t WHERE t.user_id = $1)
    + (SELECT count(*) FROM thought_types y WHERE y.user_id = $1)
    + (SELECT count(*) FROM wishlist_items w WHERE w.user_id = $1)
    )::bigint AS all_rows;

-- name: ListPlainEntries :many
SELECT page.date, page.content, page.updated_at FROM (
    SELECT d.date, d.content, d.updated_at, sum(octet_length(d.content)) OVER (ORDER BY d.date) - octet_length(d.content) AS before
    FROM daily_entries d WHERE d.user_id = @user_id AND d.date > @after::date AND NOT is_envelope(d.content)
) AS page WHERE page.before < @budget::bigint ORDER BY page.date LIMIT 500;

-- name: ListPlainVersions :many
SELECT page.id, page.date, page.content FROM (
    SELECT v.id, v.date, v.content, sum(octet_length(v.content)) OVER (ORDER BY v.id) - octet_length(v.content) AS before
    FROM journal_versions v WHERE v.user_id = @user_id AND v.id > @after::bigint AND NOT is_envelope(v.content)
) AS page WHERE page.before < @budget::bigint ORDER BY page.id LIMIT 500;

-- name: ListPlainThoughts :many
SELECT page.id, page.title, page.content, page.updated_at FROM (
    SELECT t.id, t.title, t.content, t.updated_at, sum(octet_length(t.content)) OVER (ORDER BY t.id) - octet_length(t.content) AS before
    FROM thoughts t WHERE t.user_id = @user_id AND t.id > @after::bigint AND (NOT is_envelope(t.content) OR (t.title IS NOT NULL AND NOT is_envelope(t.title)))
) AS page WHERE page.before < @budget::bigint ORDER BY page.id LIMIT 500;

-- name: ListPlainTypes :many
SELECT y.id, y.name FROM thought_types y
WHERE y.user_id = @user_id AND y.id > @after::bigint AND NOT is_envelope(y.name) ORDER BY y.id LIMIT 500;

-- name: ListPlainWishlist :many
SELECT w.id, w.title, w.notes, w.category, w.updated_at FROM wishlist_items w
WHERE w.user_id = @user_id AND w.id > @after::bigint AND (NOT is_envelope(w.title) OR NOT is_envelope(w.category) OR (w.notes <> '' AND NOT is_envelope(w.notes)))
ORDER BY w.id LIMIT 500;

-- name: SealEntry :execrows
UPDATE daily_entries SET content = @content, excerpt = @excerpt, words = @words
WHERE user_id = @user_id AND date = @date AND updated_at = @updated_at AND NOT is_envelope(content);

-- name: SealVersion :execrows
UPDATE journal_versions SET content = @content, excerpt = @excerpt, words = @words
WHERE user_id = @user_id AND id = @id AND NOT is_envelope(content);

-- name: SealThought :execrows
UPDATE thoughts SET title = @title, content = @content, excerpt = @excerpt, words = @words
WHERE user_id = @user_id AND id = @id AND updated_at = @updated_at AND (NOT is_envelope(content) OR (title IS NOT NULL AND NOT is_envelope(title)));

-- name: SealType :execrows
UPDATE thought_types SET name = @name WHERE user_id = @user_id AND id = @id AND NOT is_envelope(name);

-- name: SealWish :execrows
UPDATE wishlist_items SET title = @title, notes = @notes, category = @category
WHERE user_id = @user_id AND id = @id AND updated_at = @updated_at AND (NOT is_envelope(title) OR NOT is_envelope(category) OR (notes <> '' AND NOT is_envelope(notes)));
