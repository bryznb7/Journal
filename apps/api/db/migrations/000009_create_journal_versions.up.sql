CREATE TABLE journal_versions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL,
    date date NOT NULL,
    content text NOT NULL,
    saved_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL,
    FOREIGN KEY (user_id, date) REFERENCES daily_entries(user_id, date) ON DELETE CASCADE
);
CREATE INDEX journal_versions_user_date_id ON journal_versions (user_id, date, id DESC);
