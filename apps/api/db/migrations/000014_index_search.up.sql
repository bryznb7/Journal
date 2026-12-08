CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE daily_entries
    ADD COLUMN search_vector tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, left(content, 200000))) STORED;
ALTER TABLE thoughts
    ADD COLUMN search_vector tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, left(coalesce(title, '') || ' ' || content, 200000))) STORED;

CREATE INDEX daily_entries_search_vector ON daily_entries USING gin (search_vector);
CREATE INDEX daily_entries_content_trgm ON daily_entries USING gin (lower(content) gin_trgm_ops);
CREATE INDEX thoughts_search_vector ON thoughts USING gin (search_vector);
CREATE INDEX thoughts_text_trgm ON thoughts USING gin (lower(coalesce(title, '')) gin_trgm_ops, lower(content) gin_trgm_ops);
