-- name: UserStorageBytes :one
SELECT ((SELECT coalesce(sum(coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0) + coalesce(octet_length(place), 0)), 0) + count(*) * 256 FROM daily_entries WHERE daily_entries.user_id = $1)
      + (SELECT coalesce(sum(coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0)), 0) + count(*) * 256 FROM journal_versions WHERE journal_versions.user_id = $1)
      + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0) + coalesce(octet_length(place), 0)), 0) + count(*) * 256 FROM thoughts WHERE thoughts.user_id = $1)
      + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(notes), 0) + coalesce(octet_length(category), 0)), 0) + count(*) * 256 FROM wishlist_items WHERE wishlist_items.user_id = $1)
      + (SELECT coalesce(sum(coalesce(octet_length(name), 0)), 0) + count(*) * 256 FROM thought_types WHERE thought_types.user_id = $1))::bigint AS bytes;

-- name: LockStorageBytes :one
SELECT storage_bytes
FROM users
WHERE id = $1
FOR UPDATE;

-- name: StorageBytes :one
SELECT storage_bytes
FROM users
WHERE id = $1;

-- name: SetStorageBytes :exec
UPDATE users
SET storage_bytes = $2, content_rev = content_rev + 1
WHERE id = $1;

-- name: ContentRev :one
SELECT content_rev
FROM users
WHERE id = $1;
