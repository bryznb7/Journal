CREATE OR REPLACE FUNCTION count_storage_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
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

DROP FUNCTION plain_excerpt(text);
DROP FUNCTION is_envelope(text);
DROP FUNCTION plain_word_count(text);

ALTER TABLE thoughts DROP COLUMN words, DROP COLUMN excerpt;
ALTER TABLE journal_versions DROP COLUMN words, DROP COLUMN excerpt;
ALTER TABLE daily_entries DROP COLUMN words, DROP COLUMN excerpt;

UPDATE users AS u SET storage_bytes = ((SELECT coalesce(sum(coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM daily_entries WHERE daily_entries.user_id = u.id)
      + (SELECT coalesce(sum(coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM journal_versions WHERE journal_versions.user_id = u.id)
      + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(content), 0)), 0) + count(*) * 256 FROM thoughts WHERE thoughts.user_id = u.id)
      + (SELECT coalesce(sum(coalesce(octet_length(title), 0) + coalesce(octet_length(notes), 0) + coalesce(octet_length(category), 0)), 0) + count(*) * 256 FROM wishlist_items WHERE wishlist_items.user_id = u.id)
      + (SELECT coalesce(sum(coalesce(octet_length(name), 0)), 0) + count(*) * 256 FROM thought_types WHERE thought_types.user_id = u.id))::bigint;

ALTER TABLE wishlist_items DROP CONSTRAINT wishlist_items_category_check,
    ADD CONSTRAINT wishlist_items_category_check CHECK (char_length(btrim(category)) BETWEEN 1 AND 50);
ALTER TABLE wishlist_items DROP CONSTRAINT wishlist_items_title_check,
    ADD CONSTRAINT wishlist_items_title_check CHECK (char_length(btrim(title)) BETWEEN 1 AND 200);
ALTER TABLE thoughts DROP CONSTRAINT thoughts_title_check,
    ADD CONSTRAINT thoughts_title_check CHECK (title IS NULL OR char_length(title) <= 200);
ALTER TABLE thought_types DROP CONSTRAINT thought_types_name_check,
    ADD CONSTRAINT thought_types_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 50);
CREATE UNIQUE INDEX thought_types_user_ascii_name_unique
    ON thought_types (user_id, (translate(name, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') COLLATE "C"));

CREATE EXTENSION IF NOT EXISTS pg_trgm;
ALTER TABLE daily_entries
    ADD COLUMN search_vector tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, left(content, 200000))) STORED;
ALTER TABLE thoughts
    ADD COLUMN search_vector tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, left(coalesce(title, '') || ' ' || content, 200000))) STORED;
CREATE INDEX daily_entries_search_vector ON daily_entries USING gin (search_vector);
CREATE INDEX daily_entries_content_trgm ON daily_entries USING gin (lower(content) gin_trgm_ops);
CREATE INDEX thoughts_search_vector ON thoughts USING gin (search_vector);
CREATE INDEX thoughts_text_trgm ON thoughts USING gin (lower(coalesce(title, '')) gin_trgm_ops, lower(content) gin_trgm_ops);

ALTER TABLE account_tokens DROP CONSTRAINT account_tokens_pending_keys,
    DROP COLUMN pending_key_password, DROP COLUMN pending_password_hash;
ALTER TABLE users DROP CONSTRAINT users_keys_with_state,
    DROP COLUMN content_rev, DROP COLUMN key_recovery, DROP COLUMN key_password,
    DROP COLUMN key_version, DROP COLUMN encryption_state, DROP COLUMN auth_version;
