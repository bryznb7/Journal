# 0002. A sign-up link verifies an account only together with the sign-up password

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Sign-up creates an unverified account and mails a verification link to the address.
If the link alone verified the account, anyone could sign up with someone else's address and a password of their own choosing.
When the address's owner then opened the mail and clicked the link, they would verify an account whose password the squatter knows, and the squatter could sign in to it: an account pre-hijacking.
Refusing a second sign-up for a still-unverified address does not help either, because then a squatter holds the address and its owner cannot sign up until the purge.
A password check on verify is not enough on its own: `verify` reads the account, runs Argon2, and only then consumes the token, and a re-registration can replace the pending password in that gap.

## Decision

`POST /api/auth/verify` with the default purpose `verify` needs the password chosen at sign-up as well as the token.
`Service.verify` looks the token up without consuming it, checks the password against the account's current `password_hash`, and answers 401 `wrong_password` on a mismatch, leaving the link usable.
The link alone never activates an account: only the person who chose the pending password can verify it, and a correct verification signs them in through `startSession`.
Signing up again for a still-unverified address (`Service.register`) replaces that account's display name and password hash, resets `created_at`, and deletes every earlier link of the account in the same transaction, so the address's owner can always take it back by signing up, and the squatter's link stops working.
`Service.consumeToken` applies a `verify` only while `users.password_hash` still equals the hash `verify` checked (`UPDATE users ... WHERE id = $1 AND password_hash = $3`).
If a re-registration replaced the password in between, the update matches no row, the transaction rolls back with `errInvalidToken`, and the token row is not used up.
A verified address cannot be registered again (409 `email_in_use`).

## Consequences

The worst a squatter can do is make the address's owner sign up again; they cannot end up with a verified account on an address they do not read.
Email-change links (`purpose=email`) still confirm without a password: they are issued only by `changeEmail`, which needs the current password.
Do not turn `verify` back into a token-only consume, and do not drop the `password_hash` condition from the `verify` branch of `consumeToken`: either one reopens the takeover.
The web `/verify-email` page must ask for the sign-up password and must not post a sign-up link on load.
Re-registration spends the same `verify:<email>` mail budget as resend-verification (see the ADR on mail and sign-up budgets).

## Code

- `apps/api/internal/auth/routes.go`: `Service.verify`, `Service.register`, `Service.consumeToken`
- `apps/api/internal/auth/integration_test.go`: `TestVerificationNeedsSignUpPassword`
- History: `docs/superpowers/plans/2026-11-17-stage-1a-safe-open-signup.md`
