CREATE TABLE wishlist_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
    notes text NOT NULL DEFAULT '',
    timeframe text NOT NULL DEFAULT 'custom' CHECK (timeframe = 'custom'),
    category text NOT NULL DEFAULT 'Uncategorized' CHECK (char_length(btrim(category)) BETWEEN 1 AND 50),
    progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    starts_on date NOT NULL,
    ends_on date NOT NULL CHECK (ends_on >= starts_on),
    completed_at timestamptz,
    dropped_at timestamptz,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    CHECK (completed_at IS NULL OR dropped_at IS NULL)
);

CREATE INDEX wishlist_user_dates ON wishlist_items(user_id, starts_on, ends_on, id);
