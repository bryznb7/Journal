-- Two-factor sign-in: a TOTP secret per user, a pending one during setup, the last used time step, and recovery codes.
ALTER TABLE users ADD COLUMN totp_secret bytea CHECK (length(totp_secret) = 20);
ALTER TABLE users ADD COLUMN totp_pending_secret bytea CHECK (length(totp_pending_secret) = 20);
ALTER TABLE users ADD COLUMN totp_enabled_at timestamptz;
ALTER TABLE users ADD COLUMN totp_last_step bigint;
ALTER TABLE users ADD CONSTRAINT users_totp_enabled_has_secret CHECK ((totp_enabled_at IS NULL) = (totp_secret IS NULL));

CREATE TABLE recovery_codes (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash bytea NOT NULL CHECK (length(code_hash) = 32),
    used_at timestamptz,
    PRIMARY KEY (user_id, code_hash)
);
