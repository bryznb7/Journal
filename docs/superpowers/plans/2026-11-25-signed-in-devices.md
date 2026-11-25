# Signed-in Devices Plan

Spec: `docs/superpowers/specs/2026-11-25-signed-in-devices-design.md`.

1. **Migration.** `apps/api/db/migrations/000012_add_session_details.{up,down}.sql`; regenerate sqlc models.
2. **Device label.** `deviceLabel(userAgent)` in `apps/api/internal/auth/device.go` with a table test.
3. **Session writes.** `startSession` stores `created_at`, `last_seen_at` and `device_label`; `session()` returns the row id and moves `last_seen_at` forward when it is over an hour old.
4. **Routes.** `GET /api/account/sessions`, `DELETE /api/account/sessions/{id}`, `POST /api/account/sessions/revoke-others` in `apps/api/internal/auth/sessions.go`; integration test for listing, tenant isolation, single revoke, revoke-others and the hourly touch.
5. **Web.** `lib/sessions.ts` (types, ordering-independent summary text) with unit tests; `features/account/sessions-card.tsx` on the Account page; styles in `globals.css`.
6. **Docs.** Privacy text, `docs/codebase/accounts.md`, `docs/codebase/api.md` (migration list), `docs/codebase/web.md` (Account page).
7. **Verify.** `npm test`, Go tests against a migrated database, sqlc diff, web build; CI on the pull request.
