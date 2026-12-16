# 0006. Mail and sign-up budgets are per address and spent only by the requests they guard

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0007](0007-client-address.md), [0005](0005-sign-in-lockout.md), [0066](0066-typed-addresses-leave-memory.md).

## Context

Sign-up, resend-verification, forgot-password and email change each send mail to an address the caller types, so without a per-address budget they turn Nowment into a way to flood a stranger's inbox and to burn the operator's daily sending quota.
A budget is only useful if the requests it guards are the ones that spend it.
When an unrelated failure spends it instead, an attacker can exhaust a victim's budget without sending anything, or a legitimate user is refused because of someone else's traffic.
The `manage:<user id>` limiter on account changes is cleared by every successful change, so on its own it does not bound how much mail a signed-in user can send through email changes.

## Decision

Forgot-password and resend-verification share a per-IP budget, `mail:<ip>` (`mailIPMax`, 20 per `limitWindow`), and each has a per-address budget, `reset:<email>` and `verify:<email>` (`mailEmailMax`, 10).
The bot check runs after the per-IP limiter and before the per-address limiter, so a failed or missing bot check never spends the address's budget; a reached per-IP limit answers the usual silent 202 without calling Cloudflare.
Signing up again for a still-unverified address spends the same `verify:<email>` budget as resend-verification, so re-registration cannot be used to get around the resend limit; the check runs inside the registration transaction, so a 429 also rolls back the replaced name and password.
Email-change mail has its own budgets, `email-change:<user id>` and `email-change-to:<digest of the new email>` (`emailChangeMax`, 5 per `emailChangeWindow`, 24 hours; the digest is `Service.addressDigest`, ADR 0066), counted only after the current password and the email-in-use checks pass and never cleared by a success, so a signed-in user cannot mail strangers without limit and several accounts together cannot flood one address.
Sign-ups refused by the invite allowlist count in their own `signup-closed:<ip>` budget (`signupClosedIPMax`, 30) and never in `register:<ip>`, so strangers probing the allowlist from a shared IP do not spend the register budget of an invited person on that IP; refusals cost no Argon2 or database work, so their cap is higher.

## Consequences

A route that newly sends mail to a typed address needs a per-address budget, and any check that can fail for reasons unrelated to that address must run before the budget is spent.
The email-change keys live in the process-local `attempts` map for up to 24 hours, longer than the 15-minute window the other keys use, so the per-address key holds a keyed digest, never the typed address.
`TestBotCheckSparesVictimBudget`, `TestReRegisterSharesMailBudget` and `TestEmailChangeMailBudget` pin the order and the sharing.

## Code

- `apps/api/internal/auth/auth.go`: `mailIPMax`, `mailEmailMax`, `signupClosedIPMax`, `emailChangeMax`, `emailChangeWindow`, `Service.limitedFor`
- `apps/api/internal/auth/routes.go`: `Service.register`, `Service.resendVerification`, `Service.forgotPassword`
- `apps/api/internal/auth/account.go`: `Service.changeEmail`
- `apps/api/internal/auth/auth.go`: `Service.addressDigest`
- `apps/api/internal/auth/auth_test.go`: `TestBotCheckSparesVictimBudget`, `TestRegisterInviteGate`
- `apps/api/internal/auth/integration_test.go`: `TestReRegisterSharesMailBudget`, `TestEmailChangeMailBudget`
