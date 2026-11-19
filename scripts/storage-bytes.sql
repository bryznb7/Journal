-- Read-only storage numbers for checking the per-account cap. Aggregates only: no ids, no per-user rows.
-- Run through stdin (the file is not inside the db container, so never with -f):
--   dc exec -T db psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/storage-bytes.sql
-- Output: storage|<max_account_bytes>|<accounts_over_30MiB>|<max_account_version_bytes>
-- Each account's bytes use the same five expressions as UserStorageBytes in apps/api/db/queries/storage.sql.
\set QUIET on
BEGIN READ ONLY;
WITH per_user AS (
  SELECT ((SELECT coalesce(sum(coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM daily_entries WHERE daily_entries.user_id = u.id)
        + (SELECT coalesce(sum(coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM journal_versions WHERE journal_versions.user_id = u.id)
        + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM thoughts WHERE thoughts.user_id = u.id)
        + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(notes), 0) + coalesce(octet_length(category), 0)), 0) + count(*) * 256 FROM wishlist_items WHERE wishlist_items.user_id = u.id)
        + (SELECT coalesce(sum(coalesce(octet_length(name), 0)), 0) + count(*) * 256 FROM thought_types WHERE thought_types.user_id = u.id))::bigint AS bytes,
    (SELECT coalesce(sum(coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM journal_versions WHERE journal_versions.user_id = u.id)::bigint AS version_bytes
  FROM users u
)
SELECT 'storage', coalesce(max(bytes), 0), count(*) FILTER (WHERE bytes > 30 * 1024 * 1024), coalesce(max(version_bytes), 0) FROM per_user;
COMMIT;
