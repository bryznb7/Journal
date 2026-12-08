# 0066. Typed addresses leave server memory on a timer, and Help and /privacy quote numbers the auth tests generate

Status: Accepted.
Recorded: 2026-12-07, for issues #90 and #56.
Related: [0005](0005-sign-in-lockout.md), [0006](0006-mail-and-signup-budgets.md), [0011](0011-purge-unverified-and-expired.md), [0028](0028-response-shape-fixtures.md).

## Context

`/privacy` tells people how long the server keeps the IP address and the email they type, and the owner may publish it as final.
The rate limiter keeps both in the process-local `attempts` map, keyed for example `login:<email>|<ip>`, for `limitWindow` (15 minutes).
Expired entries used to be deleted only when a later request reached the limiter, so on a quiet server an address could stay in memory for hours or days.
The email-change budget (ADR 0006) keyed the typed new address for `emailChangeWindow`, 24 hours, while the page promised 15 minutes.
Help and `/privacy` wrote these numbers by hand, and the only check searched the Go source for text such as `15 * time.Minute`.

## Decision

`Service.RunPrune` owns a ticker of `limitPruneInterval` (30 seconds) and deletes expired entries on each tick (`pruneOnTicks`, `pruneAttempts`), whether or not requests arrive; `cmd/api` starts it with the server context, which stops it.
The ticker lives inside `RunPrune` rather than in `main.go`, because the interval is part of what `/privacy` states.
An entry for a typed address therefore leaves memory at most `limitWindow` plus one interval, 15.5 minutes, after it was first counted, and `/privacy` says "up to 16 minutes".
The email-change budget keys the new address as `email-change-to:` plus `Service.addressDigest`, an HMAC-SHA256 under a 32-byte key drawn from `crypto/rand` in `New` and never stored or logged, so the 24-hour key is not the address.
This is more private than stating 24 hours: the budget still counts one address across accounts, but nothing in memory can be read back as the address, and a restart replaces the key along with the counts.
`/privacy` says that email-change links are counted in memory for 24 hours per account and per new address, and that only a one-way code made from the address is kept.
`TestStatedLimits` writes every number Help and `/privacy` quote from the auth package to `apps/api/internal/auth/testdata/stated-limits.json`: the 15-minute window, the code attempts and recovery codes, the unverified-account days, the link lifetimes, the 24-hour email-change window, the passkey limit and the passkey ceremony minutes (ADR 0071), and the minutes an address stays in memory, which it measures by running the limiter and `pruneAttempts` at every tick offset rather than adding constants.
Like the response-shape fixtures (ADR 0028), a missing file is written and the run fails, and a changed number fails until the file is deleted and written again.
`apps/web/test/help.test.ts` and `apps/web/test/legal.test.ts` read that file and check that the pages say each number.

## Consequences

Changing `limitWindow`, `limitPruneInterval`, `emailChangeWindow` or another quoted constant fails the Go tests until the fixture is regenerated, and then fails the web tests until Help and `/privacy` say the new number.
The limiter takes its lock every 30 seconds even when idle, which is negligible.
Two api processes would hold different digest keys, as they already hold different counters (ADR 0005).
`TestLimiterPrunesWithoutRequests` checks that ticks alone empty the map, `TestAddressDigestIsKeyedPerProcess` that the digest is stable in one process and differs between two, and `TestEmailChangeMailBudget` that no email-change key holds an address.

## Code

- `apps/api/internal/auth/auth.go`: `limitWindow`, `limitPruneInterval`, `Service.RunPrune`, `Service.pruneOnTicks`, `Service.pruneAttempts`, `Service.addressDigest`, `New`
- `apps/api/internal/auth/account.go`: `Service.changeEmail`
- `apps/api/cmd/api/main.go`: `go accounts.RunPrune(ctx)`
- `apps/api/internal/auth/stated_limits_test.go`: `TestStatedLimits`, `addressRetention`
- `apps/api/internal/auth/testdata/stated-limits.json`
- `apps/api/internal/auth/auth_test.go`: `TestLimiterPrunesWithoutRequests`, `TestAddressDigestIsKeyedPerProcess`
- `apps/api/internal/auth/integration_test.go`: `TestEmailChangeMailBudget`
- `apps/web/features/legal/privacy-text.tsx`: `PrivacyText`
- `apps/web/test/help.test.ts`, `apps/web/test/legal.test.ts`
