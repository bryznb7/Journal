ALTER TABLE app_settings
  ADD COLUMN reminder_time time,
  ADD COLUMN reminder_time_zone text,
  ADD COLUMN reminder_sent_on date,
  ADD CONSTRAINT app_settings_reminder_pair CHECK ((reminder_time IS NULL) = (reminder_time_zone IS NULL));
CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) <= 1024),
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_id_idx ON push_subscriptions (user_id);
