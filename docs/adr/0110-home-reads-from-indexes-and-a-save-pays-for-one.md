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
Neither index does it alone: cold, the request read 6,445 pages with neither, 3,589 with only the thoughts index, 2,882 with only the day index and 26 with both.
A partial index `WHERE words > 0` was not chosen: it holds no word counts, and a column in an index's condition ends HOT updates too.

Both indexes are made by plain `CREATE INDEX`, as in every earlier migration, and not by `CREATE INDEX CONCURRENTLY`.
The `migrate` image can run a concurrent build, one statement per file, but it fails worse, as tried on a table of 3,000,000 thoughts:

- It took 6.8 s where the plain build took 1.8 s, and it waits for every open snapshot: beside a 16 s read, as a backup makes, it took 14.7 s, and the plain build 2.2 s.
- When the database stopped midway it left an invalid index, which saves must still maintain and no query uses, and the next run failed because the name was taken.
  The plain build left nothing, and the next run made the index.

The migration sets no `lock_timeout`.
Tried on a throwaway stack with Docker Compose 5.8.1, `up -d` with a changed api stops the old api before it runs `migrate` and starts the new one only when `migrate` succeeds, so no save competes with the build.
A `lock_timeout` of 10 s that ran out there left the app answering 502 until someone ran `force` and `up` again, where a plain wait ended by itself.

`IF NOT EXISTS` lets the migration run again when only its client was cut, since PostgreSQL then finishes the build alone; a plain build is never left invalid, so the name is proof enough.

## Consequences

Measured on 527,000 days and 110,000 thoughts of 5,002 accounts, over HTTP.

- With a cold page cache the request takes 10 ms at the median, and with a warm one 3.7 ms instead of 10.4 ms.
- 4,000 saves of one day took 4.2 ms at the median with and without the index, and 4,000 saves of random old days 5.1 ms instead of 4.7 ms.
- HOT updates of a day went from 100% of saves to under 1%, while the word count changes.
  A save writes 2.5% more log (WAL) without page images, and up to 7 kB more, one page image, for rapid saves right after a checkpoint.
- After 8,000 saves without a vacuum, the new index grew from 2,029 to 2,043 pages, as much as the primary key beside it, because PostgreSQL removes the dead entries as it fills a page.
- Dead row versions of a day now wait for autovacuum, where a later save used to clear them.
  In a database of one ten-year account, 5,000 saves of one day left `daily_entries` at 2,032 kB instead of 1,952 kB after two autovacuums, and the same saves, taken in turn, had medians of 3.86 and 3.79 ms.
- A restore of the ten-year account took 2.7 s instead of 2.4 s, with overlapping ranges.
- The indexes take 16 MB and 4 MB on that database, about 32 bytes per day and 41 per thought.
- Reading the day index without the rows depends on the visibility map, which vacuum sets.
  After those 8,000 saves and before a vacuum the cold request took 40 ms, and with the map emptied, as right after a large import, 105 ms, the same as without the day index.
- The migration took 0.5 to 1.3 s there, and 13 to 16 ms in a database of one ten-year account; the longest save beside it waited 0.7 s, within the 3 s `lock_timeout` of a capped write.

## Code

- `apps/api/db/migrations/000024_index_home.up.sql`
- `apps/api/db/queries/read_models.sql`: `ListRecentThoughts`, `ListDashboardEntries`, `ListWrittenDates`
- `apps/api/db/queries/journal.sql`: `ListStreakEntries`, `ListJournalMonth`
- `apps/api/internal/postgres/read_models_test.go`: `TestHomeQueriesReadOnlyTheRowsTheyShow`, `TestHomeIndexMigrationCanRunAgainAfterACutRun`
