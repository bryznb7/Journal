CREATE TABLE reminder_claims (
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  reminder_time time NOT NULL,
  claimed_at timestamptz NOT NULL,
  done boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, day, reminder_time)
);
INSERT INTO reminder_claims (user_id, day, reminder_time, claimed_at, done)
SELECT user_id, reminder_sent_on, reminder_sent_time, now(), true
FROM app_settings
WHERE reminder_sent_on IS NOT NULL AND reminder_sent_time IS NOT NULL;
