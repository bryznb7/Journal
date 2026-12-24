# 0015. Every product query is scoped to one user, and cross-tenant statements are named exceptions

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0011](0011-purge-unverified-and-expired.md), [0026](0026-reminder-claims.md), [0071](0071-passkeys.md).

## Context

Nowment keeps every account's journal in the same PostgreSQL tables, told apart by `user_id`.
`auth.Service.Middleware` attaches the session's internal numeric user ID, and a query that forgets it would read or change another person's journal.
A few jobs have to look across accounts: the reminder scheduler finds who is due, and a push endpoint can move between accounts on one browser.

## Decision

Every statement in `apps/api/db/queries/` that reads or writes user content filters by `user_id`, and joins match `user_id` on both sides (as the `thought_types` joins do).
Store methods take the user ID from the session, never from the request body.
The cross-tenant statements are a short, named list:

- `ClaimDueReminders` is the scheduler's one cross-tenant call: it claims every due account in one statement (rows in `reminder_claims`, ADR 0026) and returns user IDs only, never content or endpoints; the scheduler then works per user through the scoped queries.
- `UpsertPushSubscription` moves an existing endpoint row to the signed-in account (`ON CONFLICT (endpoint) DO UPDATE SET user_id`): an endpoint belongs to one browser, so when another account signs in on that browser and turns reminders on, the endpoint follows the browser instead of failing or keeping the previous account's reminder on that device.
- The account purges in `apps/api/internal/auth` (`PurgeUnverified`, and in `PurgeExpired` the three expired-row deletes, sessions, account tokens and passkey ceremonies, the delete of old `reminder_claims` rows and the update that empties the two unused reminder columns of `app_settings`) are the other cross-tenant statements.

## Consequences

A new cross-tenant statement needs a reason, an entry in this list and the list in [API process and jobs](../reference/api-process-and-jobs.md#statements-that-cross-tenants).
After an endpoint moves, the previous account no longer has that device, and its `thisDevice` reads false there.
Reviews check `user_id` on every new or changed query.

## Code

- `apps/api/db/queries/reminders.sql`: `ClaimDueReminders`, `UpsertPushSubscription`
- `apps/api/internal/postgres/reminders.go`: `Store.ClaimDueReminders`, `Store.SaveReminder`
- `apps/api/internal/push/scheduler.go`: `Scheduler.RunOnce`
