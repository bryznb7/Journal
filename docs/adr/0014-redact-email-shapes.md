# 0014. Auth error logs redact anything shaped like an email address

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0051](0051-logs-carry-no-personal-data.md), [0017](0017-api-error-logging.md).

## Context

The privacy page promises that server logs are built to keep out the user's email address.
The auth routes log errors whose text they do not control: SMTP servers quote the recipient in a refusal (`550 5.1.1 <user@example.test>: rejected`), and database errors can quote a value.
An address-validating pattern (an ASCII domain with a dot and a top-level domain) misses addresses a server can still echo, such as `user@localhost` or an internationalised domain, and each miss is a promise broken in a log kept for 14 days.
Redacting text that merely looks like an address costs nothing in a log line.

## Decision

`redactEmails` replaces every `local@domain` shape with `<email>`: `emailPattern` matches a run of characters other than whitespace, `<`, `>`, quotes and `@`, an `@`, and another such run, so dotless and non-ASCII domains are redacted too.
The four auth log sites that write error text pass it through `redactEmails` first: the resend-verification and forgot-password send failures, `Service.mailUnavailable` and `Service.internalError`.

## Consequences

Log lines lose any token that contains an `@`, which can hide a detail when debugging; that is accepted.
A new auth log line that writes error text must go through `redactEmails`, or log a fixed message instead.
Narrowing `emailPattern` towards a real address grammar would reopen the leak; `TestRedactEmails` pins the dotless and non-ASCII cases.

## Code

- `apps/api/internal/auth/redact.go`: `emailPattern`, `redactEmails`
- `apps/api/internal/auth/routes.go`: `Service.resendVerification`, `Service.forgotPassword`, `Service.mailUnavailable`, `Service.internalError`
- `apps/api/internal/auth/redact_test.go`: `TestRedactEmails`, `TestInternalErrorRedacts`
