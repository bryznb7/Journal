# Daybook Eight Features Design

One spec for eight features. Each feature is a separate product decision: the redesign spec ruled out "new features beyond the prototype" (`specs/2026-10-23-redesign-design.md:50`), and the memories spec says On This Day and tags "require separate product decisions" (`specs/2026-09-10-memories-timeline-design.md:18`). The task plan comes next: `docs/superpowers/plans/2026-11-04-features-1-8.md`, with one section per feature in the Task format of `plans/2026-10-23-redesign.md`.

## Goal and boundary

Problem: the dashboard card called "On this day" shows the newest entry. There is no link between a journal day and the thoughts captured on it, no export a person can read, no look back over a week or a year, search is an unranked, capped substring match, and the daily prompt cannot be changed. For: one signed-in Daybook user, working on their own data.

In scope, in build order (one branch per feature, cut from `main` after the previous feature has merged):

| # | Feature | Branch | Needs |
| --- | --- | --- | --- |
| F8 | "Different prompt" button on the journal (today only) and on the dashboard hero | `feature/prompt-shuffle` (already exists, equal to `main` `a35fada`) | none |
| F2 | "Thoughts from this day" list on `/journal/{date}` | `feature/journal-day-thoughts` | none |
| F1 | A real On this day: same month/day in earlier years, entries and thoughts | `feature/on-this-day` | none |
| F3 | Markdown export of one year or all entries, built in the browser | `feature/markdown-export` | none |
| F4 | `/week`: the last 7 days | `feature/weekly-review` | F2 (`from`/`to`) |
| F5 | `/year/{year}`: year in review | `feature/year-in-review` | none |
| F6 | Ranked search (word-prefix matches first, then substring matches) with section and date filters and `more` flags | `feature/ranked-search` | none |
| F7 | `#hashtags`: clickable tag buttons and a tag filter in search | `feature/hashtags` | F6 |

Shared decisions:
- **D1 Thought day.** A thought belongs to the calendar day of its `createdAt` in the browser's IANA zone (`Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"`). Never `updatedAt`, never the server clock. Routes that filter on a single day or a range take RFC3339 instants that the browser computes as local midnights, which handles DST. Routes that match on a calendar date (On this day, the search date filter) take `timeZone`, validated by `readmodels.location()` (`readmodels.go:282`). Only F1 passes the zone into SQL, so F1 adds a stricter check (API contract).
- **D2 Tenant isolation.** Every new or changed query has `WHERE <table>.user_id = sqlc.arg(user_id)`, and every `thought_types` join also matches `user_id`. Each new store method gets a test with two users. Empty lists serialize as `[]`.
- **D3 Feb 29.** The days to match are `{MM-DD}`, plus `02-29` when the requested date is Feb 28 of a non-leap year. Go builds the list, and SQL tests `to_char(…,'MM-DD') = ANY(days)`.
- **D4 Storage.** Everything is derived from existing data. There is no migration and no schema change. Backup `schemaVersion` stays 4. `backup.Parse`, `Restore*`, `RestoreCounts` and `backupPreview` do not change.
- **D5 Navigation.** `/week` and `/year/{year}` are reached from dashboard links only. The sidebar `sections` array (`app-shell.tsx`) and the palette "Go to" titles pinned in `test/search.test.ts` stay the same.
- **D6 Process.** Before writing page or route code, read the relevant guide in `apps/web/node_modules/next/dist/docs/` (`apps/web/AGENTS.md`; Next 16, and `params` is a Promise). Each feature ends with three steps: update `docs/CODEBASE.md`, run `npm test`, and, when Go changes, run `docker info` and then `bash scripts/test-api.sh` and the sqlc diff. If Docker is down, report those checks as blocked, not passed (`.claude/workflow-lessons.md`). No new dependencies.
- **D7 Validation layer.** Each new or changed route validates its query through a pure parser (`readmodels.ParseOnThisDay`, `readmodels.ParseYear`, `readmodels.ParseSearch`, `thoughts.ParseCreatedRange`) that the route calls before the store, as `ParseSearch` does. Route tests use the fake stores (`read_model_routes_test.go:17`) and see the 400s. Caps, ordering, Feb 29 and tenant checks are store tests against Postgres.

