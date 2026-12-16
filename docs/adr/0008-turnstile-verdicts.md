# 0008. The Turnstile check blames the visitor only for visitor error codes and fails closed otherwise

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0042](0042-turnstile-widget.md), [0048](0048-e2e-turnstile-test-key.md).

## Context

The bot check guards the routes that send mail and sign-in past its per-email cap, so a check that passes when it cannot run reopens exactly the abuse it is there to stop.
Cloudflare's siteverify answer mixes two kinds of failure: the visitor's token is missing, malformed, expired or reused, or the check itself is broken (a wrong secret, a Cloudflare error, an outage, a timeout).
Telling a visitor "the bot check didn't pass" for the second kind sends them round in circles and hides an operator problem that only the logs can show.
Siteverify also takes an optional `remoteip` and returns the `hostname` and `action` the token was issued for, which a server may check.

## Decision

`Turnstile.Verify` returns `errBotCheckFailed`, which `Service.botCheckPassed` answers with 400 `bot_check_failed`, only when the token is empty or longer than 2048 characters (no request is made), or when siteverify answers `success: false` with error codes that are all among `missing-input-response`, `invalid-input-response` and `timeout-or-duplicate`.
Every other outcome is an error that means the check could not run: a transport error or timeout (5 seconds by default), a non-200 status, a body that does not decode, `success: false` with no codes, or any other code, even mixed with a visitor code.
`botCheckPassed` answers those with 503 `bot_check_unavailable` and logs `bot check` at Error level, so the routes fail closed and the operator's alert fires.
The request sends only `secret` and `response`: `remoteip` is optional, and `Service.clientIP` masks IPv6 to its /64, so the value would not be the visitor's address anyway.
The answer's `hostname` and `action` are not checked; the hostname list of the widget in the Cloudflare dashboard binds the site key to Nowment's domain.

## Consequences

During a Cloudflare outage sign-up, resend-verification, forgot-password and over-cap sign-in stop working, by design.
The widget's hostname list in the Cloudflare dashboard must name only the production hostname; a staging or local site needs its own widget and keys, or its tokens would pass in production.
If one widget is ever shared by several hostnames, `Verify` must start checking `hostname`.

## Code

- `apps/api/internal/auth/turnstile.go`: `Turnstile.Verify`, `errBotCheckFailed`
- `apps/api/internal/auth/routes.go`: `Service.botCheckPassed`
- `apps/api/internal/auth/turnstile_test.go`: `TestTurnstileVerify`
