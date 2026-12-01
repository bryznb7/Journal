# 0026. Reminders are claimed once per local reminder day before sending, and released only for a retry

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0015](0015-tenant-isolation.md), [0011](0011-purge-unverified-and-expired.md).

## Context

The reminder scheduler ticks every minute and sends a push within an hour of the time a user set, at most once a day, and not when that day is already written.
Two ticks, or two API processes, must not both send to one account.
Push services fail transiently, and the process can be stopped in the middle of a tick.

## Decision

`ClaimDueReminders` marks each due account in one `UPDATE` before anything is sent: it sets `reminder_sent_on` to the reminder's day and `reminder_sent_time` to the claimed time and returns the user IDs, so concurrent claimers get each account once.
The reminder's day is `(local time - reminder_time)::date` in the account's zone, so a window that crosses local midnight (23:30 to 00:30) stays on the day it started: it is claimed once for that day, checks that day's entry, and leaves the next day's reminder due.
The window is the hour after the set time.
A claim is deduplicated against the day and the time: changing the time re-arms today, while saving the same time again, turning reminders off and on at the same time, or saving the same time from a device in another zone does not.
`Scheduler.RunOnce` sends to every device of each claimed user.
A 404 or 410 deletes that subscription; a network error, a timeout, 429 or 5xx is retryable; any other 4xx is permanent, because retrying it within the window would not help.
`sendTo` asks for a retry when listing the devices failed, or when no device accepted and at least one failed for a retryable reason; a user is never released after any device accepted.
`ReleaseReminderClaim` then clears `reminder_sent_on` only while it still holds the reminder day computed from that tick's `now`, so a late release never undoes a newer day's claim.
The release runs on a context detached from the tick (`context.WithoutCancel`, 5 s), so it still runs when shutdown cancelled the tick mid-send.
`SaveReminder` and `ClearReminder` take the user's row lock (`LockBackupUser`) first, so a `ClearReminder` waits behind a `SaveReminder` in flight and its `DELETE` sees the new endpoint.

## Consequences

A crash between claim and send loses that day's reminder, and moving back to an earlier time still inside its window resends, because only the last claimed time is kept; both are tracked as issues.
`ClaimDueReminders` and `ReleaseReminderClaim` compute the day with the same expression and change together.

## Code

- `apps/api/db/queries/reminders.sql`: `ClaimDueReminders`, `ReleaseReminderClaim`
- `apps/api/internal/postgres/reminders.go`: `Store.SaveReminder`, `Store.ClearReminder`, `Store.ReleaseReminderClaim`
- `apps/api/internal/push/scheduler.go`: `Scheduler.RunOnce`, `Scheduler.sendTo`
- `apps/api/internal/postgres/reminders_test.go`: `TestClaimDueRemindersCrossesMidnight`, `TestReminderRearmAfterChange`
