ALTER TABLE users ADD COLUMN passkey_handle bytea UNIQUE CHECK (length(passkey_handle) = 32);

CREATE TABLE passkeys (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id bytea NOT NULL UNIQUE CHECK (length(credential_id) BETWEEN 1 AND 1023),
    public_key bytea NOT NULL CHECK (length(public_key) BETWEEN 1 AND 2048),
    sign_count bigint NOT NULL DEFAULT 0 CHECK (sign_count BETWEEN 0 AND 4294967295),
    aaguid bytea NOT NULL CHECK (length(aaguid) = 16),
    transports text[] NOT NULL DEFAULT '{}' CHECK (cardinality(transports) <= 8),
    backup_eligible boolean NOT NULL,
    backed_up boolean NOT NULL,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
    created_at timestamptz NOT NULL,
    last_used_at timestamptz,
    CHECK (backup_eligible OR NOT backed_up)
);
CREATE INDEX passkeys_user_id ON passkeys (user_id);

CREATE TABLE passkey_ceremonies (
    token_hash bytea PRIMARY KEY CHECK (length(token_hash) = 32),
    user_id bigint REFERENCES users(id) ON DELETE CASCADE,
    purpose text NOT NULL CHECK (purpose IN ('register', 'sign-in')),
    session jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    CHECK ((purpose = 'register') = (user_id IS NOT NULL))
);
CREATE INDEX passkey_ceremonies_user_id ON passkey_ceremonies (user_id) WHERE user_id IS NOT NULL;
