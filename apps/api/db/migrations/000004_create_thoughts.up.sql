CREATE TABLE thought_types (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 50),
    UNIQUE (user_id, id)
);

CREATE UNIQUE INDEX thought_types_user_ascii_name_unique
    ON thought_types (user_id, (translate(name, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') COLLATE "C"));

CREATE TABLE thoughts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type_id bigint,
    title text CHECK (title IS NULL OR char_length(title) <= 200),
    content text NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    FOREIGN KEY (user_id, type_id) REFERENCES thought_types(user_id, id) ON DELETE SET NULL (type_id)
);

CREATE INDEX thoughts_user_type_updated ON thoughts(user_id, type_id, updated_at DESC, id DESC);
CREATE INDEX thoughts_user_created ON thoughts(user_id, created_at DESC, id DESC);
