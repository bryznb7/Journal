# 0010. Recovery codes are hand-copyable, hashed, single-use and replaced as a set

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Recovery codes are the way back in when the authenticator is lost, so people write them on paper and type them back months later.
Characters that look alike in handwriting or in some fonts turn a correct code into a failed attempt that also spends the per-account code budget.
Like TOTP codes, a recovery code must not work twice, even for two requests sent at the same moment.
A request for a new set can race with turning two-factor sign-in off.

## Decision

A set holds ten codes (`recoveryCodeCount`) of ten characters (`recoveryCodeLength`), shown as `xxxxx-xxxxx`.
The characters come from `recoveryAlphabet`, which leaves out 0, 1, i, l and o because they are easy to misread when copied by hand; 31 characters over ten positions give each code about 49.5 bits.
`recoveryCharacter` draws each character by rejection sampling: it reads one random byte at a time, skips bytes of `recoveryByteLimit` (248, the largest multiple of 31 up to 256) or more, and maps the rest with `% 31`, so every character is equally likely; taking every byte `% 31` would make the first eight characters likelier (9/256 against 8/256) and cost about a bit per code.
`newRecoveryCodes` reads from `crypto/rand`, and `recoveryCodesFrom` takes the source as an argument so tests can feed it chosen bytes.
Only the SHA-256 of a code's normalised form is stored (`recovery_codes.code_hash`); `normalizeCode` drops spaces, tabs and hyphens and lower-cases, so a code typed in any case, with or without the hyphen, matches.
`Service.spendSecondFactor` marks a code used with one conditional update (`... AND used_at IS NULL`), so of two requests racing with the same code only one succeeds.
`Service.twoFactorRecoveryCodes` replaces the whole set inside one transaction that first locks the user row with `SELECT totp_secret IS NOT NULL ... FOR UPDATE`, so a concurrent turn-off either commits first, and the request then answers 409 `two_factor_off`, or waits for the new set and then deletes it; it cannot leave codes behind for an account without the feature.

## Consequences

Adding a character to the alphabet, or changing the code length, must keep `normalizeCode`, `recoveryHash` and the help text that names the count in step.
Generating a new set needs the current password, and old codes stop working at once.
`TestStatedLimits` writes `recoveryCodeCount` and `totpAttemptsMax` to `apps/api/internal/auth/testdata/stated-limits.json`, and `apps/web/test/help.test.ts` checks the Help page against that file (ADR 0066).
`TestRecoveryCharacterIsUniform` feeds every byte value once and expects each character eight times and the eight high bytes skipped; `TestRecoveryCodesSkipBiasedBytes` checks that codes skip those bytes.

## Code

- `apps/api/internal/auth/totp.go`: `recoveryAlphabet`, `recoveryCodeCount`, `recoveryCodeLength`, `newRecoveryCodes`, `recoveryCodesFrom`, `recoveryCharacter`, `recoveryByteLimit`, `normalizeCode`, `recoveryHash`
- `apps/api/internal/auth/twofactor.go`: `Service.spendSecondFactor`, `storeRecoveryCodes`, `Service.twoFactorRecoveryCodes`
- `apps/api/internal/auth/totp_test.go`: `TestRecoveryCodes`, `TestRecoveryCharacterIsUniform`, `TestRecoveryCodesSkipBiasedBytes`
- `apps/api/internal/auth/twofactor_test.go`: `TestTwoFactorSignIn`
