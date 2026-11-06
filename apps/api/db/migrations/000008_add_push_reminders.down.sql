DROP TABLE push_subscriptions;
ALTER TABLE app_settings
  DROP CONSTRAINT app_settings_reminder_pair,
  DROP COLUMN reminder_sent_on,
  DROP COLUMN reminder_time_zone,
  DROP COLUMN reminder_time;
