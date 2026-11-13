ALTER TABLE app_settings ADD COLUMN reminder_sent_time time;
-- Accounts already claimed today keep that claim through the deploy.
UPDATE app_settings SET reminder_sent_time = reminder_time WHERE reminder_sent_on IS NOT NULL;
