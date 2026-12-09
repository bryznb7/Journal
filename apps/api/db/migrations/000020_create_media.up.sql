ALTER TABLE users ADD COLUMN media_bytes bigint NOT NULL DEFAULT 0 CHECK (media_bytes >= 0);

ALTER TABLE thoughts ADD CONSTRAINT thoughts_user_id_id_key UNIQUE (user_id, id);

CREATE TABLE media (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id text NOT NULL CHECK (id ~ '^[0-9a-f]{32}$'),
    kind text NOT NULL CHECK (kind IN ('photo', 'audio')),
    entry_date date,
    thought_id bigint,
    bytes bigint NOT NULL CHECK (bytes > 0),
    thumb_bytes bigint NOT NULL CHECK (thumb_bytes >= 0),
    meta text NOT NULL CHECK (meta ~ '^e1\.[A-Za-z0-9_-]{38,}$' AND octet_length(meta) <= 4096),
    created_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, id),
    CHECK ((entry_date IS NULL) <> (thought_id IS NULL)),
    CHECK (kind = 'photo' OR thumb_bytes = 0),
    FOREIGN KEY (user_id, thought_id) REFERENCES thoughts(user_id, id) ON DELETE CASCADE
);

CREATE INDEX media_user_date ON media(user_id, entry_date, created_at) WHERE entry_date IS NOT NULL;
CREATE INDEX media_user_thought ON media(user_id, thought_id, created_at) WHERE thought_id IS NOT NULL;

CREATE FUNCTION count_media_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE users SET media_bytes = users.media_bytes + change.bytes
        FROM (SELECT user_id, sum(bytes + thumb_bytes) AS bytes FROM new_rows GROUP BY user_id) AS change
        WHERE users.id = change.user_id;
    ELSE
        UPDATE users SET media_bytes = users.media_bytes - change.bytes
        FROM (SELECT user_id, sum(bytes + thumb_bytes) AS bytes FROM old_rows GROUP BY user_id) AS change
        WHERE users.id = change.user_id;
    END IF;
    RETURN NULL;
END
$$;

CREATE TRIGGER media_bytes_insert AFTER INSERT ON media REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION count_media_bytes();
CREATE TRIGGER media_bytes_delete AFTER DELETE ON media REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION count_media_bytes();
