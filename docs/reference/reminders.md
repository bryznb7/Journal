# Reminders

Use this page to look up when a reminder is sent, and how the scheduler claims, sends, retries and completes it.
The decision behind the claims is [ADR 0026](../adr/0026-reminder-claims.md).

## Routes and timing

- `GET`, `PUT` and `DELETE /api/reminder` and `POST` and `DELETE /api/reminder/device` manage the reminder; `GET` returns `{time,timeZone,devices,thisDevice,publicKey}`.
- A reminder is sent within a 60-minute window after the set time, at most once per local day for a given time (moving to a new time re-arms today; moving back to a time already reminded that day, turning reminders off and on, or saving the same time from a device in another zone does not), and not when that day's entry has words (`words > 0`).
- The reminder's day is the local date at the set time, so a window that crosses local midnight (for example 23:30 to 00:30) still claims, and checks the entry of, the day it started.

## Claims

- The scheduler claims a user before sending; each claim is a `reminder_claims` row keyed by user, reminder day and reminder time, holding when it was taken (`claimed_at`) and whether it is `done`.
- `ClaimDueReminders` (an `INSERT ... ON CONFLICT DO UPDATE`) takes a due time that has no row, or retakes one that is not done and was claimed at least the 5-minute lease ago (`claimLease` in `internal/push/scheduler.go`), so a crash or deploy between claim and send is retried by a later tick inside the window, and concurrent claimers on several API instances get each claim once.
  It takes a key-share lock on each due account's `users` row with `SKIP LOCKED`, so an account whose row a write, a restore or a deletion holds at that moment is skipped and claimed on a later tick inside the window, and the tick never waits for it or fails on it.
- Claiming a user also deletes that user's rows from before the previous reminder day, which keeps a window that crosses midnight covered; the hourly purge does the same for accounts that claim nothing more, such as those that turned reminders off.
- The scheduler marks the claim done (`CompleteReminderClaim`) as soon as one device accepts, or when nothing is left to retry (no devices, every device gone, or only permanent refusals).
- When listing devices fails, or no device accepts and at least one send failed with a network error, timeout, 429 or 5xx, it releases the claim (`ReleaseReminderClaim` deletes a row that is not done) so the next tick retries; a done claim is never released or retaken.
- Completion and release act only on the claim that tick took (the user and its `claimed_at`), so a late release cannot undo a newer claim.

## Sending

- Eight workers (`poolSize`) share a tick's claimed users, and each sends to one user's devices one at a time in list order.
- A tick stops starting sends 3 minutes after it began (`sendBudget`, which with the 10-second `sendTimeout` ends inside the lease), cancels sends still in flight, releases the users it did not reach, and logs a `reminder tick overran` warning with counts only when it took longer than a minute.
- A shutdown cancels the tick the same way, and releases and completions run on a context detached from it (5 s each).
- A claim lost to a crash in the last five minutes of its window is not retaken, because the window closes first, and a crash between a device accepting and the completion being stored sends that reminder again after the lease.
