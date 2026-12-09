ALTER TABLE users
    ADD COLUMN auth_version smallint NOT NULL DEFAULT 0 CHECK (auth_version IN (0, 1)),
    ADD COLUMN encryption_state text NOT NULL DEFAULT 'none' CHECK (encryption_state IN ('none', 'migrating', 'on')),
    ADD COLUMN key_version smallint CHECK (key_version = 1),
    ADD COLUMN key_password text CHECK (octet_length(key_password) BETWEEN 60 AND 200),
    ADD COLUMN key_recovery text CHECK (octet_length(key_recovery) BETWEEN 60 AND 200),
    ADD COLUMN content_rev bigint NOT NULL DEFAULT 0,
    ADD CONSTRAINT users_keys_with_state CHECK (
        (encryption_state = 'none') = (key_password IS NULL)
        AND (key_password IS NULL) = (key_recovery IS NULL)
        AND (key_password IS NULL) = (key_version IS NULL));
ALTER TABLE users ALTER COLUMN auth_version SET DEFAULT 1;

ALTER TABLE account_tokens
    ADD COLUMN pending_password_hash text,
    ADD COLUMN pending_key_password text CHECK (octet_length(pending_key_password) BETWEEN 60 AND 200),
    ADD CONSTRAINT account_tokens_pending_keys CHECK (pending_key_password IS NULL OR pending_password_hash IS NOT NULL);

DROP INDEX thoughts_text_trgm;
DROP INDEX thoughts_search_vector;
DROP INDEX daily_entries_content_trgm;
DROP INDEX daily_entries_search_vector;
ALTER TABLE thoughts DROP COLUMN search_vector;
ALTER TABLE daily_entries DROP COLUMN search_vector;
DROP EXTENSION IF EXISTS pg_trgm;

DROP INDEX thought_types_user_ascii_name_unique;
ALTER TABLE thought_types DROP CONSTRAINT thought_types_name_check,
    ADD CONSTRAINT thought_types_name_check CHECK (octet_length(name) BETWEEN 1 AND 400);
ALTER TABLE thoughts DROP CONSTRAINT thoughts_title_check,
    ADD CONSTRAINT thoughts_title_check CHECK (title IS NULL OR octet_length(title) BETWEEN 1 AND 1200);
ALTER TABLE wishlist_items DROP CONSTRAINT wishlist_items_title_check,
    ADD CONSTRAINT wishlist_items_title_check CHECK (octet_length(title) BETWEEN 1 AND 1200);
ALTER TABLE wishlist_items DROP CONSTRAINT wishlist_items_category_check,
    ADD CONSTRAINT wishlist_items_category_check CHECK (octet_length(category) BETWEEN 1 AND 400);

ALTER TABLE daily_entries
    ADD COLUMN words integer NOT NULL DEFAULT 0 CHECK (words >= 0),
    ADD COLUMN excerpt text NOT NULL DEFAULT '';
ALTER TABLE journal_versions
    ADD COLUMN words integer NOT NULL DEFAULT 0 CHECK (words >= 0),
    ADD COLUMN excerpt text NOT NULL DEFAULT '';
ALTER TABLE thoughts
    ADD COLUMN words integer NOT NULL DEFAULT 0 CHECK (words >= 0),
    ADD COLUMN excerpt text NOT NULL DEFAULT '';

CREATE FUNCTION plain_word_count(body text) RETURNS integer LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT coalesce(array_length(regexp_split_to_array(
        regexp_replace(body, '^[\t\n\v\f\r  \u0085  -     　﻿]+|[\t\n\v\f\r  \u0085  -     　﻿]+$', '', 'g'),
        '[\t\n\v\f\r  \u0085  -     　﻿]+'), 1), 0)
        * (regexp_replace(body, '[\t\n\v\f\r  \u0085  -     　﻿]+', '', 'g') <> '')::integer
$$;

CREATE FUNCTION plain_excerpt(body text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT CASE WHEN char_length(collapsed) <= 320 THEN collapsed ELSE rtrim(left(collapsed, 319), ' ') || '…' END
    FROM (SELECT regexp_replace(
        regexp_replace(body, '^[\t\n\v\f\r  \u0085  -     　﻿]+|[\t\n\v\f\r  \u0085  -     　﻿]+$', '', 'g'),
        '[\t\n\v\f\r  \u0085  -     　﻿]+', ' ', 'g') AS collapsed) AS text
$$;

CREATE FUNCTION is_envelope(body text) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT body ~ '^e1\.[A-Za-z0-9_-]{38,}$'
$$;

CREATE OR REPLACE FUNCTION count_storage_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    size text := CASE TG_TABLE_NAME
        WHEN 'daily_entries' THEN 'coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0)'
        WHEN 'journal_versions' THEN 'coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0)'
        WHEN 'thoughts' THEN 'coalesce(octet_length(title), 0) + coalesce(octet_length(content), 0) + coalesce(octet_length(excerpt), 0)'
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

UPDATE daily_entries SET words = plain_word_count(content), excerpt = plain_excerpt(content);
UPDATE journal_versions SET words = plain_word_count(content), excerpt = plain_excerpt(content);
UPDATE thoughts SET words = plain_word_count(coalesce(title, '') || ' ' || content), excerpt = plain_excerpt(content);
