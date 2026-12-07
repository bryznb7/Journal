# 0019. Go and SQL agree on which entries are blank

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Whether a day counts as written decides the streak, the calendar, the dashboard, memories, on this day, the reminder's "already written" check and the version rules.
Go code (`daily.TrimBlank` and the word counts) and SQL predicates both decide it.
`unicode.IsSpace` omits the byte order mark, and PostgreSQL's `btrim` trims only spaces unless it is given a character list.

## Decision

A blank entry holds only characters that `unicode.IsSpace` reports, plus U+FEFF.
`daily.TrimBlank` trims exactly that set, and every SQL blank check calls `btrim` with the same explicit list: tab through carriage return, space, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF and U+0085.
The list spells U+000B as `\x0b`, never `\v`: PostgreSQL before 18 reads `E'\v'` as the letter v, so `btrim` trimmed a v from both ends of every entry and an entry of only v counted as blank (`TestEntryOfLetterVIsWritten`).
`TestBlankEntryCharsetMatchesGo` walks every rune Go treats as blank and checks that the SQL-backed reads agree, and `TestNELIsBlankInEveryQuery` checks U+0085 in each query that carries the list.

## Consequences

Without this, the streak, calendar and dashboard disagree with the word counts.
The list is repeated in every query that checks blankness; a new such query copies it, and the tests must cover it.

## Code

- `apps/api/internal/daily/daily.go`: `TrimBlank`
- `apps/api/internal/postgres/journal.go`: the version rules that call it
- `apps/api/db/queries/read_models.sql`, `journal.sql`, `reminders.sql`: the `btrim` predicates
- `apps/api/internal/postgres/journal_test.go`: `TestBlankEntryCharsetMatchesGo`, `TestEntryOfLetterVIsWritten`, `TestNELIsBlankInEveryQuery`