Non-goals:
- Custom or user-written prompts, and storing the prompt choice on the server.
- A tags table or column.
- Rendered Markdown in the journal editor, which stays a plain `<textarea>`.
- Markdown import. Restore stays JSON only.
- Persisted weekly reflections (the unmerged `codex/weekly-reviews` branch, written for the old stack, is not adopted), ISO weeks, and goal progress history.
- Word-prefix ranking in the thoughts list (`/api/thoughts?q=` keeps `LIKE`; it finds the same rows as the palette's substring branch, unranked).
- Pagination beyond 50 results in one section.
- Sidebar entries for the new pages.
- Syncing the shuffled prompt across tabs.
- Tag buttons in the memories list.

## Current evidence

- **On this day today.** The card shows the newest entry. `dashboard-page.tsx:48-51` fetches `memoryRequestPath(timeZone, null)` and keeps the first `journal` item. `ListFirstMemoryEntries` sorts by `date DESC` with no month/day filter (`read_models.sql:51-57`). The card renders only `{memory && …}` (`:123-130`), with the header link "All memories" to `/memories` (`:125`). Plan `plans/2026-10-23-redesign.md:202` chose this on purpose, so F1 replaces that choice; it does not fix a regression.
- **Memories.** `GET /api/memories` takes `timeZone` and `cursor` (`read_model_routes.go:61-73`) and validates inside the store (`read_models.go:121`); it never passes the zone to Postgres. `MergeMemories(entries, thoughtRows, timeZone, positions)` caps at `memoriesPageSize = 20` (`readmodels.go:20,227`). The web helpers are `memoryHref`, `memoryDayLabel`, `memoryRequestPath` and `yearsAgoLabel` (`lib/memories.ts:3-40`). `yearsAgoLabel("2024-02-29","2027-02-28")` returns "2 years ago", so F1 needs its own label.
- **Thoughts.** `GET /api/thoughts` reads only `q` and `typeId` (`thought_routes.go:132-152`) and calls `SearchThoughts(ctx,id,q,*typeID)`. The index `thoughts_user_created(user_id, created_at DESC, id DESC)` exists (`000004`).
- **Prompt.** `dailyPrompt(date)` is at `lib/dates.ts:42-45` (14 prompts). Its callers are `dashboard-page.tsx:87` and `journal-page.tsx:213` (`isToday &&`). Its test is pinned at `test/journal.test.ts:28`. `.prompt span` styles every span inside the prompt (`globals.css:382`). The storage-helper pattern is `lib/sidebar.ts` (it takes `Storage` as an argument, with try/catch). `useDaybook()` exposes `userId`.
- **Search.** The queries are `SearchJournal`, `SearchAllThoughts` and `SearchWishlist`: `lower(...) LIKE`, `LIMIT 10`, ordered by `updated_at` (`read_models.sql:22-49`). `SearchPattern` trims, needs 1-200 runes and builds the escaped `LIKE` pattern (`readmodels.go:159`). The palette (`search-palette.tsx:49` clears the query when it opens, `:74` builds the request, `:86` keeps results only while `found?.query === trimmed`, `:102` traps Tab over `input, button:not([disabled])`). `lib/search.ts:45-75` holds `highlightRange` (substring match) and `searchPaletteGroups(query, results, recentDates, ctx: {todayWritten, dark, today})` with the 5/4/3 caps and the group headings "Journal entries", "Thoughts", "Wishlist". The tests are `postgres/read_models_test.go:75` (`TestGlobalSearchIsLiteralGroupedCappedAndTenantScoped`: literal `%_\`, cap 10, tenant) and `readmodels_test.go:47`. `openSearch()` is at `app-shell.tsx:43,255`, and the header buttons pass it as `onClick` (`:346,416`).
- **Data.** The latest migration is `000007`. The `daily_entries` primary key is `(user_id,date)`. No extension and no tsvector are used anywhere. The Postgres image is `postgres:18.6-alpine3.24`. Entry content has no length cap beyond the 2 MiB request body (`handler.go:14`) and 2M UTF-16 units in a backup (`backup.go:17`). Word count is `countWords` (`readmodels.go:316`). `ListDashboardEntries(user, from, to)` returns `date, content` for non-blank entries (`read_models.sql:1-6`).
- **Server today.** `options.Today()` is the date in `CompatibilityZone`, hard-coded to `Asia/Taipei` (`config.go:63`, `main.go:53`). The dashboard `activity` (`{date, words}[]`, `lib/types.ts:50`) ends at that date, and wishlist `state` is computed from it.
- **Backup.** The card is at `settings-page.tsx:104-113` (an `<a href="/api/backup">`, a restore input with `accept=".json,application/json"`). The JSON shape is defined only in Go (`postgres/backup.go:16-31`); `apps/web` has no `BackupDocument` type (`lib/backup.ts` works on `unknown`). Nothing encrypts the backup. `ConfirmDialog` is danger-only. No Blob download helper exists in `apps/web`.
- **Wishlist.** `WishlistItem` has `state` (`active|upcoming|overdue|complete|dropped`, `wishlist.go:117`, `lib/wishlist.ts:3`), `endsOn` and `completedAt` (`lib/types.ts:29-42`).
- **E2E data.** Every e2e test restores `e2e/fixtures/daybook-backup.json` into one shared signed-in account (`daybook.spec.ts:5-13`); the fixture has an entry dated 2026-09-02 and no `#work` thought. The memories tests mock routes with `page.route` (`daybook.spec.ts:223-245`).
- **Reused unchanged:** `PageHead`, `PageHeading`, `CardTitle`, `.card .list .row-link .chip .ghost .note .label .link .settings-card`, `addDays`, `lastDays`, `thoughtLabel`, `typeChipClass`, `api<T>`, and the fetch pattern (`useEffect`, `AbortController`, aborted guards, `attempt` retry).

## Behavior

Flows:
1. **F8.** Today's journal page and the dashboard hero both show `dailyPrompt(today, offset)` and a "Different prompt" button. Clicking it sets `offset + 1` and saves `{date: today, offset}` under `localStorage["daybook:${userId}:prompt-shuffle"]`. The other page shows the same prompt the next time it mounts. The next day the stored date no longer matches, so the offset is 0. After 14 clicks the original prompt is back.
2. **F2.** On `/journal/{date}` the browser requests `GET /api/thoughts?from={local midnight of date}&to={next local midnight}`. When the list is non-empty, a "Thoughts from this day" card appears after `article.paper`, oldest first. Each row is a type chip plus `thoughtLabel`, linking to `/thoughts/{id}`, with the thought's tag buttons (F7) beside the link.
3. **F1.** The dashboard requests `GET /api/memories/on-this-day?date={today}&timeZone={zone}`. Once it loads, the "On this day" card always shows. Its header keeps the "All memories" link to `/memories` (the newest-first list, unchanged). It lists the first 3 items, each with a label such as "One year ago" or "3 years ago" (`onThisDayLabel`, the plain year difference) and the journal excerpt or `thoughtLabel`, linking via `memoryHref`. When there are more than 3, a `button.link` "Show all {n}" with `aria-expanded` reveals the rest in place. With no items it shows "Nothing from this day in earlier years yet." While loading, or after a failure, the card stays hidden, as optional cards do today.
4. **F3.** Settings → "Export as Markdown". The warning is always visible. The user clicks "Load entries", the browser fetches `api<BackupDocument>("/api/backup")`, and then a Year `<select>` ("All entries", then the years present, newest first) and a "Download Markdown" button appear. The download is `daybook-journal-{year|all}.md`.
5. **F4.** On the dashboard week strip, "Review your week" leads to `/week`. That page fetches `GET /api/dashboard`, `GET /api/thoughts?from={localDayRange(addDays(today,-6)).from}&to={localDayRange(today).to}` and `GET /api/wishlist`. It shows the 7 days ending today: days written of 7, total words, and a list of all 7 days (oldest first), each linking `/journal/{date}` with its word count or "Not written". Then the thoughts captured in that span (a count plus links), and goals due or overdue: not complete and not dropped, with `endsOn` on or before `addDays(today, 6)`. Overdue (`endsOn < today`) is computed in the browser, not taken from `state`.
6. **F5.** On the "A year of pages" card, "Year in review" leads to `/year/{y}`, where `y` is the browser's current year, or the previous year during January. That page shows days written, total words, the longest entry (date and words), the busiest weekday, the longest streak, and the goals completed that year. "Previous year" is always shown (stepping back through empty years is accepted); "Next year" is omitted when the year is the browser's current year or later.
7. **F6.** The user types in the palette. After the 200 ms debounce the browser sends `GET /api/search` with the query plus any filters set with the buttons All / Journal / Thoughts / Wishlist and Any time / Past month (`from = today−30`) / Past year (`from = today−365`). Results are ranked: word-prefix matches by relevance, then substring-only matches, newest first. In All mode the 5/4/3 caps stay, and a group shows a final "Show all journal results" option (or the thoughts or wishlist one) when it has more rows than its cap or its `more` flag is true; choosing it switches the section filter. In section mode, up to 50 rows appear, and when `more` is true a note reads "Showing the first 50 – refine your search.".
8. **F7.** Tag buttons parsed from the text appear on the thoughts list (under the excerpt), the F2 day list, a "Tags in this entry" row under the journal `paper-foot`, and a "Tags in this thought" row in the thought editor at `/thoughts/{id}`. Clicking `#work` calls `openSearch("#work")`, and the palette opens with that text and sends `tag=work`. Typing `#work standup` sends `tag=work&q=standup`: items tagged `#work` that also match "standup". Tag matching is exact, so `#wor` lists nothing until the whole tag is typed.

Edge cases:
- **Empty.** F1 shows the empty line. F2 renders nothing. F3 says "No journal entries to export yet." F4 and F5 show zeros, F5 says "No entries in {year}.", and its null stats are hidden. A future year returns zeros too. A search query with no word tokens (for example `%_\`) skips word matching and still runs the literal substring match, as today.
- **Feb 29 (D3).** On 2027-02-28 the card shows 2024-02-29 and 2026-02-28. On 2028-02-29 it shows only Feb 29s. On 2028-02-28 it shows only Feb 28s. The label is "3 years ago", by plain year difference.
- **Time zones.** Server today is `Asia/Taipei`, not UTC. The F2 day range is computed from local midnights, so a DST day is 23 or 25 hours long. F1 thoughts use `created_at AT TIME ZONE tz` in Postgres; the route accepts only `UTC` or a name containing `/` (what browser `Intl` returns), because Postgres resolves abbreviations such as `CET` or `EST` as fixed offsets before zone names and rejects `Local`. A `/` zone that Go's tzdata knows but Postgres's does not still gives a 500 (accepted; both ship IANA data). F4's today is the browser's, but `activity` ends at Taipei's today, so a browser ahead of Taipei can miss today's entry for up to the zone difference after local midnight (accepted, no code change). F5 uses the browser's year for the dashboard link and the Next link, and the API accepts any four-digit year, so Jan 1 cannot produce a 400.
- **Duplicates.** Tags are unique per text after lowercasing (`#Work #work` gives one button). Entries are unique per date.
- **Long text.** On-this-day excerpts are capped at 320 characters. Palette details stay at 160 characters. Word matching reads the first 200,000 characters of an entry or thought (`left(…, 200000)`), which keeps every tsvector under Postgres's 1 MB limit; text past that point is still found by the substring branch but ranks with it. The Markdown export holds the whole backup in memory, which is fine at personal scale.
- **Search tokens.** Word matching is by prefix (`walk` matches "walking") on the `simple` config's words. The substring branch keeps everything today's search finds: mid-word text (`ark` finds "park"), text without spaces (`公園` finds "今天去公園散步"; the `simple` parser keeps a whole CJK or Thai run as one word), and punctuated tokens (`example.com`, emails, `3.5`, `10:30`, `2024-05-01`, `$40`). Those rank after word matches. Only the first 8 tokens build the word query; the substring branch uses the whole query.
- **On this day overflow.** The API returns at most 20 items per date; older items on that date are not reachable from the card (they remain in `/memories`).
- **Deleted items.** A thought deleted in another tab stays in F2, F4 or search until the next fetch, and its link then shows the editor's not-found state. Restore gives thoughts new IDs; no ID is stored anywhere.
- **Concurrent tabs.** The prompt offset is shared through `localStorage` but has no `storage` listener. Autosave, draft keys, `Retry save` and `beforeunload` in `journal-page.tsx` are untouched. The F2 fetch has its own `AbortController` keyed on `date`, so switching days never shows the previous day's thoughts.
- **Storage blocked.** Prompt reads return 0 and writes are swallowed, so the button still works for the current page view.
- **Filters that exclude the wishlist.** The wishlist has no date and no tags. Selecting Wishlist disables the Date row (its value is not sent). A tag query disables the Wishlist button. In All mode with a date filter or a tag, the wishlist group is absent and a `p.note` reads "Date and tag filters don't apply to the wishlist.".

## Data model

- **No migration** (D4). Word matching computes `to_tsvector('simple'::regconfig, left(content, 200000))` (thoughts: `left(coalesce(title, '') || ' ' || content, 200000)`) per query over the caller's rows. The search queries carry `-- shortcut: per-user to_tsvector at query time; add expression GIN indexes on these exact expressions if one account's search passes ~200 ms`.
- **New sqlc queries**, regenerated into `internal/postgres/gen/`, all filtered by `user_id`:
  - `ListOnThisDayEntries(user_id, before_date, days text[])`: `date < before_date AND to_char(date,'MM-DD') = ANY(days)`, plus the `btrim` non-blank predicate copied from `ListFirstMemoryEntries`, `ORDER BY date DESC LIMIT 21`.
  - `ListOnThisDayThoughts(user_id, before timestamptz, time_zone, days)`: `created_at < before AND to_char(created_at AT TIME ZONE time_zone,'MM-DD') = ANY(days)`, plus the copied non-blank predicate and the `thought_types` join on `user_id`, `ORDER BY thoughts.created_at DESC, thoughts.id DESC LIMIT 21` (as `ListFirstMemoryThoughts`).
  - Both carry the comment `-- shortcut: per-user scan, switch to per-year range ORs if one account passes ~10k rows`.
  - `ListThoughtsCreatedBetween(user_id, created_from, created_to)`: `created_at >= from AND created_at < to`, with the type join, `ORDER BY created_at, id`.
- **Changed sqlc queries.** `SearchJournal` and `SearchAllThoughts` change; their full shape is under API contract, `GET /api/search`. `SearchWishlist` keeps `LIKE` and gains `row_limit`.
- **Backup and restore.** No format change (D4). There is no index, so a large entry cannot break saving or restoring.
- **Browser storage.** One new key, `localStorage["daybook:${userId}:prompt-shuffle"]`, holding exactly `{"date":"YYYY-MM-DD","offset":<non-negative integer>}`.

## API contract

All routes below are private GET routes behind `auth.Service.Middleware`, so they need no Origin check. A missing session gets `401 {"error":{"code":"UNAUTHENTICATED","message":"Sign in required."}}`. Validation failures get `400 {"error":{"code":"invalid_input","message":<sentinel text>}}`, and store failures get `500 storage_error`. Item shapes are the existing `Thought`, `DailyEntry`, `WishlistItem` and `MemoryItem`.

- **`GET /api/thoughts?from=<RFC3339>&to=<RFC3339>`** (F2).
  - Optional; `from` and `to` must be given together, with `from < to`, and are parsed with `time.RFC3339Nano` by `thoughts.ParseCreatedRange`. They cannot be combined with `q` or `typeId`.
  - Any violation returns 400 with the new `thoughts.ErrInvalidRange` "Invalid date range.", added to the thought `handleError`.
  - `200`: `Thought[]` with `from <= createdAt < to`, sorted by `createdAt` then `id`, ascending. Without `from`/`to` the route behaves as today.
- **`GET /api/memories/on-this-day?date=YYYY-MM-DD&timeZone=<IANA>`** (F1). Registered in `read_model_routes.go`; the route calls `readmodels.ParseOnThisDay(date, timeZone)`, then the store method `ListOnThisDay(ctx, userID, params)`.
  - Errors: a bad date gives 400 `ErrInvalidDate` "Invalid date". A zone that fails `location()`, or is neither `UTC` nor a name containing `/`, gives 400 `ErrInvalidTimeZone` "Invalid time zone.". The shared `location()` used by `/api/memories` does not change.
  - `before` is local midnight of `date` in that zone. The rows go through `MergeMemories(entries, thoughts, timeZone, readmodels.Cursor{})`, and only its `items` are kept.
  - `200 {"items": MemoryItem[]}`: at most 20 items, the newest by `occurredOn`, newest first, journal before thought on the same day; `{"items":[]}` when none.
- **`GET /api/review/year/{year}`** (F5). `readmodels.ParseYear` requires `^\d{4}$`; otherwise 400 with the new `readmodels.ErrInvalidYear` "Invalid year.". There is no upper bound: a future year returns zeros.
  - `200 {"year":2025,"daysWritten":120,"totalWords":45210,"longestEntry":{"date":"2025-06-02","words":1840},"busiestWeekday":{"weekday":1,"days":24},"longestStreak":{"count":12,"startsOn":"2025-03-01","endsOn":"2025-03-12"}}`.
  - With no entries, the three objects are `null` and the counts are 0.
  - `weekday` runs 0-6 with Sunday = 0 (Go `time.Weekday`, JS `getDay`). Ties go to the first in Monday-first order; `longestEntry` and `longestStreak` ties go to the earliest date. Streaks stop at the year boundary.
  - The figures come from the pure `readmodels.SummarizeYear(year, rows)`, run over `ListDashboardEntries(user, Jan 1, next Jan 1)` and `countWords`. There is no new SQL.
- **`GET /api/search`** (F6 and F7), changed. Parsing moves to `readmodels.ParseSearch(url.Values, today)`, and the store method becomes `SearchAll(ctx, userID, readmodels.SearchParams)`.
  - **Parameters:**
    - `q`: 1-200 runes after trimming. `tag` (F7): must match `^\p{L}[\p{L}\p{N}_-]{0,49}$`. At least one of the two is required; both together means "tagged and matching". Any violation gives 400 `ErrInvalidSearch` "Invalid search.".
    - `section`: `journal|thoughts|wishlist`, optional; any other value gives 400 `ErrInvalidSearch`.
    - `from` and `to`: optional `YYYY-MM-DD`, inclusive (`from == to` is one day); a bad date or `from > to` gives 400 `ErrInvalidDate` "Invalid date".
    - `timeZone`: required when `from` or `to` is set; otherwise 400 `ErrInvalidTimeZone` "Invalid time zone.". It never reaches SQL.
  - **Query matching:** from `q`, Go builds two arguments. `pattern` is today's escaped `SearchPattern` of the whole trimmed `q`. `tsq` splits `q` into `[\p{L}\p{M}\p{N}]+` tokens, lowercases them, keeps the first 8 (`// shortcut: 8 tokens bound the tsquery, raise if people paste long phrases`), and joins them as `'tok':* & 'tok':*` (quoted, so operators cannot be injected); with no tokens `tsq` is null. Without `q`, both are null.
  - **SQL, journal:** `pattern IS NULL OR lower(content) LIKE pattern OR (tsq IS NOT NULL AND to_tsvector('simple', left(content, 200000)) @@ to_tsquery('simple', tsq))`, ordered by `coalesce(ts_rank(…), 0)` DESC (word matches first), then `updated_at` DESC.
  - **SQL, thoughts:** the same on the title-plus-content expression, keeping the existing `lower(title)`/`lower(content)` and `lower(thought_types.name) LIKE pattern` branches.
  - **Date filters:** the date bounds are `sqlc.narg`. Journal filters on `date`. Thoughts filter on `created_at` instants that Go computes in `timeZone`.
  - **Tag filter:** `sqlc.narg(tag_pattern)` adds `(title or content) ~* tag_pattern`. Go builds `(^|[^[:alnum:]_/&#])#<tag>($|[^[:alnum:]_-])` from the validated tag. Wishlist is `[]` for a tag.
  - **Wishlist:** keeps `SearchPattern` `LIKE`, and is `[]` when a date filter or a tag is set.
  - **Row limits:** 11 rows without a section, 51 with one. The extra row only sets `more`.
  - `200 {"journal":[…≤10 or ≤50],"thoughts":[…],"wishlist":[…],"more":{"journal":false,"thoughts":true,"wishlist":false}}`. Groups that were not requested are `[]` with `more` false.

Unchanged: `GET /api/backup`, `POST /api/restore`, `GET /api/dashboard`, `GET /api/wishlist`, `GET /api/memories`.

## UI

- **F8.**
  - Dashboard: `<p className="hero-prompt" aria-live="polite">`, with `<button type="button" className="ghost">Different prompt</button>` as the third item of `.hero-actions`.
  - Journal: `.prompt` becomes a `div` containing `<span>Today’s prompt</span>`, `<p aria-live="polite">`, and the same button.
  - The offset is read in a `useEffect` on `[userId, today]` and is 0 on the server.
  - `lib/prompt-shuffle.ts` holds `readPromptOffset(storage, userId, today)` and `writePromptOffset(storage, userId, today, offset)`.
- **F2.** `<section className="card s-thoughts" aria-labelledby="day-thoughts-heading">` with the h2 "Thoughts from this day" and `ul.list` > `li` > `Link.row-link` (chip, label). It renders nothing while loading or when empty. On failure it shows `role="alert"` "Unable to load this day's thoughts." plus "Retry thoughts". `lib/dates.ts` gains `localDayRange(date): {from, to}`.
- **F1.** The card described under Behavior, with `onThisDayPath(date, timeZone)` and `onThisDayLabel(occurredOn, today)` in `lib/memories.ts`, and the `MemoryItem` items reused.
- **F3.**
  - `lib/types.ts` gains `BackupDocument = { schemaVersion: number; dailyEntries: { date: string; content: string }[] }`, the fields of `postgres/backup.go` that the export reads.
  - A new `<section className="settings-card" aria-labelledby="markdown-heading">` sits after the backup card. It has the h2 "Export as Markdown" and a `p` that always reads: "Markdown files are readable plain text, like the JSON backup, and cannot be restored. Use Export backup to keep a restorable copy."
  - Loading shows `role="status"` "Loading entries…". Errors show `role="alert"` with "Retry". The select has a label ("Year").
  - `lib/markdown-export.ts` holds `entryYears(doc)`, `toMarkdown(doc, year | null)` and `downloadText(name, text)`, which uses a Blob with `text/markdown;charset=utf-8` and revokes the object URL.
  - `toMarkdown` output: `# Daybook journal` (or `# Daybook journal – 2025`), then for each non-blank entry, ascending, `## Tuesday, 31 December 2024`, a blank line, and the content verbatim with trailing whitespace trimmed. Blocks are separated by one blank line, and the file ends with exactly one newline. Weekday and month names come from fixed English arrays and UTC getters.
- **F4.** Route `app/(authenticated)/week/page.tsx` renders `<WeekPage />` (`features/review/week-page.tsx`).
  - The page uses `PageHead` with section `home`, h1 "Your week", and an `.strip` of stats: Days written, Words, Thoughts captured, Goals due or overdue.
  - The three fetches (Behavior F4) run under `Promise.all` and share one AbortController. Failure shows `role="alert"` "Unable to load your week." plus "Retry".
  - `lib/review.ts` holds `weekSummary(activity, today): {days: {date: string; words: number}[]; daysWritten: number; totalWords: number}` (`days` is `lastDays(activity, today, 7)`, oldest first) and `goalsDue(items, today): {item: WishlistItem; overdue: boolean}[]`, sorted by `endsOn` ascending. Overdue rows say "Overdue"; others show their end date.
- **F5.** Route `app/(authenticated)/year/[year]/page.tsx` awaits `params` and calls `notFound()` unless the year matches `/^\d{4}$/`. It renders `<YearPage year={…} />` with h1 "{year} in review" and Previous/Next `Link`s in `page-actions`. A failed fetch shows `role="alert"` plus "Retry". Goals completed comes from `goalsCompletedIn(items, year)` in `lib/review.ts`, using the local year of `completedAt`.
- **F6.**
  - Above the results, two `div[role=group]` rows, labelled "Section" (All / Journal / Thoughts / Wishlist, matching the "Wishlist" group heading) and "Date", of `button[aria-pressed]`. They are buttons, so the Tab trap still covers them (disabled ones are skipped), and they reset when the palette opens.
  - `PaletteItem` gains the action `"section"`. `choose()` sets the filter and keeps the palette open.
  - `lib/search.ts` gains `searchRequestPath(query: string, filters: {section: "journal" | "thoughts" | "wishlist" | null; from: string | null; timeZone: string}): string`. It applies `tagQuery`, then appends `tag`, `q`, `section`, `from` and `timeZone` in that order (`from` and `timeZone` only when `from` is set and section is not wishlist). The palette never sends `to`.
  - `searchPaletteGroups(query, results, recentDates, ctx)`: `ctx` gains `section`. In All mode a group gets its "Show all … results" option when its length exceeds its cap or its `more` flag is true.
  - The palette keys found results by the full request path (not `query`), and the filter state is in the fetch effect's dependencies, so an old mode's results never render after a filter switch.
  - `highlightRange` highlights the earliest occurrence of any query token. The `SearchResult` type gains `more`.
- **F7.**
  - `lib/tags.ts` holds `parseTags(text): string[]` and `tagQuery(query): {tag: string; rest: string} | null` (a leading `#tag` followed by the end or whitespace; `rest` is the trimmed remainder). The rule: `#` at the start of the text, or after a character that is not a letter, digit, `_`, `/`, `&` or `#`; then a letter, then up to 49 letters, digits, `_` or `-`; nothing after that may be a letter, digit, `_` or `-`. Tags compare in lowercase.
  - `components/tag-list.tsx` renders `TagList({text})`: buttons `<button type="button" className="tag" aria-label="Search for #work"><span className="chip">#work</span></button>`. They are 44px buttons, never placed inside a link, an option or another button. The thought editor reuses it under "Tags in this thought".
  - `openSearch(query = "")` and a palette prop `initialQuery`. The header buttons become `onClick={() => openSearch()}`.

## Security and privacy

- **Tenant isolation:** every new query filters `user_id` (D2). Each route calls `userID()` first and never reads an ID from the request.
- **Auth and Origin:** every route is GET behind Middleware. There are no new mutations, so the exact-Origin rule is unaffected.
- **Injection:** `tsq` holds at most 8 quoted letter, mark and digit tokens. A tag must match `^\p{L}[\p{L}\p{N}_-]{0,49}$` before it is placed in a regex. Dates are parsed before use. The F1 zone, the only one sent to SQL, must pass `time.LoadLocation` and be `UTC` or contain `/`, so `Local` or an abbreviation cannot cause a 500 or a fixed-offset mismatch with `MergeMemories`.
- **What could leak:**
  - The Markdown file is plain text on the device, like the JSON backup. The card says so, and it is created only after a click.
  - The prompt key stores a date and a number, with no content.
  - Error messages are fixed sentinel strings.
  - Full entry text for F5 stays on the server; only aggregates are returned.

## Acceptance criteria

Web-unit tests run under `npm test` (`apps/web/test/*.test.ts`, `tsx --test`, no DOM). Go tests run under `bash scripts/test-api.sh`; "route" tests use the fake stores, "store" tests run against Postgres in a rolled-back transaction with two users, "unit" tests are pure. The e2e tests need the live stack and a throwaway account; they run in the shared fixture account, so they mock routes with `page.route` or create their own data.

- AC-1 (web-unit): `dailyPrompt("2026-09-07")` and `dailyPrompt("2026-09-07", 0)` both equal "What are you carrying with you today?".
- AC-2 (web-unit): offsets 1-13 give 13 distinct prompts, none equal to offset 0, and offset 14 equals offset 0.
- AC-3 (web-unit): `readPromptOffset` returns 0 in each of these cases: the key is missing, the date is not today, the value is not JSON, the offset is negative or not an integer, or `getItem` throws. It returns 3 for `{"date":"2026-11-04","offset":3}`.
- AC-4 (web-unit): `writePromptOffset(stub, 7, "2026-11-04", 4)` stores exactly `{"date":"2026-11-04","offset":4}` under `daybook:7:prompt-shuffle`, and does not throw when `setItem` throws.
- AC-5 (web-unit, source read): `journal-page.tsx` and `dashboard-page.tsx` both contain "Different prompt". `journal-page.tsx` still contains `` `daybook:${userId}:journal:${date}` `` and `isToday &&`.
- AC-6 (go, store): `ListThoughtsCreatedBetween` returns only the caller's thoughts with `from <= created_at < to`, in ascending order. A thought created exactly at `to` is excluded.
- AC-7 (go, route): each of these returns 400 `invalid_input` "Invalid date range.": only `from`; `from >= to`; `from=2026-11-04`; `from`/`to` together with `q`. `?q=INSENSITIVE&typeId=1e0` still passes as before.
- AC-8 (web-unit): with `process.env.TZ = "America/New_York"`, `localDayRange("2026-03-08")` returns `{from:"2026-03-08T05:00:00.000Z", to:"2026-03-09T04:00:00.000Z"}`.
- AC-9 (e2e): a thought captured in the test appears under "Thoughts from this day" on `/journal/{today}` and links to `/thoughts/{id}`. On `/journal/{yesterday}`, after the `/api/thoughts?from=` response has arrived, the heading count is 0. With that route failed via `page.route`, the page shows the alert "Unable to load this day's thoughts." and "Retry thoughts".
- AC-10 (go, store): for date 2026-11-04 in UTC, entries dated 2025-11-04 and 2024-11-04 are returned, in that order. Not returned: an entry dated 2026-11-04, one dated 2025-11-05, a whitespace-only entry, and the other user's 2025-11-04 entry.
- AC-11 (go, store): 2027-02-28 returns the 2024-02-29 and 2026-02-28 entries. 2028-02-29 returns 2024-02-29 only. 2028-02-28 returns 2027-02-28 and not 2024-02-29.
- AC-12 (go, store): a thought created at 2025-11-04T23:30:00Z is returned for `date=2026-11-05&timeZone=Asia/Tokyo` and for `date=2026-11-04&timeZone=UTC`. It is not returned for `date=2026-11-04&timeZone=Asia/Tokyo`.
- AC-13 (go): route: a bad `date` gives 400 "Invalid date"; `timeZone=Nowhere/Zone`, `timeZone=Local` and `timeZone=CET` each give 400 "Invalid time zone." (not 500); a fake store with no items gives exactly `{"items":[]}`. Store: 25 matches on Nov 4 (one entry per year 2001-2025, plus thoughts) return 20 items, which are the 20 newest by `occurredOn` with the exact expected dates.
- AC-14 (web-unit): `onThisDayPath("2026-11-04","Europe/London")` returns exactly `/api/memories/on-this-day?date=2026-11-04&timeZone=Europe%2FLondon`. `onThisDayLabel("2024-02-29","2027-02-28")` returns "3 years ago", and `onThisDayLabel("2025-11-04","2026-11-04")` returns "One year ago".
- AC-15 (e2e, `page.route` on `/api/memories/on-this-day*`): an empty response shows the card with "Nothing from this day in earlier years yet.". A 4-item response shows 3 rows with their labels and `memoryHref` links, and "Show all 4" reveals the fourth. The header link "All memories" goes to `/memories`.
- AC-16 (web-unit): `toMarkdown` over the entries 2025-01-02 "B", 2024-12-31 "A" and 2025-03-01 "  \n" returns exactly `# Daybook journal\n\n## Tuesday, 31 December 2024\n\nA\n\n## Thursday, 2 January 2025\n\nB\n`.
- AC-17 (web-unit): `toMarkdown(doc,"2025")` contains only 2025 entries under `# Daybook journal – 2025`. `entryYears` returns `["2025","2024"]` and ignores blank entries. An entry line `# Plan` is kept verbatim.
- AC-18 (web-unit, source read): `settings-page.tsx` still contains `accept=".json,application/json"` and `href="/api/backup"`, and contains "cannot be restored" and not "unencrypted".
- AC-19 (e2e): on `/settings`, clicking "Load entries" and then "Download Markdown" produces the download `daybook-journal-all.md`, whose text starts with `# Daybook journal`.
- AC-20 (web-unit): `weekSummary(activity,"2026-11-04")` returns `days` for 2026-10-29 to 2026-11-04 (7 items, oldest first, missing days with words 0), `daysWritten` counting days with words > 0, and `totalWords` as their sum; 2026-10-28 is excluded.
- AC-21 (web-unit): `goalsDue(items,"2026-11-04")` returns an `active` item ending 2026-11-03 with `overdue: true`, and `active` or `upcoming` items ending 2026-11-04 to 2026-11-10 with `overdue: false`, sorted by `endsOn`. It excludes `complete` and `dropped` items and an `endsOn` of 2026-11-11.
- AC-22 (e2e): the dashboard link "Review your week" opens `/week`, which shows "Days written", "Words", "Thoughts captured" and "Goals due or overdue".
- AC-23 (go, unit): `SummarizeYear` counts days and words with `countWords`, picks the earliest longest entry, and breaks a weekday tie Monday first. It splits a 2024-12-30 to 2025-01-02 run into a streak of 2 in each year. `json.Marshal(SummarizeYear(2019, nil))` is exactly `{"year":2019,"daysWritten":0,"totalWords":0,"longestEntry":null,"busiestWeekday":null,"longestStreak":null}`.
- AC-24 (go): route: `GET /api/review/year/25` and `/20x5` each give 400 "Invalid year."; `/2999` reaches the store. Store: the year summary for 2999 is all zeros, and the other user's entries are never counted.
- AC-25 (web-unit): `goalsCompletedIn(items, 2025)` counts only items whose `completedAt` falls in local year 2025.
- AC-26 (e2e): `/year/{current}` shows "{current} in review", has no next link, and its previous link opens `/year/{current−1}`. `/year/abc` shows the not-found page.
- AC-27 (go, store): an entry of about 1.5 MiB made of distinct tokens saves; `SearchAll` with a token from its start and with a token past character 200,000 both find it without error; a backup containing it exports and restores.
- AC-28 (go, unit): `ParseSearch` turns `q="walk to park!"` into tsq `'walk':* & 'to':* & 'park':*` and pattern `%walk to park!%`. `"%_\"` gives a null tsq and an escaped pattern (no error). A 100-token query keeps only the first 8 tokens. 201 runes, `section=x`, `tag=1abc` or neither `q` nor `tag` give `ErrInvalidSearch`; `from` without `timeZone` gives `ErrInvalidTimeZone`; `from>to` gives `ErrInvalidDate`.
- AC-29 (go, store): `q=walk` finds an entry that says "Walking" and ranks an entry with three matches above one with a single match. `q=park` ranks "park" above "skatepark" (substring-only). `q=ark` finds "park"; `q=公園` finds "今天去公園散步"; `q=example.com` finds "see example.com"; `q=3.5` finds "ran 3.5 km". Queries made of a lone combining mark (`́`) and of `²` return no error and empty groups. The other user's match is absent. F6 rewrites `TestGlobalSearchIsLiteralGroupedCappedAndTenantScoped` for the new signature, keeping its literal `%_\`, cap and tenant assertions.
- AC-30 (go, store): with 12 matches and no section, the journal group has 10 rows and `more.journal` is true. With `section=journal` it has 12 rows, `more.journal` is false, and thoughts and wishlist are `[]`.
- AC-31 (go, store): `from=2026-11-01&to=2026-11-03&timeZone=Asia/Tokyo` returns the entry dated 2026-11-03 and not the one dated 2026-11-04. It returns a thought created at 2026-10-31T16:00:00Z. Wishlist is `[]`. `from=to=2026-11-03` returns the 2026-11-03 entry.
- AC-32 (web-unit): `highlightRange("Walking in the park","park walk")` returns `[0,4]`.
- AC-33 (web-unit): with `more.journal` true in All mode, the 5/4/3 caps hold and the last journal option is "Show all journal results" with action `"section"`. With 7 journal rows and `more.journal` false, that option also appears. With `ctx.section` `journal`, 50 journal rows show and no Thoughts or Wishlist group. The pinned Go-to titles are unchanged.
- AC-34 (web-unit): `searchRequestPath` with `{section: null, from: null, timeZone: "Europe/London"}` returns `/api/search?q=walk` for `walk`, `/api/search?tag=work` for `#work`, `/api/search?tag=work&q=standup` for `#work standup`, and `/api/search?tag=wor` for `#wor`. With `{section: "thoughts", from: "2026-10-05", timeZone: "Europe/London"}` it returns `/api/search?q=walk&section=thoughts&from=2026-10-05&timeZone=Europe%2FLondon`; with section `wishlist` the `from` and `timeZone` are dropped.
- AC-35 (web-unit): `parseTags` gives the expected result for every row of `apps/api/internal/readmodels/testdata/hashtags.json`: `# Title`, `issue #12`, `#3`, `x.com/a#b`, `&#39;`, `##x`, `c#` and `é#work` give `[]`. `#worké` gives `["worké"]` (so it is not `#work`). `(#tag)` gives `["tag"]`, `#fade` gives `["fade"]`, `#Work #work` gives `["work"]`, `#Café` gives `["café"]`, and a 51-letter tag gives `[]`.
- AC-36 (go): unit: tag validation and the exact built pattern string. Store: the same fixture's rows, saved as entries and thoughts, go through `SearchAll` with `tag` and match exactly where `parseTags` finds the tag. `tag=work` returns items containing `#Work` and excludes `#work-around`, `x.com/a#work`, `é#work`, `#worké` and the other user's `#work`. `tag=work&q=standup` returns only the `#work` item that mentions "standup". `tag=café` matches `#Café`, which fails loudly on a C-locale database.
- AC-37 (go, route): neither `q` nor `tag`, `tag=1abc`, `tag=a b`, or a 51-character tag each give 400 "Invalid search."; `q` together with a valid `tag` gives 200.
- AC-38 (e2e): the test creates a thought containing `#work`, then clicking `#work` under it in `/thoughts` opens the palette with `#work` in the input and lists that thought. Its editor `/thoughts/{id}` shows "Tags in this thought". Tab cycles the input, the filter buttons and back to the input.
- AC-39 (go): the existing backup tests pass unchanged with `schemaVersion` 4.
- AC-40 (web-unit, source read): after each feature, `docs/CODEBASE.md` contains that feature's string: F8 `prompt-shuffle`, F2 `/api/thoughts?from=`, F1 `/api/memories/on-this-day`, F3 `Markdown`, F4 `/week`, F5 `/api/review/year`, F6 `word-prefix`, F7 `tag=`.
- AC-41 (e2e): on the dashboard, clicking "Different prompt" changes the hero prompt text; `/journal/{today}` then shows that same prompt.
- AC-42 (e2e, `page.route('**/api/search?*')` capturing URLs): typing `walk`, then clicking Thoughts and Past month, sends `section=thoughts` and `from` and `timeZone`; choosing "Show all journal results" sends `section=journal` and the palette stays open; closing and reopening the palette and typing sends no filter parameters.

## Alternatives considered

- **Minimal** (rejected). Year in review would download the whole backup into the browser and needs a TypeScript word count that matches Go. It keeps the search response shape, so the client gets no "more" signal. It nests tag buttons inside options and the memory toggle. It missed that the palette clears its query when it opens.
- **Data-first** (rejected). `websearch_to_tsquery` has no prefix matching, which breaks as-you-type search. Its day bounds are computed on the server with an extra `timeZone`. It adds an unrequested `thoughtsCaptured` query, and it also nests tag buttons.
- **Word matching only, with expression GIN indexes (`000008`).** Drops substring matching that works today (CJK, mid-word, `3.5`, `example.com`), and an existing entry past the 1 MB tsvector limit would fail `CREATE INDEX`, leave migrate dirty and stop `api` from starting. Once the substring branch is ORed in, the index cannot serve the query anyway.
- **On this day as a `/api/memories` parameter.** The cursor is versioned and bound to a zone, so a separate non-paginated route carries less risk.
- **On this day filtered in Go** (UTC MM-DD over a ±1-day set, exact local day via `time.In`). Keeps the zone out of SQL but needs a larger candidate limit; the `UTC`-or-`/` rule is smaller.
- **A tags table or tsvector generated columns.** A tags table needs backup `schemaVersion` 5 and changes to `Parse`. Generated columns rewrite both tables. A regex on the text does the same job.
- **The `english` text-search config.** Stemming changes results for non-English entries.
- **ConfirmDialog for the Markdown warning.** Its confirm button is always red and destructive, while inline text is always visible.

## Open questions

- **On this day card when there is nothing to show?** Default: always visible once loaded, with "Nothing from this day in earlier years yet.".
- **On this day with more than 3 items?** Default: first 3, then "Show all {n}" in place; the API caps at 20 and older items on that date stay only in `/memories`.
- **Feb 29 in non-leap years?** Default: shown on Feb 28 (D3).
- **Markdown export: entries only, or thoughts too?** Default: entries only.
- **Lines starting with `#` inside Markdown content?** Default: verbatim, so they render as headings.
- **Keep substring matching in ranked search, or accept the regressions of word-only matching (CJK, mid-word, punctuated numbers, `example.com`)?** Default: keep it, ORed and ranked after word matches, with no index (per-user scan at personal scale).
- **Keep the thought type-name match in ranked search?** Default: keep it, as a `LIKE` OR branch ranked with the substring matches.
- **Move `/api/thoughts?q=` to ranked search too?** Default: no, it stays `LIKE`.
- **Tag plus words in one search?** Default: a leading `#tag` is pulled out and the rest is sent as `q`; both must match.
- **Partial tags while typing (`#wor`)?** Default: exact match only, so nothing is listed until the tag is complete. Prefix matching would make a `#work` button also list `#workshop`.
- **Hex-like words (`#fade`, `#bad`)?** Default: they count as tags.
- **Weekly review window?** Default: the rolling last 7 days, not an ISO week.
- **Week goals stat:** Default: one "Goals due or overdue" stat, with overdue rows marked, overdue computed by the browser's date.
- **Year in review link in January?** Default: the previous year; from February the current year.
- **Floor for "Previous year"?** Default: none; stepping back through empty years is accepted.
- **Prompt shuffle reset?** Default: daily, through the date stored in the key.
- **Landing copy `specs/2026-11-04-landing-page-design.md:72` ("gathers what you wrote on the same date in earlier years")?** Default: no change. The F1 card now backs the claim, and the Memories page stays newest first.

## Verification and documentation

Per feature, from the repository root:
- `npm test`.
- `npm --prefix apps/web run build` for page features: F2, F1, F3, F4, F5, F6 and F7.
- For F2, F1, F5, F6 and F7: run `docker info` first, then `bash scripts/test-api.sh` and `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`. If Docker is down, report these as blocked.
- The e2e ACs run on the live stack with a throwaway account, which is cleaned up afterwards.

`docs/CODEBASE.md` changes (AC-40), made in each feature's own commit:
- **F8, line 11:** add the `daybook:${userId}:prompt-shuffle` key (`{date, offset}`, reset daily) next to the sidebar key.
- **F2, line 29:** `GET /api/thoughts?from=…&to=…` accepts RFC3339 instants (half-open on `createdAt`), which cannot be combined with `q` or `typeId`.
- **F1, line 29:** add `GET /api/memories/on-this-day?date&timeZone` (at most 20 newest items, the Feb 28/29 rule, zone must be `UTC` or contain `/`; thought day = `createdAt` in `timeZone`).
- **F3, line 33:** Settings also exports a year or all entries as Markdown, built in the browser from `GET /api/backup`. The file is plain text and cannot be restored.
- **F4, line 11:** add `week` to the route list.
- **F5, line 11:** add `year` to the route list.
- **F5, line 29:** add `GET /api/review/year/{year}` (aggregates only, any four-digit year) and say that the dashboard covers 370 days while the year view uses this endpoint.
- **F6, line 11:** rewrite the Search sentence: word-prefix matches ranked first, then substring matches, with section and date filters, `more` flags, up to 50 results in one section, and no index (per-user scan).
- **F7, line 11:** add the tag rule and the `tag=` search parameter (combinable with `q`), and say that tag buttons open the palette.
