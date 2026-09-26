ALTER TABLE users ALTER COLUMN clerk_user_id DROP NOT NULL;
ALTER TABLE users ADD COLUMN email text;
ALTER TABLE users ADD COLUMN display_name text;
ALTER TABLE users ADD COLUMN password_hash text;
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
CREATE UNIQUE INDEX users_local_email ON users (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY CHECK (length(token_hash) = 32),
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expires_at ON sessions (expires_at);

CREATE TABLE account_tokens (
    token_hash bytea PRIMARY KEY CHECK (length(token_hash) = 32),
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose text NOT NULL CHECK (purpose IN ('verify', 'reset', 'email')),
    pending_email text,
    expires_at timestamptz NOT NULL
);
CREATE INDEX account_tokens_user_purpose ON account_tokens (user_id, purpose);
