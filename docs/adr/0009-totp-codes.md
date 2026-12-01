# 0009. TOTP codes use the authenticator-app defaults, work once, and are limited per account

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Two-factor sign-in has to work with the authenticator apps people already have, and several widely used apps ignore or mishandle non-default `algorithm`, `digits` and `period` values in an `otpauth://` link, so any other parameters risk codes that never match.
A second factor matters most once the password is known, so an attacker who has it will spread code guesses over many IPs, and the sign-in limits keyed on IP and address do not bound that on their own.
A six-digit code is short-lived but not secret from someone watching the screen or the network, so a code that works twice can be replayed within its step, and two requests racing with the same code must not both win.
Comparing codes with an early exit could leak through timing which step of the window matched.

## Decision

TOTP follows RFC 6238 with the authenticator-app defaults: HMAC-SHA1, 6 digits, 30-second steps (`totpPeriod`, `totpDigits`), and a 20-byte random secret (`totpSecretSize`); `totpURI` states the same values in the `otpauth://` link.
`TestTOTPMatchesRFC6238` checks `totpCode` against the SHA-1 rows of RFC 6238 appendix B, truncated to the last 6 digits that the apps show.
`totpMatch` accepts the previous, current and next step (`totpSkew` 1), so a phone clock up to 30 seconds off always works.
`totpMatch` compares the code with every step of the window using `hmac.Equal`, and picks the match after the loop, so the time taken does not depend on which step matched.
A code works once: it must match a step later than the account's `totp_last_step`, and `Service.spendSecondFactor` moves `totp_last_step` with one conditional update (`WHERE id = $1 AND totp_secret = $3 AND (totp_last_step IS NULL OR totp_last_step < $2)`), so of two requests racing with the same code only one updates the row.
Turning it on stores the step of the confirming code as `totp_last_step`, so the setup code cannot also sign in.
Code checks have their own per-account budget, `totp:<user id>` (`totpAttemptsMax`, 10 per `limitWindow`), on top of the sign-in limits; it is counted at sign-in and when turning the feature off, and only a good code clears it.
A wrong code answers 401 `invalid_code` at sign-in but 400 `invalid_code` on the account routes (`Service.secondFactorPassed` takes the status), because the web app treats a 401 from an account route as a lost session and would sign the user out.

## Consequences

Someone who knows the password gets at most 960 code guesses a day per account, each matching at most 3 of the 1,000,000 codes.
Past the per-account budget even the right code is refused until the window ends, so an attacker who has the password and keeps guessing also keeps the owner from signing in; recovery codes share the same budget.
Changing the digest, digit count or period breaks every enrolled authenticator.
The secret is stored as it is in `users.totp_secret`, like journal text, because an application key would sit on the same server.

## Code

- `apps/api/internal/auth/totp.go`: `totpCode`, `totpMatch`, `totpURI`, `totpPeriod`, `totpDigits`, `totpSkew`, `totpAttemptsMax`
- `apps/api/internal/auth/twofactor.go`: `Service.spendSecondFactor`, `Service.secondFactorPassed`, `Service.twoFactorEnable`
- `apps/api/internal/auth/totp_test.go`: `TestTOTPMatchesRFC6238`, `TestTOTPMatchWindowAndReplay`
- `apps/api/internal/auth/twofactor_test.go`: `TestTwoFactorSignIn`, `TestTwoFactorCodeGuessesAreLimited`
