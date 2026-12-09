ALTER TABLE daily_entries
    ADD COLUMN place text CONSTRAINT daily_entries_place_check CHECK (place IS NULL OR (is_envelope(place) AND octet_length(place) <= 1500));
ALTER TABLE thoughts
    ADD COLUMN place text CONSTRAINT thoughts_place_check CHECK (place IS NULL OR (is_envelope(place) AND octet_length(place) <= 1500));

CREATE OR REPLACE FUNCTION count_storage_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    size text := CASE TG_TABLE_NAME
        WHEN 'daily_entries' THEN 'coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0) + coalesce(octet_length(place), 0)'
        WHEN 'journal_versions' THEN 'coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0)'
        WHEN 'thoughts' THEN 'coalesce(octet_length(title), 0) + coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0) + coalesce(octet_length(place), 0)'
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
        'UPDATE users SET storage_bytes = users.storage_bytes + change.bytes, content_rev = users.content_rev + 1'
        ' FROM (SELECT user_id, sum(bytes) AS bytes FROM (%s) AS changed GROUP BY user_id) AS change'
        ' WHERE users.id = change.user_id',
        array_to_string(changes, ' UNION ALL '));
    RETURN NULL;
END
$$;
