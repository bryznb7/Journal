ALTER TABLE sessions ADD COLUMN id bigint NOT NULL GENERATED ALWAYS AS IDENTITY;
ALTER TABLE sessions ADD CONSTRAINT sessions_id_unique UNIQUE (id);
ALTER TABLE sessions ADD COLUMN created_at timestamptz;
ALTER TABLE sessions ADD COLUMN last_seen_at timestamptz;
UPDATE sessions SET created_at = expires_at - interval '30 days', last_seen_at = expires_at - interval '30 days';
ALTER TABLE sessions ALTER COLUMN created_at SET NOT NULL, ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE sessions ALTER COLUMN last_seen_at SET NOT NULL, ALTER COLUMN last_seen_at SET DEFAULT now();
ALTER TABLE sessions ADD COLUMN device_label text NOT NULL DEFAULT '' CHECK (length(device_label) <= 64);
CREATE INDEX sessions_user_id ON sessions (user_id);
