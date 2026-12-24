# 0026. Reminders are claimed once per local reminder day before sending, and released only for a retry

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2026-12-07, claim leases, every claimed time kept per day, and a bounded send pool (issues #64, #65 and #63).
Amended: 2026-12-24, the hourly purge deletes old claims too (issue #136).
Related: [0015](0015-tenant-isolation.md), [0011](0011-purge-unverified-and-expired.md), [0027](0027-web-push-vapid.md).

## Context

The reminder scheduler ticks every minute and sends a push within an hour of the time a user set, at most once a day for that time, and not when that day is already written.
Two ticks, or two API processes, must not both send to one account.
Push services fail transiently or hang until the ten-second client timeout, and the process can be stopped (a deploy, a crash, OOM) in the middle of a tick.
Until the amendment a claim was a pair of `app_settings` columns (`reminder_sent_on`, `reminder_sent_time`) written before sending.
A crash between claim and send lost that day's reminder, only the last claimed time was kept (so moving back to an earlier time still inside its window resent it), and sends ran one after another (so a few slow push services could make a tick outlast its minute).

## Decision

A claim is a `reminder_claims` row keyed by user, reminder day and reminder time, with `claimed_at` and `done`.
`ClaimDueReminders` claims every due account in one statement: an `INSERT ... ON CONFLICT DO UPDATE` that takes a due day and time with no row, or retakes a row that is not done and whose `claimed_at` is at least the lease (`claimLease`, 5 minutes) old, and returns the user IDs.
The statement locks each due account's `users` row `FOR KEY SHARE ... SKIP LOCKED` before inserting its claim: the claim's foreign key would otherwise wait for any due account's capped write, restore or deletion, hold the rows of the accounts already passed so their own saves hit the 3 s lock timeout, and fail the whole tick when an account was deleted under it (`reminder_claim_locks_test.go`).
The conflict takes the row's lock and rechecks the lease on the newest row, so concurrent claimers on several instances get each claim once.
The reminder's day is `(local time - reminder_time)::date` in the account's zone, so a window that crosses local midnight (23:30 to 00:30) stays on the day it started: it is claimed once for that day, checks that day's entry, and leaves the next day's reminder due.
The window is the hour after the set time, and a lease is retaken only inside it.
Every time claimed for a day keeps its row, so a time is reminded at most once per local day: changing to a new time re-arms today, while moving back to a time already claimed that day, saving the same time again, turning reminders off and on, or saving the same time from a device in another zone does not.
Claiming a user deletes that user's rows from before the previous reminder day, which bounds the table at a few rows per user and still covers a window that crosses midnight.
An account that claims nothing more, such as one that turned reminders off, keeps its last claims until the hourly purge deletes them, within 4 days (ADR 0011).
`ClearReminder` leaves them on purpose: deleting them at once would send a second reminder to someone who turns reminders off and on inside the window.
`Scheduler.RunOnce` hands the claimed users to `poolSize` (8) workers, and each worker sends to one user's devices one at a time in list order.
A 404 or 410 deletes that subscription; a network error, a timeout, 429 or 5xx is retryable; any other 4xx is permanent, because retrying it within the window would not help.
The first accepted send marks the claim done (`CompleteReminderClaim`), and so does finishing with nothing left to retry; a user is never released after any device accepted.
`Scheduler.remind` releases the claim (`ReleaseReminderClaim` deletes a row that is not done) when listing the devices failed, or when no device accepted and at least one failed for a retryable reason, so the next tick retries without waiting for the lease.
Completion and release are fenced by the user and the `claimed_at` that tick wrote, so a claimer whose lease ran out cannot undo a newer claim.
A tick stops starting sends `sendBudget` (3 minutes) after it began and cancels sends still in flight; with the ten-second `sendTimeout` that ends before the lease, so a retaken claim is not also sent by its first claimer (`TestSendBudgetEndsBeforeTheClaimLease` checks the arithmetic).
Users not reached in time, or when shutdown cancelled the tick, are released.
Completion and release run on a context detached from the tick (`context.WithoutCancel`, 5 s), and `main` waits for the scheduler within the shutdown timeout, so they still run when shutdown cancelled the tick mid-send.
A tick that takes longer than `TickInterval` logs a warning with counts only.
`SaveReminder` and `ClearReminder` take the user's row lock (`LockBackupUser`) first, so a `ClearReminder` waits behind a `SaveReminder` in flight and its `DELETE` sees the new endpoint.

## Consequences

A crash after a device accepted and before the completion was stored sends that reminder again once the lease has passed; that window is one `UPDATE` long, where the loss it replaced spanned the whole send.
A claim lost to a crash in the last five minutes of its window is not retaken, because the window closes first.
Instances whose clocks differ by more than the lease minus the send budget (2 minutes) could both send for one claim.
An API from before migration `000015` running against the new schema (the seconds of an additive deploy, or an additive rollback) reads only `reminder_sent_on` and `reminder_sent_time`, which the API no longer fills and the hourly purge empties, so a user inside their window then can get a second reminder; a later contract release drops the two columns.
`ClaimDueReminders` computes the day once (`since`) for the window, the entry check and the row key, and it changes together with `CompleteReminderClaim`, `ReleaseReminderClaim` and the scheduler's lease and budget.

## Code

- `apps/api/db/migrations/000015_create_reminder_claims.up.sql`: `reminder_claims`
- `apps/api/db/queries/reminders.sql`: `ClaimDueReminders`, `CompleteReminderClaim`, `ReleaseReminderClaim`
- `apps/api/internal/postgres/reminders.go`: `Store.SaveReminder`, `Store.ClearReminder`, `Store.ClaimDueReminders`, `Store.CompleteReminderClaim`, `Store.ReleaseReminderClaim`
- `apps/api/internal/push/scheduler.go`: `Scheduler.RunOnce`, `Scheduler.remind`, `claimLease`, `sendBudget`, `poolSize`
- `apps/api/cmd/api/main.go`: `main`
- `apps/api/internal/postgres/reminders_test.go`: `TestClaimDueRemindersCrossesMidnight`, `TestReminderRearmAfterChange`, `TestReminderClaimLeaseRetakesAbandonedClaim`, `TestReminderTimeIsRemindedOncePerDay`, `TestConcurrentClaimsRetakeAnAbandonedClaimOnce`
- `apps/api/internal/postgres/reminder_scheduler_test.go`: `TestSchedulerRetakesAClaimLostToACrash`, `TestSchedulerNeverResendsAfterADeviceAccepted`
- `apps/api/internal/push/scheduler_test.go`: `TestRunOnceSendsThroughABoundedPool`, `TestRunOnceStopsSendingWhenTheBudgetRunsOut`, `TestSendBudgetEndsBeforeTheClaimLease`
