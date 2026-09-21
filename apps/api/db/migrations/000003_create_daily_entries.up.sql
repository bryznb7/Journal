CREATE TABLE daily_entries (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date date NOT NULL,
    content text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, date)
);
