# Accounts and security

This index names the code of the accounts area and the pages that hold its facts.

## Code

- `apps/api/internal/auth/`: accounts, sessions, signed-in devices, two-factor sign-in, passkeys, journal keys and resets, rate limits, the bot check and mail.
- `apps/api/internal/config/`: the sign-up list, the Turnstile keys, the mail settings and the legal values the api checks at start.
- `apps/web/lib/crypto.ts` and `apps/web/lib/journal-keys.ts`: the auth secret and the wrapped keys the browser sends.
- `apps/web/lib/passkeys.ts`, `apps/web/lib/two-factor.ts` and `apps/web/lib/sessions.ts`: the browser's helpers for the account routes.

## Pages

- [Account data and routes](../reference/account-data-and-routes.md)
- [Sign-in and sessions](../reference/sign-in-and-sessions.md)
- [Rate limits](../reference/rate-limits.md)
- [Journal keys and password resets](../reference/journal-keys-and-password-resets.md)
- [Two-factor sign-in](../reference/two-factor-sign-in.md)
- [Passkeys](../reference/passkeys.md)
- [Sign-up and the bot check](../reference/sign-up-and-bot-check.md)
- [Account email](../reference/account-email.md)
- [Why sign-in works this way](../explanation/sign-in-and-journal-keys.md)
- [Send real email from a local stack](../how-to/send-real-email-from-a-local-stack.md)
