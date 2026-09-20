CREATE TABLE users (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    clerk_user_id text NOT NULL UNIQUE CHECK (btrim(clerk_user_id) <> ''),
    created_at timestamptz NOT NULL
);
