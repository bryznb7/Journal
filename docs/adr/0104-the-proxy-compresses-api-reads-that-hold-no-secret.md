# 0104. The proxy compresses API reads that hold no secret

Status: Accepted.
Recorded: 2027-01-01.
Related: [0007](0007-client-address.md), [0076](0076-end-to-end-encryption.md), [0077](0077-photos-and-audio.md), [0097](0097-the-backup-etag-names-the-backup-format.md).

## Context

Next.js compresses the pages and scripts it serves, but the API's JSON went out at full size.
For an account with two years of days and 400 thoughts, the list of thoughts is about 620 kB and the backup that search downloads about 2.9 MB.
Base64 ciphertext still shrinks by about a third, and lists of dates shrink by more than four fifths.

Compressing a secret over HTTPS can leak it.
In the BREACH attack, a hostile page makes the browser repeat a request and puts a guess into it; when the answer holds both the guess and a secret, a right guess compresses better, and the length on the wire shows it.
The attack needs a compressed answer, a secret in it, and text the attacker chose in the same answer.

## Decision

`deploy/Caddyfile` compresses answers of `/api/*` with zstd at its fastest level or gzip at level 5, whichever the browser accepts, with zstd first.

- **Only GET.**
  Every answer that creates a secret, such as a two-factor secret or recovery codes, answers a POST, and answers to writes are small.
- **Never `/api/auth/*`, `/api/account/*` or `/api/encryption/*`.**
  These routes answer the email address, the signed-in devices, the wrapped journal keys and any writing that is not encrypted yet.
  The rule names paths and not single routes, so a new route under them is left out from the start.
- **What is left gives the attack nothing to guess.**
  The other reads hold ciphertext, dates, counts and settings, with plain writing only for an account that has not turned on encryption yet.
  They repeat nothing from the request but a date, month or year that the API checked.
  The session cookie is `SameSite=Lax` too, so another site cannot send a background request as the person.
- **Photos and audio stay as they are.**
  They are `application/octet-stream`, which Caddy does not compress by default, and encrypted bytes do not shrink.
- **In the proxy, not in the API.**
  Caddy already changes the `ETag` and `If-None-Match` to match, and adds `Vary`; the API would need its own code for that.

## Consequences

A new GET route outside the three excluded paths is compressed, so one that answers a secret, or that repeats free text from the request beside private text, belongs under an excluded path or needs its own exclusion.
Caddy adds the encoding to the backup's `ETag`, as in `"6-42-zstd"`, and removes it again from `If-None-Match`, so a saved backup still gets its 304, and so does one saved with the plain tag before this change.
A browser whose chosen encoding changes, or a rollback of this change, downloads the backup once more in full.
The proxy spends more processor time: about 3 to 5 ms for the list of 400 thoughts and 14 to 25 ms for the 2.9 MB backup.
On a PC that publishes the app only to itself, that time buys nothing, because no network carries the answer.
Caddy does not compress an answer under 512 bytes.

## Code

- `deploy/Caddyfile`: `@compress`, `encode`
- `apps/web/test/operations.test.ts`: "Caddy compresses only GET answers of the API, and never one that can hold a secret"
