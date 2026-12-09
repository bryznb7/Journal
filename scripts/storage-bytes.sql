\set QUIET on
BEGIN READ ONLY;
WITH per_user AS (
  SELECT ((SELECT coalesce(sum(coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0) + coalesce(octet_length(place), 0)), 0) + count(*) * 256 FROM daily_entries WHERE daily_entries.user_id = u.id)
        + (SELECT coalesce(sum(coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0)), 0) + count(*) * 256 FROM journal_versions WHERE journal_versions.user_id = u.id)
        + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0) + coalesce(octet_length(place), 0)), 0) + count(*) * 256 FROM thoughts WHERE thoughts.user_id = u.id)
        + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(notes), 0) + coalesce(octet_length(category), 0)), 0) + count(*) * 256 FROM wishlist_items WHERE wishlist_items.user_id = u.id)
        + (SELECT coalesce(sum(coalesce(octet_length(name), 0)), 0) + count(*) * 256 FROM thought_types WHERE thought_types.user_id = u.id))::bigint AS bytes,
    (SELECT coalesce(sum(coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0)), 0) + count(*) * 256 FROM journal_versions WHERE journal_versions.user_id = u.id)::bigint AS version_bytes
  FROM users u
)
SELECT 'storage', coalesce(max(bytes), 0), count(*) FILTER (WHERE bytes > 42 * 1024 * 1024), coalesce(max(version_bytes), 0) FROM per_user;
COMMIT;
