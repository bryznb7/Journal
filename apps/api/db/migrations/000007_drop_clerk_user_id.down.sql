ALTER TABLE users ADD COLUMN clerk_user_id text UNIQUE CHECK (btrim(clerk_user_id) <> '');
