-- Read-only daily usage numbers in Asia/Taipei calendar days. Prints one line, usage|<day>|<created>|<verified>|<wrote>,
-- with aggregate counts only: no ids, no emails, no entry text.
-- Daily cron on the server (appends yesterday's line; usage.log stays on the server):
--   30 16 * * * cd ~/daybook && cat scripts/usage-counts.sql | docker exec -i daybook-self-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1' >> data/backups/usage.log
-- The day defaults to yesterday in Taipei; pass -v day=YYYY-MM-DD to psql to count another day.
-- Check a pasted log with: node scripts/ops-check.mjs --usage <file>
-- Caveats:
--   created  = accounts created or retried that day (a sign-up redone after its unverified account was purged counts again).
--   verified = all verified accounts created up to the end of that day, as seen when the script runs (a stock, not a flow).
--   wrote    = distinct accounts that created or updated a journal day or created a thought that day; a later edit
--              moves updated_at, so a day counted after the fact is a lower bound.
\set QUIET on
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'Asia/Taipei';
\if :{?day}
\else
SELECT (now()::date - 1)::text AS day \gset
\endif
WITH r AS (SELECT :'day'::date::timestamptz AS lo, (:'day'::date + 1)::timestamptz AS hi)
SELECT 'usage|' || :'day' || '|' || created || '|' || verified || '|' || wrote
FROM r,
  LATERAL (SELECT count(*) AS created FROM users WHERE created_at >= r.lo AND created_at < r.hi) c,
  LATERAL (SELECT count(*) AS verified FROM users WHERE email_verified_at IS NOT NULL AND created_at < r.hi) v,
  LATERAL (SELECT count(DISTINCT user_id) AS wrote FROM (
    SELECT user_id FROM daily_entries WHERE created_at >= r.lo AND created_at < r.hi
    UNION SELECT user_id FROM daily_entries WHERE updated_at >= r.lo AND updated_at < r.hi
    UNION SELECT user_id FROM thoughts WHERE created_at >= r.lo AND created_at < r.hi
  ) ids) w;
COMMIT;
