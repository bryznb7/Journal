# 0110. Home reads from indexes, and a day's save pays for one

Status: Accepted.
Recorded: 2027-01-02.
Related: [0063](0063-search-and-on-this-day-indexes.md), [0067](0067-storage-counter.md), [0072](0072-life-in-weeks.md).

## Context

`GET /api/dashboard` sorted every thought of the account to show three, and read the row of each day to learn its date and word count.
Rows of many accounts are mixed on disk, so a ten-year account (3,650 days, 3,000 thoughts) needed about 6,400 pages.
With those pages out of memory the request took 345 ms at the median.
`daily_entries` had only its primary key, so a save of an existing day could be a heap-only (HOT) update, which adds no index entry.
An index that holds `words` ends that for each save that changes the word count, which is most autosaves.

## Decision

Migration `000024` adds `thoughts_user_updated` on `(user_id, updated_at DESC, id DESC)` and `daily_entries_user_date_words` on `(user_id, date) INCLUDE (words)`.
The thoughts index alone is not enough: the request still took 225 ms, because the days were still read row by row.
A partial index `WHERE words > 0` was not chosen: it holds no word counts, and a column in an index's condition ends HOT updates too.
Both indexes are made by plain `CREATE INDEX`, as in every earlier migration, and not by `CREATE INDEX CONCURRENTLY`: the block on writes is short, and a concurrent build that fails leaves an invalid index behind and cannot share a file with another statement.

## Consequences

Measured on 527,000 days and 110,000 thoughts of 5,002 accounts, over HTTP.

- With a cold page cache the request takes 10 ms at the median, and with a warm one 3.7 ms instead of 10.4 ms.
- 4,000 saves of one day took 4.2 ms at the median with and without the index, and 4,000 saves of random old days 5.1 ms instead of 4.7 ms.
- HOT updates of a day went from 100% of saves to under 1%, while the word count changes.
  A save writes 2.5% more log (WAL) without page images, and up to 7 kB more, one page image, for rapid saves right after a checkpoint.
- After 8,000 saves without a vacuum, the new index grew from 2,029 to 2,043 pages, as much as the primary key beside it, because PostgreSQL removes the dead entries as it fills a page.
- Dead row versions of a day now wait for autovacuum, where a later save used to clear them.
- A restore of the ten-year account took 2.7 s instead of 2.4 s, with overlapping ranges.
- The indexes take 16 MB and 4 MB on that database, about 32 bytes per day and 41 per thought.
- Reading the day index without the rows depends on the visibility map, which vacuum sets.
  After those 8,000 saves and before a vacuum the cold request took 40 ms, and with the map emptied, as right after a large import, 105 ms, the same as without the day index.
- The migration took 0.5 s warm and 1.2 s cold, and the longest save beside it waited 0.7 s, within the 3 s `lock_timeout` of a capped write.

## Code

- `apps/api/db/migrations/000024_index_home.up.sql`
- `apps/api/db/queries/read_models.sql`: `ListRecentThoughts`, `ListDashboardEntries`, `ListWrittenDates`
- `apps/api/db/queries/journal.sql`: `ListStreakEntries`, `ListJournalMonth`
- `apps/api/internal/postgres/read_models_test.go`: `TestHomeQueriesReadOnlyTheRowsTheyShow`
