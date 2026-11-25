# Two-factor Sign-in Plan

Spec: `docs/superpowers/specs/2026-11-25-two-factor-sign-in-design.md`.

1. **Migration.** `000013_add_two_factor.{up,down}.sql`; regenerate sqlc models.
2. **TOTP.** `apps/api/internal/auth/totp.go`: RFC 6238 code, step window check, base32 key, `otpauth` URI, recovery code generation and normalisation; RFC 6238 test vectors.
3. **Sign-in.** `code` on `POST /api/auth/sign-in`, the `totp:` limiter, replay-safe updates.
4. **Account routes.** `apps/api/internal/auth/twofactor.go`; integration test covering setup, enable, sign-in with code and recovery code, replay, disable and the limit.
5. **Web.** `qrcode-generator` pinned; `lib/two-factor.ts` (QR matrix, code formatting) with tests; sign-in code step; `features/account/two-factor-card.tsx`; Help and privacy text.
6. **Docs.** `docs/codebase/accounts.md`, `api.md`, `web.md`.
7. **Verify.** `npm test`, Go tests, sqlc diff, web build; CI on the pull request.
