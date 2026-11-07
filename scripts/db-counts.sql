-- Read-only row counts for comparing a database with a backup; prints ids and numbers, never emails.
-- Run with psql -At. Output: migration|<v>|<dirty>, user|<id>|<verified>|<7 table counts> per user, global|<table>|<n>.
SELECT 'migration', version, dirty FROM schema_migrations;
SELECT 'user', u.id, u.email_verified_at IS NOT NULL,
  (SELECT count(*) FROM daily_entries x WHERE x.user_id = u.id),
  (SELECT count(*) FROM thought_types x WHERE x.user_id = u.id),
  (SELECT count(*) FROM thoughts x WHERE x.user_id = u.id),
  (SELECT count(*) FROM wishlist_items x WHERE x.user_id = u.id),
  (SELECT count(*) FROM app_settings x WHERE x.user_id = u.id),
  (SELECT count(*) FROM journal_versions x WHERE x.user_id = u.id),
  (SELECT count(*) FROM mood_checkins x WHERE x.user_id = u.id)
FROM users u ORDER BY u.id;
SELECT 'global', 'sessions', count(*) FROM sessions;
SELECT 'global', 'account_tokens', count(*) FROM account_tokens;
SELECT 'global', 'push_subscriptions', count(*) FROM push_subscriptions;
