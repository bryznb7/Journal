# 0004. A credential change ends every session and pending link issued before it

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Someone who briefly held another person's session or inbox can turn it into lasting access: keep the session, keep a push subscription, request a password reset, or request an email change to an address they control and confirm it later.
The owner's remedy is to change or reset the password, so that remedy has to cut every one of those footholds, including links that were requested before it and have not been used yet.
Turning on two-factor sign-in raises the bar for signing in, but every session that already exists got in without a second factor.

## Decision

A password change (`Service.changePassword`), a password reset and a confirmed email change (both in `Service.consumeToken`) delete, in the same transaction as the credential update, all of the user's sessions, all of their push subscriptions, and their pending `reset` and `email` tokens (`revokeAccountTokens`).
So a reset link mailed to the old address stops working once an email change is confirmed, and an email-change link requested by an intruder stops working once the owner changes or resets the password.
`revokeAccountTokens` leaves `verify` tokens alone: only unverified accounts hold one, and these routes need a verified account.
Turning on two-factor sign-in (`Service.twoFactorEnable`) deletes every other session of the user in the same transaction that stores the secret; the device that turned it on keeps its session.
A password reset leaves two-factor sign-in on, so an inbox alone does not get past it.
A password change and a reset also remove every passkey and pending passkey ceremony (`removePasskeys`), after the user row update, because a passkey sign-in skips the two-factor code and a passkey someone else added must not outlive the owner's recovery (ADR 0071).
An email change keeps passkeys, and adding or removing a passkey ends no session.

## Consequences

A password change also signs out the device that made it (its cookie is cleared), and every device stops getting reminders until reminders are turned on again.
A new route that changes a password, an email address or a second factor must do the same deletes in the same transaction (a password route also `removePasskeys`, after locking the user row), and must also keep `startSession`'s row lock effective (see the ADR on session start).
`TestCredentialChangeRevokesTokens` covers the three token cases: a password change kills a pending email-change link, a confirmed email change kills a reset link, and a reset kills a pending email-change link.

## Code

- `apps/api/internal/auth/account.go`: `Service.changePassword`
- `apps/api/internal/auth/routes.go`: `revokeAccountTokens`, `Service.consumeToken`
- `apps/api/internal/auth/twofactor.go`: `Service.twoFactorEnable`
- `apps/api/internal/auth/integration_test.go`: `TestCredentialChangeRevokesTokens`
- `apps/api/internal/auth/twofactor_test.go`: `TestTwoFactorSignIn`, `TestPasswordResetKeepsTwoFactor`
