# 0063. Search and On this day read indexes, not every row of the account

Status: Superseded by 0076 for search, whose vectors, trigram indexes and `pg_trgm` migration `000019` drops; the On this day decisions still hold.
Recorded: 2026-12-07, issues #60, #62 and #66.
Related: [0024](0024-search-validated-sql.md), [0018](0018-local-day-time-zone.md).

## Context

Search built `to_tsvector` for every entry and thought of the account on each request, once to match and once to rank, and On this day compared `to_char` of every row's date with the requested day.
Both grow with the account, and the home page and every search keystroke pay for it.
On a seeded ten-year account (3,650 daily entries of about 300 words, 5,000 thoughts, three smaller accounts beside it) one search took 1.1 to 2.3 s and On this day 28 to 44 ms.
The word match sits in an `OR` with a substring `LIKE`, which PostgreSQL can serve from indexes only when both sides have one, and the thoughts' substring match also reads the joined type name.
`ParseSearch` kept only the first 8 query tokens, so a longer phrase matched entries holding only its first eight words.

## Decision

Migration `000014` stores the exact vectors the queries used as generated columns, `daily_entries.search_vector` (`to_tsvector('simple', left(content, 200000))`) and `thoughts.search_vector` (the same over the title, a space and the content), with a GIN index on each.
Ranking reads the stored vector, because `ts_rank` needs the vector itself and an expression index would still parse every matching row: a one-letter query, which matches every entry, took 822 ms for the journal with parsing and 93 ms with the stored vector.
The same migration creates the `pg_trgm` extension and trigram GIN indexes on `lower(content)` for entries and on `lower(coalesce(title, ''))` and `lower(content)` for thoughts, so the substring `LIKE` and the word match combine as a `BitmapOr` of index scans.
`pg_trgm` ships in the official PostgreSQL images (contrib) and is a trusted extension, so the migration user can create it.
`SearchAllThoughts` finds text matches through `thoughts.id IN (...)`, a `UNION ALL` of the title, content and word match on `thoughts` and of the thoughts whose type name matches, because a condition on the joined `thought_types` keeps the `OR` from being served by indexes on `thoughts`.
That subquery stays behind `pattern IS NULL OR`, so a tag-only search keeps its plain scan instead of joining every thought of the account back to itself.
The tag regex (`~*`) is not indexed: a `lower(content)` index cannot serve it without changing its case rules, so a tag-only search still reads the account's rows.
`ParseSearch` keeps every letter, mark or number token; `SearchPattern`'s 200-character limit allows at most 100 tokens, since two tokens need a character between them.
On this day reads the account's first and last entry date and thought time (`GetOnThisDayBounds`, four index-only lookups), and `OnThisDayParams.EntryDates` lists the requested month and day in every earlier year of that range (Feb 29 only in leap years) for `date = ANY(...)` on the primary key.
`OnThisDayParams.ThoughtSpans` gives one UTC span per year, from a day before its first matching day to two days after its last, which holds that local day in any zone whose offset is under 24 hours.
`ListOnThisDayThoughts` reads each span through `thoughts_user_created` in a `LATERAL` subquery with its own `LIMIT 21`, which keeps PostgreSQL from flattening it into a scan of the account, and keeps the `to_char` check in the request's zone, so a thought's day is decided exactly as before.

## Consequences

On the seeded account a rare-word search takes 3 to 13 ms and On this day under 2 ms, with results identical to before; a query that matches almost everything (one letter, "the") still ranks every row and takes 100 to 150 ms, and a 100-token query under 200 ms.
The thoughts query still walks the account's thoughts once to probe the hashed set of matching ids, about 3 ms for 5,000 thoughts, without parsing any text.
Writes pay for the indexes: a typical entry save went from 0.02 to 0.7 ms, a 2 MiB entry save gains about 300 ms (trigram extraction over the whole text), and inserting a ten-year account, as a restore does, went from 0.2 to 8 s.
The GIN indexes keep PostgreSQL's fast update and its default 4 MB pending list, so the save that crosses the limit merges the list into the index.
Measured on the seeded entries (about 900 distinct trigrams each) with one client saving for 45 s, the median save took 0.9 ms and about one save in 200 took 0.08 to 0.13 s while it merged; with `fastupdate = off` every save took 4.9 ms at the median and still 87 ms at worst, and a 256 kB pending list only spread the merges to one save in 13 at 20 to 52 ms.
A 250-day import chunk took 0.2 s at the median and 0.4 s at most, merges included.
So the defaults stay: an occasional tenth of a second on a background autosave costs less than five times the time of every save.
On disk the seeded entries grew from 9.8 MB to 42 MB and the thoughts from 3.9 MB to 18 MB, and the migration rewrites both tables while holding their locks.
Measured on 65 MB of entry text and 13 MB of thoughts, the migration takes about 40 s (the stored columns 11 s, the entry trigram index 20 s), about half a second per MB of text, and requests that touch either table wait for it, so a release carrying it takes the stopped-api path in [Deploy step 5](../how-to/deploy-a-release.md#steps) once the database holds more than a few MB of text.
A tag-only search still reads every row of the account, about 80 ms on the seeded account.
If PostgreSQL switches a cached statement to a generic plan, the journal query's `pattern IS NULL OR` keeps it off the indexes, but the stored vectors keep that fallback scan near 100 ms instead of a second.
A database image without `pg_trgm` cannot run migration `000014`.

## Code

- `apps/api/db/migrations/000014_index_search.up.sql`
- `apps/api/db/queries/read_models.sql`: `SearchJournal`, `SearchAllThoughts`, `GetOnThisDayBounds`, `ListOnThisDayEntries`, `ListOnThisDayThoughts`
- `apps/api/internal/readmodels/readmodels.go`: `ParseSearch`, `OnThisDayParams.EntryDates`, `OnThisDayParams.ThoughtSpans`
- `apps/api/internal/postgres/read_models.go`: `Store.SearchAll`, `Store.ListOnThisDay`
- `apps/api/internal/postgres/read_models_test.go`: `TestSearchUsesEveryWordOfALongQuery`, `TestOnThisDayReachesEveryEarlierYear`, `TestOnThisDayThoughtZoneEdges`
