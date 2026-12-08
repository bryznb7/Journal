UPDATE app_settings s
SET reminder_sent_on = c.day,
    reminder_sent_time = c.reminder_time
FROM (
  SELECT DISTINCT ON (user_id) user_id, day, reminder_time
  FROM reminder_claims
  ORDER BY user_id, claimed_at DESC, day DESC, reminder_time DESC
) c
WHERE s.user_id = c.user_id;
DROP TABLE reminder_claims;
