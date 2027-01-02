CREATE INDEX thoughts_user_updated ON thoughts(user_id, updated_at DESC, id DESC);
CREATE INDEX daily_entries_user_date_words ON daily_entries(user_id, date) INCLUDE (words);
