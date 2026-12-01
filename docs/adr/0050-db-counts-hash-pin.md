# 0050. The web tests pin db-counts.sql by an LF-normalised hash

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0051](0051-logs-carry-no-personal-data.md).

## Context

`scripts/db-counts.sql` is the vetted privacy-safe query: it prints account ids and row counts, never journal text or email addresses, and the migration, restore and backup checks compare its output.
It changes only with the owner.
`core.autocrlf` gives a Windows checkout CRLF line endings, so a hash over the raw bytes differs between checkouts of the same commit.

## Decision

`apps/web/test/operations.test.ts` hashes `scripts/db-counts.sql` with SHA-256 after replacing every `\r\n` with `\n` and compares the result with a fixed hash, so the file must stay as it is on `main`.

## Consequences

Any edit to `scripts/db-counts.sql`, comments and whitespace included, fails the test until the owner approves the change and the hash is updated in the same commit.
Updating the hash alone to make the test pass bypasses the owner's review.

## Code

- `apps/web/test/operations.test.ts`: the `db-counts.sql` hash assertion
- `scripts/db-counts.sql`
- `test/ops-check.test.js`: the byte comparison with `main`
