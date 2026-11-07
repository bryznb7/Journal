CREATE TABLE mood_checkins (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date date NOT NULL,
    mood smallint NOT NULL CHECK (mood BETWEEN 1 AND 5),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, date)
);
