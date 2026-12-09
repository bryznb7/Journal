# 0024. Search runs in SQL on parameters validated in Go

Status: Superseded by 0076: search runs in the browser on the decrypted snapshot.
Recorded: 2026-12-01, from code comments; amended 2026-12-07 (issues #60 and #66).
Related: [0063](0063-search-and-on-this-day-indexes.md).

## Context

`GET /api/search` takes free text, a hashtag, a section, dates and a time zone from the client and runs them against every entry, thought and wishlist item of the account.
The text reaches `LIKE` patterns, a `tsquery` and a POSIX regular expression, where unvalidated input could change what the query means or costs.
PostgreSQL refuses to build a `tsvector` past its size limit, and an entry can hold up to a 2 MiB write.

## Decision

`readmodels.ParseSearch` validates every parameter and builds everything that reaches SQL: the escaped `LIKE` pattern, a prefix `tsquery` of every letter, mark or number token (at most 100, since the query is at most 200 characters), and the tag regex.
A tag must match `^\p{L}[\p{L}\p{N}_-]{0,49}$` before it goes inside the POSIX regex, so it can hold only letters, digits, `_` and `-`.
The time zone only turns `from` and `to` into the `CreatedFrom` and `CreatedTo` instants used for thoughts, and never reaches SQL as text.
`Store.SearchAll` expects parameters from `ParseSearch`, and each query fetches `RowLimit` rows, one more than it returns, so the extra row sets that group's `more` flag.
The word match reads `search_vector`, a stored `to_tsvector` with the `simple` configuration over the first 200,000 characters of a text, which keeps every `tsvector` under PostgreSQL's 1 MB limit (recorded in `docs/superpowers/specs/2026-11-04-features-1-8-design.md`), while `LIKE` still matches anywhere, so a token past that prefix is still found.
Wishlist items have no single day and are not tag-searched, so a date or tag filter leaves the wishlist group empty.

## Consequences

A new search parameter goes through `ParseSearch`.
The indexes that serve these matches, and what they cost, are ADR 0063.

## Code

- `apps/api/internal/readmodels/readmodels.go`: `ParseSearch`, `SearchPattern`
- `apps/api/internal/postgres/read_models.go`: `Store.SearchAll`
- `apps/api/db/queries/read_models.sql`: `SearchJournal`, `SearchAllThoughts`, `SearchWishlist`
- `apps/api/internal/postgres/read_models_test.go`: `TestSearchLargeEntrySavesSearchesAndRoundTrips`, `TestSearchUsesEveryWordOfALongQuery`
