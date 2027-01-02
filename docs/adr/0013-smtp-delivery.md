# 0013. The api writes its own mail headers and counts a message as sent once DATA is accepted

Status: Accepted.
Recorded: 2026-12-01, from code comments; amended 2026-12-07 to store the daily count; amended 2027-01-01 to limit how long a send may take.
Related: [0011](0011-purge-unverified-and-expired.md).

## Context

Go's `net/smtp` sends the message text exactly as given and adds no headers.
Mail providers' spam filters penalise messages without `Date`, `Message-ID` and `MIME-Version`, and verification and reset links that land in spam look to the user like mail that never came.
In SMTP the server takes responsibility for a message when it accepts the end of DATA; the `QUIT` that follows only closes the session, and it can still fail (a dropped connection, a server that closes first).
Sign-up and email change answer 503 `mail_unavailable` when sending fails, and a retry issues a new link that replaces the one already delivered.
Go's `net/smtp` sets no time limit of its own, and nothing in front of it does either: the api has no write timeout, and Caddy and the web client wait for the answer to a change as long as the api does (the web client limits only reads).
A mail server that accepts the connection and then goes silent would therefore keep the person who signs up waiting without end, and keep a goroutine and a socket for every background send.
`DailyCount` warns the operator before the provider's daily quota runs out: its two log lines feed `scripts/ops-alert.sh`, and `NearLimit` feeds `mailNearLimit` on `/api/health`, which an uptime monitor watches.
A count kept only in the process starts again at 0 after every restart, so a deploy late in a busy day could let the quota run out without the warning.

## Decision

`message` builds the full RFC 5322 text itself, with CRLF line endings: `From` (with the optional `SMTP_FROM_NAME` as display name), `To`, `Subject`, `Date`, a random `Message-ID` on the `SMTP_FROM` domain, `MIME-Version: 1.0`, and a UTF-8 plain-text `Content-Type` with 8-bit transfer encoding.
The envelope sender stays the bare `SMTP_FROM`.
`SMTP.Send` reports an error for every step up to and including closing the DATA writer, which is where the server accepts or refuses the message.
Once the DATA writer has closed without error, `Send` calls `QUIT`, ignores its result, and reports the mail as sent.
`SMTP.Send` gives the connection 10 seconds to open, then sets one deadline of 30 seconds (`mailConversationLimit`) on it for the whole conversation, which also holds after STARTTLS because the TLS connection runs over the same socket.
30 seconds is far more than the few round trips of a short text mail need, even with a slow greeting, and about as long as a person will watch a form; the minutes that RFC 5321 suggests for each step suit a mail queue, not someone waiting for an answer.
One deadline for the whole conversation, not one for each step, keeps a server that answers every step slowly from adding them up.
A send that runs out of time reports an error like any other failed step, except during `QUIT`, where the mail has already been accepted.
`DailyCount.Send` then counts the message with one upsert into `mail_daily_counts` (one row per UTC day, no addresses), and decides both log lines from the count the upsert returns: the row lock hands each count to exactly one send, so each line is logged once per day across concurrent sends, restarts and several api processes.
`DailyCount.NearLimit` answers from a copy in memory that is read from the table once per UTC day and raised by each send, because `/api/health` is public and must not cost a query per request.
When the upsert fails, the message is counted in memory only and `count sent mail` is logged at Error; the send itself still succeeds, because the mail has left.

## Consequences

A failed `QUIT` after an accepted message is not logged and does not count as a failure, so the user is not told to retry for mail that is on its way, and the delivered link is not replaced.
A server that goes silent costs at most 40 seconds: sign-up and email change then answer 503 `mail_unavailable`, and a background send logs its error and ends.
A timeout after the text was sent, while waiting for the server to accept it, can mean that the mail was delivered all the same.
The person is then told to try again, the mail is not counted, and a retry replaces the link that did arrive; that is still better than waiting for ever, and the new link works.
`DailyCount` counts a message from the moment `Send` returns without error, so its count includes messages whose `QUIT` failed.
Every accepted message costs one small write; the hourly purge deletes the rows of days before yesterday.
With several api processes, each process's `NearLimit` copy can lag the stored count until that process sends or the day changes.
`TestDailyCountSurvivesRestart`, `TestDailyCountConcurrentSends`, `TestDailyCountDayIsUTC` and `TestDailyCountKeepsCountingWhenTheTableFails` pin the restart, the once-only logging, the UTC day and the fallback.
`TestSendGivesUpOnASilentServer` pins the limit for each step that can stall, and that the connection is closed.
A change to the headers must keep CRLF line endings and no bare LF, which `TestMessageHeaders` checks.

## Code

- `apps/api/internal/auth/mail.go`: `message`, `SMTP.Send`, `DailyCount.Send`, `DailyCount.NearLimit`
- `apps/api/db/migrations/000016_create_mail_daily_counts.up.sql`
- `apps/api/internal/auth/mail_test.go`: `TestMessageHeaders`, `TestSendIgnoresQuitFailureAfterDelivery`, `TestSendGivesUpOnASilentServer`, `TestDailyCount`, `TestDailyCountSurvivesRestart`, `TestDailyCountConcurrentSends`, `TestDailyCountDayIsUTC`, `TestDailyCountKeepsCountingWhenTheTableFails`
