# 0005. Sign-in limits slow guessing without letting strangers lock the owner out

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0007](0007-client-address.md), [0006](0006-mail-and-signup-budgets.md).

## Context

Password guessing has to be slowed per address as well as per client, because an attacker can spread guesses over many IPs.
A per-address limit that simply refuses is a denial-of-service lever, though: anyone can type the owner's address with wrong passwords and keep the owner out.
Counting every key on every attempt makes that worse, because one IP that is already refused would still spend the address's budget with each request.
An owner who has just recovered the account should not stay locked out from their own IP by the failures that sent them to recovery.

## Decision

`Service.signInLimits` counts three keys per `limitWindow` (15 minutes), in this order: `login-ip:<ip>` (`loginIPMax`, 50), `login:<email>|<ip>` (`loginPairMax`, 10), then `login-email:<email>` (`loginEmailMax`, 50).
It short-circuits: when the per-IP or the email|IP key refuses, the per-email key is not counted, so one IP hammering one address spends only its own budgets, never the address's.
Past the per-email cap, `Service.signIn` does not refuse: it answers 429 `bot_check_required`, and an attempt that carries a passing bot check token goes on to the password check, so failures from other people's IPs cannot lock the owner out.
Without a configured bot check, the per-email cap answers 429 `rate_limited`.
A successful sign-in clears only its own `login:<email>|<ip>` key; the per-IP and per-email keys run out with their window.
A password reset (`Service.resetPassword`) and a password change (`Service.changePassword`) clear the `login:<email>|<ip>` key for the account's address and the IP the request comes from, because each proves ownership: the reset link was mailed to the address, and the change needed the current password.

## Consequences

A shared NAT shares the per-IP buckets, and five or more IPs can reach one address's per-email cap; with a bot check configured that costs the owner one bot check, and without one it blocks sign-in for that address for the rest of the window.
Counting the per-email key before the pair key, or dropping the short-circuit, lets one IP lock the owner out; `TestSignInLimitKeys` checks the order.
The counters live in the process-local `attempts` map, so they reset when the api restarts and are not shared between replicas.

## Code

- `apps/api/internal/auth/auth.go`: `Service.signInLimits`, `Service.limited`, `Service.clearLimit`, `loginIPMax`, `loginPairMax`, `loginEmailMax`
- `apps/api/internal/auth/routes.go`: `Service.signIn`, `Service.resetPassword`
- `apps/api/internal/auth/account.go`: `Service.changePassword`
- `apps/api/internal/auth/auth_test.go`: `TestSignInLimitKeys`, `TestSignInPastEmailCapAsksForBotCheck`
- `apps/api/internal/auth/integration_test.go`: `TestSignInPastEmailCapWithBotCheck`, `TestCredentialChangeLiftsSignInLockout`
