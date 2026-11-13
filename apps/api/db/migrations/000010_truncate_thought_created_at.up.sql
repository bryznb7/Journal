-- Thought timestamps match the API's millisecond precision so memory cursors can tie-break on id.
UPDATE thoughts SET created_at = date_trunc('milliseconds', created_at);
