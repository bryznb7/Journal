DROP TABLE account_tokens;
DROP TABLE sessions;
DROP INDEX users_local_email;
ALTER TABLE users DROP COLUMN email_verified_at;
ALTER TABLE users DROP COLUMN password_hash;
ALTER TABLE users DROP COLUMN display_name;
ALTER TABLE users DROP COLUMN email;
ALTER TABLE users ALTER COLUMN clerk_user_id SET NOT NULL;
