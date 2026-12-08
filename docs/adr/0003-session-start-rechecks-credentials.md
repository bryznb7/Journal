# 0003. A new session is stored only while the credentials it checked are still current

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Sign-in and sign-up verification check a password with Argon2 and only afterwards store a session.
A password reset, a password change or a confirmed email change can commit in that gap: each one updates the `users` row and deletes all of the user's sessions in one transaction.
Turning on two-factor sign-in can also commit in that gap, and a sign-in whose check saw no secret would then store a session that skipped the second factor.
A session inserted after that delete, on the strength of a check against the old hash or the old address, survives the change for its full 30 days, so the person the change was meant to lock out keeps a session.
Under PostgreSQL's default READ COMMITTED isolation, a plain `INSERT ... SELECT ... WHERE password_hash = <checked hash>` does not wait for an uncommitted change: it reads the old row, inserts, and the change's earlier `DELETE FROM sessions` has already run and misses the new row.

## Decision

`Service.startSession` takes the hash, the email and the two-factor secret its caller checked and stores the session with one statement, `INSERT INTO sessions ... SELECT ... FROM users WHERE id = $2 AND password_hash = $4 AND lower(email) = lower($5) AND totp_secret IS NOT DISTINCT FROM $8 FOR SHARE`.
Verification never asks for a second factor, so `verify` passes a nil secret and signs in only while the account has none.
`FOR SHARE` makes the insert wait for any uncommitted change to that user row and then re-evaluate the condition against the committed row.
When the row no longer matches, nothing is inserted, and the caller gets 401 `invalid_credentials` and no cookie.
`startSession` and passkey sign-in share `Service.openSession` (token, device label, cookie, account JSON), and each passes the statement that stores its session; passkey sign-in's needs a verified email `FOR SHARE` in the same transaction as its conditional counter update (ADR 0071).

## Consequences

Every caller of `startSession` (`signIn`, `verify`) passes the exact hash, email and secret it checked, never a fresh read.
A sign-in that races a credential change fails, and the person signs in again with the new credentials.
Removing `FOR SHARE`, or moving the check into a separate SELECT before the insert, brings the bug back.
`TestSessionWaitsForUncommittedPasswordChange` holds a reset open, waits until the session insert is blocked on the row lock (it watches `pg_stat_activity`), then commits; it fails without `FOR SHARE`.
A new credential change must update the `users` row in the same transaction that deletes the sessions, so that this lock covers it.

## Code

- `apps/api/internal/auth/routes.go`: `Service.openSession`, `Service.startSession`, `Service.signIn`, `Service.verify`
- `apps/api/internal/auth/passkeys.go`: `Service.passkeySignInFinish`
- `apps/api/internal/auth/integration_test.go`: `TestSessionNotStoredAfterConcurrentPasswordChange`, `TestSessionWaitsForUncommittedPasswordChange`, `TestSessionNotStoredAfterConcurrentTwoFactorEnable`
