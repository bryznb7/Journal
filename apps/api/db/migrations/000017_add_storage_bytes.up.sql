ALTER TABLE users ADD COLUMN storage_bytes bigint NOT NULL DEFAULT 0;

CREATE FUNCTION count_storage_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    size text := CASE TG_TABLE_NAME
        WHEN 'daily_entries' THEN 'coalesce(octet_length(content), 0)'
        WHEN 'journal_versions' THEN 'coalesce(octet_length(content), 0)'
        WHEN 'thoughts' THEN 'coalesce(octet_length(title), 0) + coalesce(octet_length(content), 0)'
        WHEN 'wishlist_items' THEN 'coalesce(octet_length(title), 0) + coalesce(octet_length(notes), 0) + coalesce(octet_length(category), 0)'
        WHEN 'thought_types' THEN 'coalesce(octet_length(name), 0)'
    END;
    changes text[] := '{}';
BEGIN
    IF current_setting('daybook.recount_storage', true) = 'on' THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'DELETE' THEN
        IF NOT EXISTS (SELECT FROM old_rows) THEN
            RETURN NULL;
        END IF;
    ELSIF NOT EXISTS (SELECT FROM new_rows) THEN
        RETURN NULL;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        changes := changes || format('SELECT user_id, %s + 256 AS bytes FROM new_rows', size);
    END IF;
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        changes := changes || format('SELECT user_id, -(%s + 256) AS bytes FROM old_rows', size);
    END IF;
    EXECUTE format(
        'UPDATE users SET storage_bytes = users.storage_bytes + change.bytes'
        ' FROM (SELECT user_id, sum(bytes) AS bytes FROM (%s) AS changed GROUP BY user_id) AS change'
        ' WHERE users.id = change.user_id AND change.bytes <> 0',
        array_to_string(changes, ' UNION ALL '));
    RETURN NULL;
END
$$;

CREATE TRIGGER daily_entries_storage_insert AFTER INSERT ON daily_entries REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER daily_entries_storage_update AFTER UPDATE ON daily_entries REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER daily_entries_storage_delete AFTER DELETE ON daily_entries REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER journal_versions_storage_insert AFTER INSERT ON journal_versions REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER journal_versions_storage_update AFTER UPDATE ON journal_versions REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER journal_versions_storage_delete AFTER DELETE ON journal_versions REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER thoughts_storage_insert AFTER INSERT ON thoughts REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER thoughts_storage_update AFTER UPDATE ON thoughts REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER thoughts_storage_delete AFTER DELETE ON thoughts REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER wishlist_items_storage_insert AFTER INSERT ON wishlist_items REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER wishlist_items_storage_update AFTER UPDATE ON wishlist_items REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER wishlist_items_storage_delete AFTER DELETE ON wishlist_items REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER thought_types_storage_insert AFTER INSERT ON thought_types REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER thought_types_storage_update AFTER UPDATE ON thought_types REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();
CREATE TRIGGER thought_types_storage_delete AFTER DELETE ON thought_types REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION count_storage_bytes();

UPDATE users AS u SET storage_bytes = ((SELECT coalesce(sum(coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM daily_entries WHERE daily_entries.user_id = u.id)
      + (SELECT coalesce(sum(coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM journal_versions WHERE journal_versions.user_id = u.id)
      + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM thoughts WHERE thoughts.user_id = u.id)
      + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(notes), 0) + coalesce(octet_length(category), 0)), 0) + count(*) * 256 FROM wishlist_items WHERE wishlist_items.user_id = u.id)
      + (SELECT coalesce(sum(coalesce(octet_length(name), 0)), 0) + count(*) * 256 FROM thought_types WHERE thought_types.user_id = u.id))::bigint;
