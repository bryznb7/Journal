# 0103. Search reads a word index that lives in memory with the opened journal

Status: Accepted.
Recorded: 2027-01-01.

## Context

The server holds only sealed text, so search runs in the browser ([ADR 0076](0076-end-to-end-encryption.md)).
It split every entry into words again on each render of the search window, so each key, arrow key and mouse move in a ten-year journal froze the page for about 0.2 seconds, and for more than a second on a slow phone.
An index written to the device would be plain text at rest.

## Decision

`indexJournal` reads the opened journal once and gives each different word a number; each entry and thought becomes the list of its words' numbers.
The different words sit in one string, so a query finds the words that start with or contain it in one pass, then reads numbers instead of text.
The text itself is read only for a query that is more than one word and that the numbers do not settle.
The index is built in slices of about 10 ms with a pause between them, so typing and scrolling go on while it is built, and the window shows results only when it is complete, because a partial index would show wrong ones.
It is kept in a `WeakMap` under the opened journal, so it is never stored and goes when that journal is let go.
The window keeps its results until the query, a filter or the journal changes.

`apps/web/test/reference-search.ts` keeps the search that reads the whole text, and `apps/web/test/search-index.test.ts` compares the two over random journals in several scripts.
A change to what search finds changes both.

## Consequences

Words are compared after lowercasing the whole text, as before, because lowercasing a Greek or Turkish word can depend on what surrounds it.
The index takes memory beside the opened journal, about 4 bytes for each word written plus each different word once.
A changed journal is indexed again from the start, in slices, while the window keeps showing the results of the previous copy.
One very long entry is a single slice.

## Code

- `apps/web/lib/word-index.ts`: `wordIndexBuilder`, `markWords`
- `apps/web/lib/local-search.ts`: `indexJournal`, `searchJournal`
- `apps/web/components/search-palette.tsx`: `SearchPalette`
