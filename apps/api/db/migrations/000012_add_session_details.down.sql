DROP INDEX IF EXISTS sessions_user_id;
ALTER TABLE sessions DROP COLUMN device_label;
ALTER TABLE sessions DROP COLUMN last_seen_at;
ALTER TABLE sessions DROP COLUMN created_at;
ALTER TABLE sessions DROP COLUMN id;
