# 0013. The api writes its own mail headers and counts a message as sent once DATA is accepted

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Go's `net/smtp` sends the message text exactly as given and adds no headers.
Mail providers' spam filters penalise messages without `Date`, `Message-ID` and `MIME-Version`, and verification and reset links that land in spam look to the user like mail that never came.
In SMTP the server takes responsibility for a message when it accepts the end of DATA; the `QUIT` that follows only closes the session, and it can still fail (a dropped connection, a server that closes first).
Sign-up and email change answer 503 `mail_unavailable` when sending fails, and a retry issues a new link that replaces the one already delivered.

## Decision

`message` builds the full RFC 5322 text itself, with CRLF line endings: `From` (with the optional `SMTP_FROM_NAME` as display name), `To`, `Subject`, `Date`, a random `Message-ID` on the `SMTP_FROM` domain, `MIME-Version: 1.0`, and a UTF-8 plain-text `Content-Type` with 8-bit transfer encoding.
The envelope sender stays the bare `SMTP_FROM`.
`SMTP.Send` reports an error for every step up to and including closing the DATA writer, which is where the server accepts or refuses the message.
Once the DATA writer has closed without error, `Send` calls `QUIT`, ignores its result, and reports the mail as sent.

## Consequences

A failed `QUIT` after an accepted message is not logged and does not count as a failure, so the user is not told to retry for mail that is on its way, and the delivered link is not replaced.
`DailyCount` counts a message from the moment `Send` returns without error, so its count includes messages whose `QUIT` failed.
A change to the headers must keep CRLF line endings and no bare LF, which `TestMessageHeaders` checks.

## Code

- `apps/api/internal/auth/mail.go`: `message`, `SMTP.Send`
- `apps/api/internal/auth/mail_test.go`: `TestMessageHeaders`, `TestSendIgnoresQuitFailureAfterDelivery`
