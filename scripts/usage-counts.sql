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
