# 0011. An hourly purge deletes never-verified accounts after seven days and expired sessions and links

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2026-12-24, old reminder claims and the unused reminder columns (issue #136).
Related: [0015](0015-tenant-isolation.md), [0026](0026-reminder-claims.md), [0071](0071-passkeys.md).

## Context

A sign-up that is never verified leaves an email address, a name and a password hash of someone who may never have asked for an account, and the privacy page and Help promise that such accounts are deleted after 7 days.
Expired sessions and account tokens are already refused by every query, but they would otherwise stay in the database for good.
Deleting an unverified account while its owner holds a fresh link would break a verification in progress: someone who resends the link on day 6 must be able to use it for its full 24 hours.
Every other query in the api is scoped to one user, so a statement that deletes across all users needs a clear, narrow rule.

## Decision

`Service.PurgeUnverified` deletes local accounts with no `email_verified_at`, a non-null `password_hash`, a `created_at` older than `unverifiedLifetime` (7 days), and no unexpired `verify` token; `app_settings` and everything else go by cascade.
Signing up again for a still-unverified address sets `created_at` to now, so the 7 days restart.
An account that holds an unexpired `verify` link is kept, so a resent link keeps the account for that link's 24 hours.
Verified accounts and legacy rows without a password hash are never touched.
`Service.PurgeExpired` deletes sessions, account tokens and passkey ceremonies (ADR 0071) whose `expires_at` has passed, for every user; it is cross-tenant like `ClaimDueReminders`, and it never touches a live row.
It also deletes the `reminder_claims` rows (ADR 0026) of days more than `reminderClaimDays` (2) before today in UTC, for every user, so an account that turned reminders off does not keep them; a claim's day is never earlier than the day before today in the account's zone, which is at most one day behind UTC, so no claim still needed is deleted.
It empties `app_settings.reminder_sent_on` and `reminder_sent_time`, which nothing has read since migration `000015`, until a later contract release drops them (ADR 0026).
It then deletes the daily mail counts (`mail_daily_counts`, ADR 0013) of days before yesterday in UTC; they hold no user data, and yesterday stays so a send that straddles midnight still finds its row.
`Service.RunPurge` runs both purges, one after the other, inside its loop on every tick until its context is done; each purge logs its own error and the loop carries on, and `cmd/api` feeds it an hourly ticker.

## Consequences

`unverifiedLifetime` is quoted in user-facing text: `TestStatedLimits` writes it to `apps/api/internal/auth/testdata/stated-limits.json`, and `apps/web/test/help.test.ts` and `apps/web/test/legal.test.ts` check Help and the privacy page against that file (ADR 0066).
Because each purge runs inside the loop rather than in a goroutine of its own, a send on the tick channel returns only once the loop has taken it, and the loop takes the next tick only after the previous purge finished; the tests send twice on an unbuffered channel to know the first purge is done before they check rows or cancel the context.
Starting purges concurrently, or buffering the tick channel, would make `TestPurgeExpiredSessionsAndTokens` and `TestRunPurgeOnePurgePerTick` race.
A new cross-tenant statement belongs on the short list in [API process and jobs](../reference/api-process-and-jobs.md#statements-that-cross-tenants).

## Code

- `apps/api/internal/auth/auth.go`: `unverifiedLifetime`, `reminderClaimDays`, `Service.PurgeUnverified`, `Service.PurgeExpired`, `Service.RunPurge`
- `apps/api/internal/auth/routes.go`: `Service.register`
- `apps/api/cmd/api/main.go`: the hourly `purgeTicker`
- `apps/api/internal/auth/integration_test.go`: `runPurgeTicks`, `TestPurgeUnverified`, `TestPurgeKeepsAccountWithLiveVerifyLink`, `TestPurgeExpiredSessionsAndTokens`, `TestPurgeExpiredDropsOldMailCounts`, `TestPurgeExpiredDropsOldReminderRecords`, `TestRunPurgeOnePurgePerTick`
- `apps/api/internal/auth/passkeys_test.go`: `TestPurgeExpiredDropsPasskeyCeremonies`
