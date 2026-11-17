# Stage 1a: Safe Open Sign-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make it safe to open sign-up to strangers: no account takeover through an unverified address, a 13+ age confirmation, removal of accounts that never verify, and a production switch that opens sign-up on purpose.

**Architecture:** The squatter fix binds email verification to the account's password. The verify link alone no longer activates an account; the person who clicks it must also type the password chosen at sign-up, and is then signed in. A second sign-up for a still-unverified address replaces the pending password and invalidates older links in the same transaction. Takeover becomes impossible; the worst an attacker can do is make a victim sign up again. Cleanup is an hourly loop in `cmd/api`, like the reminder scheduler.

**Tech Stack:** Go 1.27 API (`net/http`, pgx v5, PostgreSQL 18), Next.js 16 web app (React, `node:test` unit tests, Playwright e2e).

**Spec:** `docs/superpowers/specs/2026-11-17-public-launch-roadmap-design.md` (stage 1 items 1, 2, 3 (cleanup part only) and 8; Minimum age section; "Calls made by Claude").

## Where this plan sits

- **Stage 0** is owner work only (VPS, domain, SMTP, restic, drills: O1-O7 in the README "Production server" runbook). Its code is already built. Nothing to plan.
- **Stage 1** has 19 items across independent subsystems, so it is split into plans that each ship on their own. This plan (1a) is the launch blocker. The others are written when 1a is merged, in this order:
  - **1b Bot check and email:** Turnstile on sign-up and reset, transactional email provider, daily-send alert.
  - **1c Dearo and words:** rename to Dearo, legal text for the lawyer, help page, first-run experience, inactive-account wording.
  - **1d Operations:** monitoring, CSP header, logs without private data, release runbook with patching routine, private usage numbers, load test.
  - **1e Hardening:** per-user storage limits, open review findings, pre-launch security sweep and bug hunt.

## Global Constraints

- Minimum age 13. Checkbox text, verbatim: "I'm 13 or older, and if I'm under the age of digital consent in my country, my parent or guardian agrees." The API rejects sign-up without it; existing accounts are not asked.
- The squatter fix is non-disruptive: verified accounts are untouched; existing unverified ones verify with the password they chose.
- Keep the allowlist path working for stage 0.
- Agents never push, deploy or touch production.
- Every task updates `docs/CODEBASE.md` where it changes a documented fact (`AGENTS.md`), and `npm test` plus `bash scripts/test-api.sh` pass.
- Go checks run only through `bash scripts/test-api.sh` (Docker; no host Go). Use `PKG=./internal/auth` to narrow it.

## Review Focus

1. **A victim clicks a verification mail they did not trigger.** Expected: without the attacker's password the link does nothing; the victim is never signed in to the attacker's account. Test in Task 1.
2. **The attacker re-registers after the victim.** Expected: the victim's older link stops working and the account still needs the latest registrant's password, so no one gets in without it. Test in Task 1.
3. **Someone signs up again with an already verified address.** Expected: 409 `email_in_use`, and the existing password and name are unchanged. Test in Task 1.
4. **A wrong password on the verify page.** Expected: a clear error and the same link still works with the right password. Test in Task 1.
5. **The cleanup job meets old rows it must not delete:** verified accounts, and legacy rows with no password hash. Expected: only never-verified local accounts older than 7 days go. Test in Task 4.

---

### Task 1: Verification needs the sign-up password (API)

**Files:**
- Modify: `apps/api/internal/auth/routes.go` (`register` lines 160-223, `verify` 225-246, `signIn` 307-319, `consumeToken` 393-438)
- Test: `apps/api/internal/auth/integration_test.go`, `apps/api/internal/auth/auth_test.go`
- Docs: `docs/CODEBASE.md` (account paragraphs at lines 23-27)

