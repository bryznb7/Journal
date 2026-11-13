-- Local accounts have no clerk_user_id; dropping the columns below would delete their credentials, so refuse before any DROP.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE clerk_user_id IS NULL) THEN
    RAISE EXCEPTION 'cannot roll back 000006: local accounts exist and this would delete their credentials';
  END IF;
END $$;
DROP TABLE account_tokens;
DROP TABLE sessions;
DROP INDEX users_local_email;
ALTER TABLE users DROP COLUMN email_verified_at;
ALTER TABLE users DROP COLUMN password_hash;
ALTER TABLE users DROP COLUMN display_name;
ALTER TABLE users DROP COLUMN email;
ALTER TABLE users ALTER COLUMN clerk_user_id SET NOT NULL;
