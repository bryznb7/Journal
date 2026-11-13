DROP TABLE account_tokens;
DROP TABLE sessions;
DROP INDEX users_local_email;
ALTER TABLE users DROP COLUMN email_verified_at;
ALTER TABLE users DROP COLUMN password_hash;
ALTER TABLE users DROP COLUMN display_name;
ALTER TABLE users DROP COLUMN email;
-- Local accounts have no clerk_user_id, so restore NOT NULL only when no row would violate it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE clerk_user_id IS NULL) THEN
    ALTER TABLE users ALTER COLUMN clerk_user_id SET NOT NULL;
  END IF;
END $$;