**Interfaces:**
- Produces: `POST /api/auth/verify` with `{"token","password"}` for purpose `verify` returns **200** with the account JSON (same shape as sign-in) and sets the `daybook_session` cookie. Wrong password: **401** `wrong_password`, message "That password doesn't match the one chosen at sign-up." Purpose `email` is unchanged (no password, 204).
- Produces: `POST /api/auth/register` for an address whose account exists but is unverified returns 202 like a new sign-up.
- Produces: `func (s *Service) startSession(w http.ResponseWriter, r *http.Request, id int64, email, name string)`, which writes the session row, cookie and 200 account body (moved out of `signIn`).

- [x] **Step 1: Write the failing integration test `TestVerificationNeedsSignUpPassword`**

New test in `integration_test.go`, same setup as `TestLocalAccountFlow` (skip without `DAYBOOK_TEST_DATABASE_URL`, `captureMail`, unique `@example.test` address, cleanup). Steps and assertions:
1. Attacker registers the address with password `attacker password 1` → 202. Keep the mailed token as `attackerLink`.
2. Verify `attackerLink` with password `victim password 12` → 401, code `wrong_password`; `email_verified_at` is still NULL.
3. Victim registers the same address with `victim password 12` and name "Victim" → 202 (not 409). Keep the new token as `victimLink`.
4. Verify `attackerLink` with `attacker password 1` → 400 `invalid_token` (re-registration invalidated it).
5. Verify `victimLink` with `victim password 12` → 200, body has the address and name "Victim", response sets a `daybook_session` cookie, and `GET /api/auth/me` with it → 200.
6. Sign in with `attacker password 1` → 401.
7. Register the address again with `third password 123` → 409 `email_in_use`; sign in with `victim password 12` → 200 (password unchanged).
8. Wrong-then-right on one link: register a second fresh address with `right password 12`, verify with `wrong password 12` → 401, then the same token with `right password 12` → 200.

- [x] **Step 2: Run it and see it fail**

