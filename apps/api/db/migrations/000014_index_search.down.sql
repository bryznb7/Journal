DROP INDEX thoughts_text_trgm;
DROP INDEX thoughts_search_vector;
DROP INDEX daily_entries_content_trgm;
DROP INDEX daily_entries_search_vector;

ALTER TABLE thoughts DROP COLUMN search_vector;
ALTER TABLE daily_entries DROP COLUMN search_vector;

DROP EXTENSION IF EXISTS pg_trgm;