Run: `PKG=./internal/auth bash scripts/test-api.sh -run TestVerificationNeedsSignUpPassword`
Expected: FAIL at step 2 (today's verify returns 204 and ignores the password).

- [x] **Step 3: Implement**

- `startSession`: lines 308-319 of `signIn` move into it unchanged; `signIn` calls it after `clearLimit`.
- `register`: in the existing transaction, first run `UPDATE users SET display_name = $2, password_hash = $3, created_at = $4 WHERE lower(email) = $1 AND email_verified_at IS NULL AND password_hash IS NOT NULL RETURNING id`. If it returns a row, run `DELETE FROM account_tokens WHERE user_id = $1` in the same transaction and skip the `users` and `app_settings` inserts. Otherwise insert as today (a duplicate is still 409). Then commit, issue the token and send the mail as today.
- `verify`: read `{Token, Purpose, Password}`. For purpose `verify`: after the rate limiter, look up `SELECT t.user_id, u.password_hash, u.email, u.display_name FROM account_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.purpose = 'verify' AND t.expires_at > $2` (no row or a bad token → `invalid_token`, with no Argon2 run). Check the password with `verifyPassword`; a mismatch → 401 `wrong_password`, token kept. Then call `consumeToken` and pass it the hash that was checked; on success call `startSession`.
- `consumeToken`, `verify` case: `UPDATE users SET email_verified_at = $2 WHERE id = $1 AND password_hash = $3`. 0 rows → `errInvalidToken`, so the transaction rolls back and the token survives. This closes the race where a re-registration lands between the password check and the update. `reset` and `email` cases are unchanged (pass `""` for the unused value as today).

- [x] **Step 4: Update the existing tests to the new contract**

- In `TestLocalAccountFlow` (line 136) and `TestCredentialChangeRevokesTokens` (line 354), send the password with the verify call and expect 200 instead of 204.
- The `purpose: "email"` verify calls stay 204.
- Keep `TestTokenRoutesRateLimited`'s `{"token":"x"}` body; it must still get 400/429 without Argon2.

Run: `PKG=./internal/auth bash scripts/test-api.sh`
Expected: PASS, with no skipped database tests.

- [x] **Step 5: Update `docs/CODEBASE.md`**

The account paragraphs must say:
- Verifying a sign-up needs the token plus the sign-up password, and signs the user in (200 + cookie).
- `wrong_password` keeps the link usable.
- Signing up again with an unverified address replaces its name and password and invalidates earlier links.
- A verified address still gets 409.

Remove the "owner deletes an unverified squatter row" workaround wherever the doc states it.

- [ ] **Step 6: Commit**

```bash
git add apps/api/internal/auth docs/CODEBASE.md
git commit -m "fix(auth): bind email verification to the sign-up password"
```

---

### Task 2: Verify page asks for the password (web)

**Files:**
- Modify: `apps/web/features/account/auth-forms.tsx` (`VerifyEmailForm`, lines 118-155; the sign-up "Check your email" text, line 82)
- Test: `apps/web/e2e/auth.spec.ts`, `apps/web/test/pages.test.ts`
- Docs: `docs/CODEBASE.md` (line 27)

**Interfaces:**
- Consumes: Task 1's `POST /api/auth/verify` `{token, purpose, password}` → 200 account, 401 `wrong_password`, 400 `invalid_token`.

- [x] **Step 1: Write the failing e2e test in `auth.spec.ts`**

`verify link asks for the sign-up password and signs in`, using `page.route` mocks the way the sign-up test at line 44 does:
1. Open `/verify-email#token=abc`. A "Password" field and a "Verify and sign in" button are visible, and the URL hash is gone.
2. Mock verify returning 401 `{"error":{"code":"wrong_password","message":"That password doesn't match the one chosen at sign-up."}}`. Submitting shows that text in `role=alert`, and the field stays.
3. Mock verify returning 200 with the account. Submitting navigates to `/dashboard`. Assert the request body was `{"token":"abc","purpose":"verify","password":"<typed>"}`.

Also add a case: a `purpose=email` link still verifies on load with no password field.

- [ ] **Step 2: Run it and see it fail**

Run (needs the local app running, see `apps/web/playwright.config.ts`): `npx --prefix apps/web playwright test e2e/auth.spec.ts -g "sign-up password"`
Expected: FAIL (no password field).

- [x] **Step 3: Implement**

For purpose `verify`, `VerifyEmailForm` no longer posts on load. It keeps the token in state, removes the hash as today, and renders a form with these parts:
- the text "Enter the password you chose when you signed up."
- a Password input (`autoComplete="current-password"`, required)
- the error area (`role="alert"`)
- a primary "Verify and sign in" button

On 200 it runs `location.assign("/dashboard")`. On `invalid_token` it shows the message and the existing resend form. Purpose `email` keeps today's auto-verify. On sign-up, the "Check your email" text becomes: "We sent a verification link to **{sentTo}**. It lasts 24 hours. Open it and enter your password to finish."

- [ ] **Step 4: Run tests**

Run: `npx --prefix apps/web playwright test e2e/auth.spec.ts` and `npm test`
Expected: PASS. Update any `pages.test.ts` or `landing.test.ts` string that pinned the old "Open it, then sign in." text.

- [ ] **Step 5: Update `docs/CODEBASE.md` and commit**

```bash
git add apps/web docs/CODEBASE.md
git commit -m "feat(web): verify page asks for the sign-up password and signs in"
```

---

### Task 3: 13+ age confirmation on sign-up

**Files:**
- Modify: `apps/api/internal/auth/routes.go` (`register` input and validation)
- Modify: `apps/web/features/account/auth-forms.tsx` (`SignUpForm`)
- Test: `apps/api/internal/auth/auth_test.go`, `apps/api/internal/auth/integration_test.go`, `apps/web/test/pages.test.ts` (or a new `apps/web/test/sign-up.test.ts`)
- Docs: `docs/CODEBASE.md`

**Interfaces:**
- Produces: the register body gains `"ageConfirmed": true`. If it is missing or false: 400 `age_required`, "Confirm you are 13 or older to create an account." This check runs after the existing `invalid_input` check and before the invite gate, so it costs no Argon2 or database work.

- [x] **Step 1: Write the failing Go test `TestRegisterRequiresAgeConfirmation`** in `auth_test.go`

Use `inviteService` with `ann@example.com` (allowed). The 400 must come back without touching the nil database, which proves the check runs before any database work.
- A body without `ageConfirmed` → 400 `age_required`.
- `"ageConfirmed": false` → 400 `age_required`.

Add `"ageConfirmed":true` to `postRegisterFrom` and to every register body in `integration_test.go` (lines 75, 249, 348, plus Task 1's test).

- [x] **Step 2: Write the failing web test**

Render `SignUpForm` with `renderToStaticMarkup`. Assert:
- a `type="checkbox"` input that is `required`
- the label text verbatim from Global Constraints
- the checkbox comes before the "Create account" button

- [ ] **Step 3: Run both and see them fail**

Run: `PKG=./internal/auth bash scripts/test-api.sh -run TestRegisterRequiresAgeConfirmation` and `npm test`
Expected: FAIL.

- [x] **Step 4: Implement**

- Go: add `AgeConfirmed bool` (JSON `ageConfirmed`) to the register input struct.
- Web: add the checkbox state, render the required checkbox above the submit button, and send `ageConfirmed: true` in `accountRequest`.
- The existing sign-up e2e test (`apps/web/e2e/auth.spec.ts` line 44) must tick the checkbox before clicking "Create account", or the browser blocks the submit. It also asserts the mocked request body includes `"ageConfirmed":true`.

- [ ] **Step 5: Run all checks**

Run: `bash scripts/test-api.sh` and `npm test`
Expected: PASS.

- [ ] **Step 6: Update `docs/CODEBASE.md`, then commit**

In the doc, the sign-up form has an age checkbox, and the "notice, not a checkbox" sentence now applies only to the terms notice.

```bash
git add apps/api/internal/auth apps/web docs/CODEBASE.md
git commit -m "feat: require 13+ age confirmation at sign-up"
```

---

### Task 4: Remove accounts that never verify

**Files:**
- Modify: `apps/api/internal/auth/auth.go` (new method), `apps/api/cmd/api/main.go` (start the loop)
- Test: `apps/api/internal/auth/integration_test.go`
- Docs: `docs/CODEBASE.md`

**Interfaces:**
- Produces: `const unverifiedLifetime = 7 * 24 * time.Hour`
- Produces: `func (s *Service) PurgeUnverified(ctx context.Context) (int64, error)`, which returns the number of deleted accounts.
- Produces: `func (s *Service) RunPurge(ctx context.Context, tick <-chan time.Time)`, which calls `PurgeUnverified` on each tick and logs `purged unverified accounts` with the count when it is over 0. It logs errors and keeps running.

- [x] **Step 1: Write the failing test `TestPurgeUnverified`**

Insert these rows directly with `created_at` relative to a fixed `now` passed to `New`:
- (a) unverified with a password hash, 8 days old
- (b) unverified with a hash, 6 days old
- (c) verified with a hash, 30 days old
- (d) a legacy row (`INSERT INTO users (created_at)`, no email or hash), 30 days old

`PurgeUnverified` returns 1. Only (a) is gone, and (a)'s `app_settings` row is gone too (cascade).

- [x] **Step 2: Run it and see it fail**

Run: `PKG=./internal/auth bash scripts/test-api.sh -run TestPurgeUnverified`
Expected: FAIL to compile (method missing).

- [x] **Step 3: Implement**

`PurgeUnverified` runs `DELETE FROM users WHERE email_verified_at IS NULL AND password_hash IS NOT NULL AND created_at < $1` with `s.now().Add(-unverifiedLifetime)`. Task 1's re-registration resets `created_at`, so signing up again restarts the 7 days.

In `main.go`, after `auth.New`:
```go
purgeTicker := time.NewTicker(time.Hour)
defer purgeTicker.Stop()
go accounts.RunPurge(ctx, purgeTicker.C)
```
It runs whether or not VAPID is configured.

- [x] **Step 4: Run all API checks**

Run: `bash scripts/test-api.sh`
Expected: PASS.

- [ ] **Step 5: Update `docs/CODEBASE.md`, then commit**

The doc must state: never-verified accounts are deleted 7 days after their last sign-up attempt, checked hourly. (The privacy page wording for this is plan 1c.)

```bash
git add apps/api docs/CODEBASE.md
git commit -m "feat(auth): delete accounts that never verify after 7 days"
```

---

### Task 5: Open sign-up on purpose in production

**Files:**
- Modify: `apps/api/internal/config/config.go` (lines 103-114)
- Modify: `deploy/.env.example` (line 43 comment), `README.md` (invite step near line 131, AC-13 at 158, AC-17 at 164)
- Test: `apps/api/internal/config/config_test.go` (allowlist test near line 125)
- Docs: `docs/CODEBASE.md` (allowlist sentences, line 25, and the overlay check in Verification)

**Interfaces:**
- Produces: `DAYBOOK_SIGNUP_ALLOWLIST=open` (trimmed, case-insensitive) loads as a nil allowlist, meaning anyone may sign up. Unset or empty also stays open, for local development, as today.
- The production overlay keeps requiring a non-empty value. The owner must therefore write either the invite list or the word `open`, and can't open sign-up by accident.

- [x] **Step 1: Write the failing test**

In the allowlist test:
- `"open"`, `" OPEN "` and `"Open"` each give `SignupAllowlist == nil` with no error.
- `"open,ann@example.com"` gives the existing allowlist error.

- [ ] **Step 2: Run it and see it fail**

Run: `PKG=./internal/config bash scripts/test-api.sh`
Expected: FAIL (`open` is rejected as a bad address).

- [x] **Step 3: Implement**

Before the split loop, `strings.EqualFold(strings.TrimSpace(raw), "open")` leaves the list nil. The existing "a whitespace-only value is an error" behaviour stays.

- [x] **Step 4: Update the runbook text**

- `.env.example`: "comma-separated invite list, or `open` to let anyone sign up".
- README: a stage 1 step "Open sign-up: set `DAYBOOK_SIGNUP_ALLOWLIST=open` and restart the api, only after plans 1a-1e are done".
- AC-13 accepts `open`. AC-17 applies only while invite-only.

- [x] **Step 5: Run checks**

Run: `bash scripts/test-api.sh` and `npm test`. Then run `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` with `DAYBOOK_SIGNUP_ALLOWLIST=open` (passes) and with it empty (fails).
Expected: as stated.

- [ ] **Step 6: Update `docs/CODEBASE.md`, then commit**

```bash
git add apps/api/internal/config deploy/.env.example README.md docs/CODEBASE.md
git commit -m "feat(config): DAYBOOK_SIGNUP_ALLOWLIST=open opens sign-up in production"
```

---

### Task 6: Whole-branch gate

- [ ] **Step 1:** Run `bash scripts/ci.sh` (npm test, API tests with Docker, sqlc drift, web build). Expected: every step passes.
- [ ] **Step 2:** Run `daybook-review` on `main...HEAD` with `{spec: "docs/superpowers/plans/2026-11-17-stage-1a-safe-open-signup.md"}`. Fix confirmed critical or high findings, then re-run step 1.
- [ ] **Step 3:** Manual check on the local stack, using Mailpit and a throwaway address. Sign up, open the link, type a wrong password then the right one, and land on `/dashboard`. Then sign up again with a verified address and get "This email already has an account."
