# Stage 1b: Bot Check and Email Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before sign-up opens, put a bot check on every public endpoint that sends email, make the mail a transactional provider accepts and delivers, and alert the owner when daily sending nears the provider's limit.

**Architecture:** Cloudflare Turnstile protects `register`, `forgot-password` and `resend-verification`. The browser widget produces a single-use token. The Go API redeems it at Cloudflare's siteverify endpoint behind a small `BotCheck` interface, after the existing per-IP limiters and before any per-email budget or Argon2 work. With no keys configured the check is off, so local development and existing self-hosting behave as they do today. Email stays plain SMTP, so Resend and Postmark both work through the five `SMTP_*` values; `mail.go` only gains the missing standard headers. A `DailyCount` wrapper around the sender counts accepted messages per UTC day. Near the configured limit it logs a warning and adds `mailNearLimit` to `/api/health`, which the owner's existing uptime monitor and `scripts/ops-check.mjs` already read.

**Tech Stack:** Go 1.27 API (`net/http`, `log/slog`, pgx v5), Next.js 16 web app (React, `node:test` unit tests, Playwright e2e), Node built-ins for `scripts/ops-check.mjs`, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-11-17-public-launch-roadmap-design.md`: stage 1 item 3 (bot check), item 4 (email provider and the `Date` / `Message-ID` item), item 14 (load test with the bot check in test mode: this plan provides the test mode), the Budget section's "alert when daily sending nears the limit", and "Calls made by Claude" (Turnstile; Resend or Postmark picked by the owner in stage 0). The previous plan, `docs/superpowers/plans/2026-11-17-stage-1a-safe-open-signup.md`, defines 1b's scope.

## Where this plan sits

1a is merged. This plan (1b) covers:
- the bot check on sign-up, password reset and resend-verification;
- provider-ready email;
- the daily-send alert.

**Not in 1b** (later plans):
- **1c:** naming Cloudflare Turnstile and the email provider as processors in `/privacy` (today it says "no third-party fonts or embeds"), the Dearo rename, the help page, the first-run experience and the inactive-account wording.
- **1d:** the CSP header, monitoring and API error alerting, logs without private data, the release runbook, usage numbers and the load test itself. See "Hand-over to 1d" at the end.
- **1e:** per-user storage limits, open review findings, and the security sweep and bug hunt.
- **Stage 3:** making Turnstile work inside a Capacitor iOS app that bundles the web code (the spec's stage 3 section notes it).

## Global Constraints

- The bot check is off when `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are both empty. All existing tests, local development and current self-hosting keep working unchanged.
- No provider is hard-coded. Resend and Postmark are documented examples of the five `SMTP_*` values. Accounts, API keys and DNS are owner tasks.
- Keep every existing per-IP and per-email rate limit and its numbers (`apps/api/internal/auth/auth.go:25-36`).
- Error copy, verbatim:
  - `bot_check_failed` (400): "The bot check didn't pass. Try it again."
  - `bot_check_unavailable` (503): "The bot check isn't responding. Try again in a minute."
  - Widget load failure (web): "The bot check couldn't load. Check your connection, allow challenges.cloudflare.com, then reload the page."
  - `mail_unavailable` (503, register and email change): "We couldn't send the email right now. Try again in a while."
- Production gets Turnstile keys only together with 1c's privacy text that names Cloudflare (`docs/CODEBASE.md`: update the legal text whenever data handling changes). Sign-up still opens only after 1a-1e are all done.
- Agents never push, deploy, touch production or the live `daybook-self` stack, or handle owner credentials.
- Every task updates `docs/CODEBASE.md` where it changes a documented fact (`AGENTS.md`), and `npm test` plus `bash scripts/test-api.sh` pass.
- Every new env var and error code is pinned in `apps/web/test/docs.test.ts`, which already guards each feature's key terms in `docs/CODEBASE.md` and the README. Each task's docs step names the terms it adds.
- Go checks run only through `bash scripts/test-api.sh` (Docker; no host Go). Narrow them with `PKG=./internal/auth`.

## Review Focus

1. **A token is reused**, for example a retry after `email_in_use` or after a typo. Expected: the API answers `bot_check_failed`, and the web form has already asked the widget for a fresh token, so the person's second honest try works. Tests in Task 2 (API) and Task 4 (web e2e).
2. **Cloudflare is slow or down.** Expected: within about 5 s the API answers 503 `bot_check_unavailable`, creates no account, sends no mail and logs the cause. The request never hangs. Tests in Task 1 (timeout) and Task 2 (503).
3. **The widget script is blocked** by an ad blocker, a network filter or a later CSP. Expected: the form shows the load-failure message instead of a silently disabled button. Test in Task 4 (e2e with the script request aborted).
4. **A bot without tokens hammers `forgot-password` for a victim's address.** Expected: the victim's per-email reset budget is untouched, so their own reset still works. Test in Task 2.
5. **Longest legal inputs plus a full 2048-character token.** Example: a 1024-byte password made of `"` characters, which JSON escapes to 2048 bytes. Expected: the body is not rejected as `invalid_input` by the 4096-byte body limit. Test in Task 2.

## Open questions (owner; defaults are what this plan builds)

1. **Should Turnstile also guard sign-in?** Default: no. Sign-in sends no mail, and its three-key limiter already exists. A challenge on every sign-in also hurts the installed app and the stage 2 Play app.
2. **Cloudflare outage: fail closed or open?** Default: closed (503 `bot_check_unavailable`) on all three endpoints. Rate limits alone would let an outage become the bot wave the anti-goals forbid.
3. **Should `DAYBOOK_SIGNUP_ALLOWLIST=open` refuse to start without Turnstile keys?** Default: yes, so the owner cannot open sign-up unprotected. Unset (local development) stays open without keys.
4. **Should `/api/health` show `mailNearLimit` publicly?** Default: yes. It is a boolean only, with no counts, and it makes the existing uptime monitor alert with no new service. The alternative is log-only, which nobody watches until 1d.
5. **Warning threshold.** Default: 80% of `DAYBOOK_EMAIL_DAILY_LIMIT`, fixed. Postmark's free tier has only a monthly limit; for it, the owner sets the monthly limit divided by 30.

## Owner tasks (not agent work)

- Create the Cloudflare account and a Turnstile widget in Managed mode, with hostname = the production host. Put its site key and secret in `deploy/.env` (Task 3 says when).
- Pick Resend or Postmark (stage 0). Verify the sending domain and add the SPF and DKIM records the provider's domain page lists (Resend also lists records for its return-path subdomain), plus DMARC as in README O4. Create an API key and use it as `SMTP_PASSWORD`.
- Set `DAYBOOK_EMAIL_DAILY_LIMIT` to the plan's daily limit.
- Run the deliverability check: send a verification mail to a mail-tester.com address and aim for 9/10 or better, with SPF, DKIM and DMARC passing. Then pass AC-18.
- Turn on two-factor login on Cloudflare and the email provider (stage 1 account-security task).
- After launch, check the provider's bounce and spam-complaint numbers weekly. Both providers stop sending to addresses that hard-bounced, and can suspend an account whose rates climb (README Operations, Task 5).

---

### Task 1: Turnstile verifier (API)

**Files:**
- Create: `apps/api/internal/auth/turnstile.go`
- Test: `apps/api/internal/auth/turnstile_test.go`

**Interfaces:**
- Produces:
  ```go
  var errBotCheckFailed = errors.New("bot check failed")
  type BotCheck interface { Verify(ctx context.Context, token string) error }
  type Turnstile struct { Secret, URL string; Client *http.Client }
  func (t Turnstile) Verify(ctx context.Context, token string) error
  ```
- Return values: `nil` means passed. `errBotCheckFailed` means the visitor's token is bad. Any other error means the check could not run (network, timeout, non-200, or a configuration error code).

- [x] **Step 1: Write the failing test `TestTurnstileVerify`**

Use a table against an `httptest.Server` with `Turnstile{Secret: "s", URL: server.URL, Client: &http.Client{Timeout: 200 * time.Millisecond}}`:
- `{"success":true}` → `nil`. The server saw a form POST with `secret=s` and `response=tok`.
- `{"success":false,"error-codes":["timeout-or-duplicate"]}`, then the same with `invalid-input-response` and with `missing-input-response` → `errors.Is(err, errBotCheckFailed)`.
- `{"success":false,"error-codes":["invalid-input-secret"]}`, then the same with `internal-error` → non-nil and not `errBotCheckFailed`.
- HTTP 500 → non-nil and not `errBotCheckFailed`.
- A handler that sleeps 1 s → non-nil and not `errBotCheckFailed`, returned in under 1 s.
- Token `""` and a 2049-character token → `errBotCheckFailed`, and the server counted 0 requests.

- [x] **Step 2: Run it and see it fail**

Run: `PKG=./internal/auth bash scripts/test-api.sh -run TestTurnstileVerify`
Expected: FAIL to compile (`Turnstile` undefined).

- [x] **Step 3: Implement `Turnstile.Verify` in `turnstile.go`**

- Defaults: `URL` = `https://challenges.cloudflare.com/turnstile/v0/siteverify`; a nil `Client` = `&http.Client{Timeout: 5 * time.Second}`.
- Send `application/x-www-form-urlencoded` with `secret` and `response` only. `remoteip` is optional, and `clientIP` masks IPv6 to /64, so it is left out.
- Decode at most 4 KiB of the JSON `{success bool, error-codes []string}`.
- `success:false` is `errBotCheckFailed` only when every code is one of `missing-input-response`, `invalid-input-response` or `timeout-or-duplicate`. Anything else is `fmt.Errorf("turnstile: %v", codes)`.
- Do not check `hostname` or `action`: Cloudflare's test keys answer `hostname: "example.com"` with no action, and the widget's hostname list in the Cloudflare dashboard already binds the key to the domain.

- [x] **Step 4: Run it and see it pass**

Run: `PKG=./internal/auth bash scripts/test-api.sh -run TestTurnstileVerify`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/internal/auth/turnstile.go apps/api/internal/auth/turnstile_test.go
git commit -m "feat(auth): Turnstile siteverify client"
```

---

### Task 2: Bot check on the three mail-sending endpoints (API)

**Files:**
- Modify: `apps/api/internal/auth/auth.go` (`Service` struct, lines 50-61; new setter)
- Modify: `apps/api/internal/auth/routes.go`:
  - `readJSON` limit, line 55
  - `register`, lines 160-248
  - `resendVerification`, lines 302-323
  - `forgotPassword`, lines 381-402
- Test: `apps/api/internal/auth/auth_test.go`, `apps/api/internal/auth/integration_test.go`
- Docs: `docs/CODEBASE.md` (Accounts and security: the public endpoints and the rate-limit paragraph)

**Interfaces:**
- Consumes: Task 1's `BotCheck` and `errBotCheckFailed`.
- Produces: `func (s *Service) RequireBotCheck(check BotCheck)`. A nil check, the default, means off.
- Produces: the register, forgot-password and resend-verification bodies accept `"botCheckToken": "<token>"`. It is ignored when the check is off. When the check is on and the token is missing, the API answers `bot_check_failed`.
- Produces: 400 `bot_check_failed` and 503 `bot_check_unavailable` with the Global Constraints copy. A 503 logs `bot check` with the error at Error level.
- Order in `register`: input → `age_required` → allowlist → `register:<ip>` limiter → bot check → Argon2 and database.
- Order in `forgotPassword` and `resendVerification`:
  1. Email validation.
  2. A `mail:<ip>` limit reached → silent 202, as today, and Cloudflare is not called.
  3. The bot check.
  4. The per-email limiter (`reset:` / `verify:`) and the send.
  5. Silent 202.
  So a failed check never spends a victim's per-email budget.

- [x] **Step 1: Write the failing unit tests in `auth_test.go`**

Add a fake:

```go
type fakeBotCheck struct{ err error; tokens []string }
func (f *fakeBotCheck) Verify(_ context.Context, token string) error { f.tokens = append(f.tokens, token); return f.err }
```

Each test below uses services with a nil database. Every asserted path returns before the database is touched.
- `TestBotCheckRejects`: for each of `/api/auth/register` (`inviteService`, address `ann@example.com`, `ageConfirmed:true`), `/api/auth/forgot-password` and `/api/auth/resend-verification` (`testService`), with `"botCheckToken":"tok"`:
  - fake `err: errBotCheckFailed` → 400 `bot_check_failed` with the exact message, and the fake saw `"tok"`;
  - fake `err: errors.New("down")` → 503 `bot_check_unavailable`.
- `TestBotCheckSparesVictimBudget`: 11 forgot-password posts for `victim@example.test` from 11 different `X-Real-IP` addresses (`testService(&now, true)`), each failing the check. Afterwards `service.limited("reset:victim@example.test", mailEmailMax)` is false.
- `TestBotCheckAfterIPLimit`:
  - Fill `mail:192.0.2.1` to `mailIPMax`. Then forgot-password → 202, and the fake saw no token.
  - Fill `register:198.51.100.1` to `registerIPMax`. Then register from that IP → 429, and the fake saw no token.
- `TestRegisterBodyFitsLongestInputs`. The body has:
  - a password of 1024 `"` characters (JSON-escaped);
  - a 254-character valid address on the invite list (use a fresh `New(...)` with that address allowlisted);
  - an 80-rune name of 4-byte runes;
  - a 2048-character token.
  With the fake set to `errBotCheckFailed`, the response is 400 `bot_check_failed`, not `invalid_input`.
- In `TestRegisterInviteGate`, add one post with `"botCheckToken":"x"` and no check configured → still 403 `signup_closed` (the field parses).

- [x] **Step 2: Write the failing integration test `TestRegisterWithBotCheck`**

In `integration_test.go`, use the `TestLocalAccountFlow` setup and call `service.RequireBotCheck(&fakeBotCheck{})`. Register with `"botCheckToken":"tok"` → 202, the fake saw `"tok"`, and `captureMail` got a body.

- [x] **Step 3: Run them and see them fail**

Run: `PKG=./internal/auth bash scripts/test-api.sh -run 'BotCheck|LongestInputs|InviteGate'`
Expected: FAIL to compile (`RequireBotCheck` undefined).

- [x] **Step 4: Implement**

- `Service` gains `botCheck BotCheck`. `RequireBotCheck` sets it.
- Add `func (s *Service) botCheckPassed(w http.ResponseWriter, r *http.Request, token string) bool` in `routes.go`. It returns true when `s.botCheck == nil`; otherwise it writes the 400 or 503 and returns false.
- Add ``BotCheckToken string `json:"botCheckToken"` `` to the three input structs.
- Apply the orders from Interfaces.
- `readJSON`: change `4096` to `8192` (the longest legal body with a 2048-character token is over 4096).

- [x] **Step 5: Run all API checks**

Run: `bash scripts/test-api.sh`
Expected: PASS, with no skipped database tests. `TestForgotAndResendLimitedPerIP` and `TestTokenRoutesRateLimited` are unchanged and pass.

- [ ] **Step 6: Update `docs/CODEBASE.md`, then commit**

The doc must state:
- the three endpoints and their bot check;
- the order relative to the limiters;
- that a failed check spends no per-email budget;
- the two error codes;
- that the check is off without keys;
- that fail-closed is the outage behaviour;
- the 8 KiB auth body limit.

Rewrite the rate-limit paragraph's "always answering a silent 202" (forgot-password and resend-verification): they answer a silent 202 unless the bot check is on and fails (400) or cannot run (503).

Add `"bot_check_failed"`, `"bot_check_unavailable"` and `"botCheckToken"` to the CODEBASE list in `apps/web/test/docs.test.ts`, and run `npm test`.

```bash
git add apps/api/internal/auth apps/web/test/docs.test.ts docs/CODEBASE.md
git commit -m "feat(auth): bot check on sign-up, password reset and resend"
```

---

### Task 3: Turnstile configuration and wiring

**Files:**
- Modify: `apps/api/internal/config/config.go`:
  - `Config` struct, lines 18-35;
  - VAPID-style all-or-none block near lines 71-87;
  - allowlist block, lines 103-115.
- Modify: `apps/api/cmd/api/main.go` (after `auth.New`, line 58)
- Modify: `deploy/compose.yaml`:
  - `api` environment, lines 35-48;
  - `web` environment, line 64.
- Modify: `deploy/.env.example`, `README.md` (O3 list near line 131; Rotation near line 280)
- Test: `apps/api/internal/config/config_test.go` (new `TestTurnstileConfig`, using the `values` map pattern of `TestVAPIDConfig`)
- Test: `apps/web/test/docs.test.ts` (key terms, plus a new env-wiring test in the style of `legal.test.ts:73-74`)
- Docs: `docs/CODEBASE.md` (Runtime: env vars passed to each service; Accounts: allowlist sentence)

**Interfaces:**
- Consumes: Task 1's `auth.Turnstile` and Task 2's `RequireBotCheck`.
- Produces: `Config.TurnstileSecret string`, and `Config.TurnstileTestKeys bool`, true when the secret is one of Cloudflare's three test secrets (`1x0000000000000000000000000000000AA`, `2x0000000000000000000000000000000AA`, `3x0000000000000000000000000000000AA`). The always-pass one turns the bot check off without any error, so a test secret left behind after the load test must be loud.
- `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (trimmed) must both be set or both be empty. Otherwise the error is "TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must both be set or both be empty". The API reads the site key only for this check.
- Produces: an explicit `DAYBOOK_SIGNUP_ALLOWLIST=open` with no Turnstile keys gives the error "DAYBOOK_SIGNUP_ALLOWLIST=open needs TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY". Unset or empty stays open without keys.
- Produces: Compose passes both keys to `api` and only `TURNSTILE_SITE_KEY` to `web` (Task 4 reads it).

- [x] **Step 1: Write the failing test `TestTurnstileConfig`**

- Both keys empty → ok, `TurnstileSecret == ""`.
- Both set → ok, `TurnstileSecret` is the trimmed secret, `TurnstileTestKeys` false.
- Each of the three test secrets (with any site key) → ok, `TurnstileTestKeys` true. It is not an error, because the load test runs them on the production server.
- Only one set, either one → the all-or-none error.
- `open` with no keys → the `open` error.
- `open` with both keys → ok.
- Allowlist unset with no keys → ok.
- An address list with no keys → ok.

Also write `test("bot check and email settings reach the right services")` in `docs.test.ts`. Read the files from the repository root, as `legal.test.ts` does, and cut `deploy/compose.yaml` into service blocks at the two-space `api:` and `web:` keys:
- the `api` block contains `TURNSTILE_SITE_KEY: ${TURNSTILE_SITE_KEY:-}` and `TURNSTILE_SECRET_KEY: ${TURNSTILE_SECRET_KEY:-}`;
- the `web` block contains `TURNSTILE_SITE_KEY: ${TURNSTILE_SITE_KEY:-}` and does not contain `TURNSTILE_SECRET_KEY`, because whatever reaches the Next.js container can reach the browser;
- `deploy/.env.example` contains `TURNSTILE_SITE_KEY=` and `TURNSTILE_SECRET_KEY=`.
Tasks 5 and 6 add their variables to this same test.

- [x] **Step 2: Run them and see them fail**

Run: `PKG=./internal/config bash scripts/test-api.sh -run TestTurnstileConfig` and `npm test`
Expected: FAIL (compile error; missing compose lines).

- [x] **Step 3: Implement**

- `config.go`: add the field and both checks as stated above.
- `main.go`: `if cfg.TurnstileSecret != "" { accounts.RequireBotCheck(auth.Turnstile{Secret: cfg.TurnstileSecret}) }`. When `cfg.TurnstileTestKeys`, log at Error level at startup: `Turnstile test secret in use: the bot check passes or blocks everyone`.
- `compose.yaml`: add `TURNSTILE_SITE_KEY: ${TURNSTILE_SITE_KEY:-}` and `TURNSTILE_SECRET_KEY: ${TURNSTILE_SECRET_KEY:-}` under `api`, and `TURNSTILE_SITE_KEY` under `web`.

- [x] **Step 4: Update the runbook text**

- `.env.example`: add a block after the sign-up block, saying:
  - Cloudflare Turnstile is the bot check on sign-up, password reset and resend;
  - leave both empty to turn it off (local development);
  - `open` requires both;
  - the secret stays only in `deploy/.env`;
  - restart `api` and `web` after changing them;
  - for load tests only, use Cloudflare's test pair: site key `1x00000000000000000000AA` and secret `1x0000000000000000000000000000000AA`. The secret accepts only the dummy token `XXXX.DUMMY.TOKEN.XXXX`, so a load script can post that token without a browser. Production keys reject it, so put the real keys back after the run.
- `README.md` O3: "Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` from the Cloudflare Turnstile widget (Managed mode, hostname `<host>`), together with the 1c privacy text that names Cloudflare; `open` refuses to start without them."
- `README.md` Rotation: "**Turnstile:** create a new secret in Cloudflare, edit `.env`, then `dc up -d api web`."
- `README.md` AC-13: add a gate: when `DAYBOOK_SIGNUP_ALLOWLIST` is `open`, `dc config --format json | jq -r '.services.api.environment.TURNSTILE_SECRET_KEY'` is set and does not start with `1x000`, `2x000` or `3x000`, and `dc logs api` has no `Turnstile test secret in use` line since the last start. Re-run it after every load test.

- [x] **Step 5: Run checks**

Run:
- `bash scripts/test-api.sh` and `npm test`.
- `docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml config -q` with the overlay variables set: it passes.
- `docker compose -f deploy/compose.yaml config --format json`: it shows `TURNSTILE_SITE_KEY` under both `api` and `web`, and `TURNSTILE_SECRET_KEY` under `api` only.

Expected: as stated.

- [ ] **Step 6: Update `docs/CODEBASE.md`, then commit**

In `docs.test.ts`, add `"TURNSTILE_SECRET_KEY"` and `"TURNSTILE_SITE_KEY"` to the CODEBASE list and `"TURNSTILE_SITE_KEY"` to the README list.

```bash
git add apps/api/internal/config apps/api/cmd/api/main.go apps/web/test/docs.test.ts deploy/compose.yaml deploy/.env.example README.md docs/CODEBASE.md
git commit -m "feat(config): Turnstile keys; open sign-up requires the bot check"
```

---

### Task 4: Bot-check widget on the web forms

**Files:**
- Create: `apps/web/features/account/bot-check.tsx`
- Modify: `apps/web/features/account/auth-forms.tsx`:
  - `SignInForm`, lines 28-55: the resend button;
  - `SignUpForm`, lines 57-99;
  - `ForgotPasswordForm`, lines 101-117;
  - `VerifyEmailForm`, lines 119-177: the resend form.
- Modify: the four pages `apps/web/app/sign-in/[[...sign-in]]/page.tsx`, `apps/web/app/sign-up/[[...sign-up]]/page.tsx`, `apps/web/app/forgot-password/page.tsx` and `apps/web/app/verify-email/page.tsx`
- Modify: `apps/web/app/globals.css` (auth form rules, line 100-104)
- Test: `apps/web/test/sign-up.test.ts`, `apps/web/e2e/auth.spec.ts`
- Docs: `docs/CODEBASE.md` (Runtime: the auth pages paragraph; Verification: the new e2e switch)

**Interfaces:**
- Consumes: Task 2's `botCheckToken` body field and its two error codes. Consumes Task 3's `TURNSTILE_SITE_KEY` in the web container.
- Produces, in `bot-check.tsx` (`"use client"`):
  ```ts
  export function useBotCheck(siteKey?: string): { token: string; ready: boolean; widget: ReactNode; spent: () => void }
  ```
  - With no `siteKey`: `token` is `""`, `ready` is `true`, `widget` is `null`, and `spent` does nothing.
  - With a site key: `widget` is a `<div className="bot-check">` that loads `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` once per page (a module-level promise). It calls `turnstile.render(div, { sitekey, callback, "expired-callback", "error-callback", theme, size })`; the expired and error callbacks clear the token. On unmount it calls `turnstile.remove(id)`.
  - `size` = `botCheckSize(div.clientWidth)` and `theme` = `botCheckTheme(document.documentElement.dataset.theme)`, both exported pure helpers in the same file:
    ```ts
    export function botCheckSize(width: number): "compact" | "normal"   // "compact" (150×140) below 300, else "normal" (300×65)
    export function botCheckTheme(mode: string | undefined): "light" | "dark" | "auto"   // light/dark pass through, anything else is "auto"
    ```
    The card's content box is about 277px wide at 375px and 222px at 320px, and Cloudflare's `flexible` size also has a 300px minimum, hence `compact`. `dataset.theme` is the visitor's Appearance choice, set by `lib/theme.ts`.
  - `ready` is true once a token is present.
  - `spent()` clears the token and calls `turnstile.reset(id)`: tokens are single use, so every form calls it after every response.
  - A script load error renders the Global Constraints message in `role="alert"` inside the widget.
- Produces: `SignInForm`, `SignUpForm`, `ForgotPasswordForm` and `VerifyEmailForm` take an optional `siteKey?: string` prop.

- [x] **Step 1: Write the failing unit tests in `sign-up.test.ts`**

- `SignUpForm` with `siteKey: "1x00000000000000000000AA"`:
  - the markup contains `class="bot-check"` before `>Create account</button>`;
  - that button has the `disabled` attribute (no token yet).
- `SignUpForm` with no props: there is no `bot-check`, and the button is not disabled. The existing age test stays green.
- `ForgotPasswordForm` with and without `siteKey`: the same two assertions around "Send reset link".
- `botCheckSize`: 222 and 299 → `"compact"`; 300 and 400 → `"normal"`.
- `botCheckTheme`: `"light"` → `"light"`, `"dark"` → `"dark"`, `"system"`, `""` and `undefined` → `"auto"`.

- [x] **Step 2: Write the failing e2e test in `auth.spec.ts`**

The test is `bot check token is sent and renewed after an error`. It runs only when `DAYBOOK_E2E_TURNSTILE=1`, meaning the app under test runs with the test site key `1x00000000000000000000AA`; otherwise `test.skip`. Steps:
1. Open `/sign-up`, fill the form and tick the age box, then wait until "Create account" is enabled.
2. Mock `**/api/auth/register` → 400 `{"error":{"code":"bot_check_failed","message":"The bot check didn't pass. Try it again."}}`. Submit. The request body has `"botCheckToken":"XXXX.DUMMY.TOKEN.XXXX"`, and the message shows in `role=alert`.
3. Wait until the button is enabled again (a fresh token). Mock 202 and submit. "Check your email" shows.
4. In a fresh page, abort `https://challenges.cloudflare.com/**` with `page.route`, then open `/forgot-password`. The load-failure message is visible.
5. At the 375×812 and 320×640 viewports, open `/sign-up` and wait for the token. The page does not scroll sideways (`document.documentElement.scrollWidth <= innerWidth`), and the widget's frame lies inside `.daybook-auth-form`'s box.
- [ ] **Step 3: Run them and see them fail**

Run: `npm test`, then, with the local stack started with the test site key, `DAYBOOK_E2E_TURNSTILE=1 npx --prefix apps/web playwright test e2e/auth.spec.ts -g "bot check"`. Use a throwaway stack such as `-p daybook-1b-test`, never `daybook-self`.
Expected: FAIL.

- [ ] **Step 4: Implement**

- Each page calls `await connection()` (as `app/privacy/page.tsx` does), then passes `siteKey={process.env.TURNSTILE_SITE_KEY?.trim() || undefined}` to its form.
- In each form:
  - `const bot = useBotCheck(siteKey)`;
  - render `{bot.widget}` just above the submit or resend button;
  - disable that button while `pending || !bot.ready`;
  - add `botCheckToken: bot.token` to the request body;
  - call `bot.spent()` in the `finally` of every request that carries a token.
- In `SignInForm`, render the widget only while `unverified`. In `VerifyEmailForm`, render it only inside the `canResend` form.
- CSS: `.daybook-auth-form .bot-check { min-height: 65px; max-width: 100%; }` (the normal widget's height, so the button does not jump on wide screens; the compact one is taller and pushes the button down once).

- [ ] **Step 5: Run tests**

Run: `npm test`, the e2e command from Step 3, and the full `npx --prefix apps/web playwright test e2e/auth.spec.ts e2e/public-pages.spec.ts` with the bot check off.
Expected: PASS. Without keys, the existing sign-up and verify tests are unchanged.

- [ ] **Step 6: Update `docs/CODEBASE.md`, then commit**

The doc must state:
- the four forms show the widget when `TURNSTILE_SITE_KEY` is set;
- the key is read per request;
- the token is renewed after every response;
- the `DAYBOOK_E2E_TURNSTILE` switch.

```bash
git add apps/web docs/CODEBASE.md
git commit -m "feat(web): Turnstile widget on sign-up, reset and resend"
```

---

### Task 5: Provider-ready mail (headers, sender name, send failures, setup docs)

**Files:**
- Modify: `apps/api/internal/auth/mail.go` (`SMTP` struct, lines 12-19; `Send`, line 55)
- Modify: `apps/api/internal/auth/routes.go` (`register`'s send failure, lines 243-246), `apps/api/internal/auth/account.go` (`changeEmail`'s send failure, lines 133-136)
- Modify: `apps/api/internal/config/config.go` (SMTP block, lines 46-70), `apps/api/cmd/api/main.go` (the `auth.SMTP{...}` literal, line 58), `deploy/compose.yaml` (`api` environment)
- Test: `apps/api/internal/auth/mail_test.go` (new), `apps/api/internal/auth/integration_test.go`, `apps/api/internal/config/config_test.go`, `apps/web/test/docs.test.ts`
- Modify: `deploy/.env.example` (SMTP block, lines 9-21, and the Production note, line 52), `README.md`:
  - "Send real verification email" (line 18);
  - O3 SMTP bullet (line 134);
  - O4 (line 138);
  - Operations.
- Docs: `docs/CODEBASE.md` (Accounts and security: the `mail.go` sentence and the register failure in the verification paragraph; Runtime: env vars)

**Interfaces:**
- Produces: `func message(from mail.Address, to, subject, body string, date time.Time, id string) string`. It returns the full message:
  - headers `From` (`from.String()`, which quotes the name and RFC 2047-encodes non-ASCII), `To`, `Subject`, `Date` (`date.Format(time.RFC1123Z)`), `Message-ID: <id@domain>` (domain = the part of `from.Address` after the last `@`), `MIME-Version: 1.0`, `Content-Type: text/plain; charset=UTF-8` and `Content-Transfer-Encoding: 8bit`;
  - then a blank line, the body, and `\r\n`.
- Produces: `SMTP.FromName string`. `Send` writes `message(mail.Address{Name: sender.FromName, Address: sender.From}, to, subject, body, time.Now(), <32 hex chars from crypto/rand>)`. The envelope sender (`client.Mail`) stays the bare `sender.From`.
- Produces: `Config.SMTPFromName string`, from `SMTP_FROM_NAME` (trimmed; empty = no name, as today). More than 64 characters or a CR or LF gives the error "SMTP_FROM_NAME must be one line of at most 64 characters".
- Produces: when `register` cannot send the verification mail (the provider is down, or its daily quota is used up), it answers 503 `mail_unavailable` with the Global Constraints copy instead of 500 `storage_error`. It still logs `send verification` at Error level. The account stays unverified, and signing up again later sends a new link (1a's re-registration).
- Produces: `changeEmail` (`PUT /api/account/email`) does the same on a send failure: 503 `mail_unavailable`, logged as `send email verification`. The email stays unchanged until a link is confirmed, so trying again later is safe. `resendVerification` and `forgotPassword` keep their silent 202 and Error log.

- [x] **Step 1: Write the failing tests**

- `TestMessageHeaders` in `mail_test.go`. `message(mail.Address{Name: "Dearo", Address: "daybook@dearo.app"}, "a@example.test", "Subj", "Body", time.Date(2026, 11, 17, 8, 30, 0, 0, time.UTC), "abc")`:
  - starts with `"From: \"Dearo\" <daybook@dearo.app>\r\n"`;
  - contains `"\r\nDate: Tue, 17 Nov 2026 08:30:00 +0000\r\n"`;
  - contains `"\r\nMessage-ID: <abc@dearo.app>\r\n"` and `"\r\nMIME-Version: 1.0\r\n"`;
  - ends with `"\r\n\r\nBody\r\n"`;
  - every line ends in `\r\n`.
  With an empty name, the `From` line is `"From: <daybook@dearo.app>\r\n"`.
- `TestSMTPFromNameConfig` in `config_test.go`: empty → `""`; `" Dearo "` → `"Dearo"`; 65 characters, or a value containing `\n` → the error.
- `TestMailFailureIsClear` in `integration_test.go`, with the `TestLocalAccountFlow` setup and a test sender `type flakyMail struct{ captureMail; fail bool }` whose `Send` returns an error while `fail` is true:
  - `fail` on, register → 503 `mail_unavailable` with the exact message, and the `users` row exists with `email_verified_at IS NULL`;
  - `fail` off, register the same address again → 202; verify with the mailed token and the password → 200 with a session cookie;
  - `fail` on, `PUT /api/account/email` with that cookie, the current password and a new address → 503 `mail_unavailable`, and `GET /api/account` still shows the old address.
- In Task 3's env-wiring test in `docs.test.ts`: the `api` block contains `SMTP_FROM_NAME: ${SMTP_FROM_NAME:-}`, and `.env.example` contains `SMTP_FROM_NAME=`.

- [x] **Step 2: Run them and see them fail**

Run: `PKG=./internal/auth bash scripts/test-api.sh -run 'TestMessageHeaders|TestMailFailureIsClear'` and `PKG=./internal/config bash scripts/test-api.sh -run TestSMTPFromNameConfig`
Expected: FAIL.

- [x] **Step 3: Implement**

- `message`, `SMTP.FromName` and their use in `Send`, as in Interfaces.
- `register` and `changeEmail`: on a `sendLink` error, log it and write the 503.
- `config.go` and `main.go`: read `SMTP_FROM_NAME` and pass it as `FromName`. `compose.yaml`: add `SMTP_FROM_NAME: ${SMTP_FROM_NAME:-}` under `api`.

- [x] **Step 4: Update the provider docs**

Both providers accept STARTTLS on 587, which `Send` already does, so no code is needed for either one.
- `.env.example`: after the five SMTP lines' explanation, add two worked examples:
  - **Resend:** `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=587`, `SMTP_USERNAME=resend`, `SMTP_PASSWORD=<API key>`.
  - **Postmark:** `SMTP_HOST=smtp.postmarkapp.com`, `SMTP_PORT=587`, `SMTP_USERNAME` and `SMTP_PASSWORD` both set to the Server API token.
  - In both, `SMTP_FROM` must be on the provider's verified domain.
  - `SMTP_FROM_NAME`: the sender name inboxes show (the product name), optional.
- `README.md` O4:
  - "Create the account with the provider chosen in stage 0 (Resend or Postmark). Verify the sending domain, adding every DNS record its domain page lists (SPF TXT, DKIM, and for Resend its return-path records), and `_dmarc` as today."
  - "Then send a verification mail to a mail-tester.com address: 9/10 or better, with SPF, DKIM and DMARC passing."
  - Note that some VPS hosts block port 25 or 465, and that 587 is the one to use.
- README "Send real verification email": point to the `.env.example` examples.
- README O3 SMTP bullet: add "and `SMTP_FROM_NAME`".
- Wherever the docs say "the five `SMTP_*` values", say "the five required `SMTP_*` values (plus the optional `SMTP_FROM_NAME`)": `deploy/.env.example` line 10, README lines 18 and 134, and both places in `docs/CODEBASE.md` (the verification paragraph).
- README Operations: "**Email health:** weekly, open the provider's dashboard and check the bounce and spam-complaint rates. Providers stop sending to hard-bounced addresses and can suspend an account whose rates climb. A person whose address is suppressed gets no mail at all; remove it from the provider's suppression list once they confirm the address."

- [ ] **Step 5: Run checks**

Run: `bash scripts/test-api.sh`
Expected: PASS.

Manual check on a throwaway stack (`-p daybook-1b-test`, Mailpit, `SMTP_FROM_NAME=Dearo`): sign up. In Mailpit's "Headers" view, the mail shows:
- `From: "Dearo" <…>`;
- `Date`;
- `Message-ID` on the `SMTP_FROM` domain;
- `MIME-Version`.

- [ ] **Step 6: Update `docs/CODEBASE.md`, then commit**

The doc must state:
- `mail.go` sets `Date`, `Message-ID` and `MIME-Version`, which closes the private-launch spec's open `Date` / `Message-ID` item;
- the optional `SMTP_FROM_NAME`;
- the 503 `mail_unavailable` from register and email change when their mail cannot be sent.

In `docs.test.ts`, add `"mail_unavailable"`, `"SMTP_FROM_NAME"` and `"Message-ID"` to the CODEBASE list and `"SMTP_FROM_NAME"` to the README list.

```bash
git add apps/api/internal/auth apps/api/internal/config apps/api/cmd/api/main.go apps/web/test/docs.test.ts deploy/compose.yaml deploy/.env.example README.md docs/CODEBASE.md
git commit -m "feat(mail): standard headers, sender name, clear send failure; provider docs"
```

---

### Task 6: Daily-send count and alert

**Files:**
- Modify: `apps/api/internal/auth/mail.go` (new type)
- Modify: `apps/api/internal/config/config.go`, `apps/api/cmd/api/main.go` (line 58 and the `httpapi.Options` at lines 69-75)
- Modify: `apps/api/internal/httpapi/handler.go` (`Options`, lines 31-39; health route, lines 98-100)
- Modify: `scripts/ops-check.mjs` (`checkUrl`, lines 49-79; `problemsFor`, lines 81-91)
- Modify: `deploy/compose.yaml` (`api` environment), `deploy/.env.example`, `README.md` (O3 and the O5 HTTP check)
- Test: `apps/api/internal/auth/mail_test.go`, `apps/api/internal/config/config_test.go`, `apps/api/internal/httpapi/handler_test.go`, `test/ops-check.test.js`, `apps/web/test/docs.test.ts`
- Docs: `docs/CODEBASE.md` (Runtime env vars; the `ops-check.mjs` sentence in the company paragraph)

**Interfaces:**
- Produces, in `mail.go`:
  ```go
  // DailyCount wraps a Sender and counts accepted messages per UTC day.
  type DailyCount struct { Sender Sender; Limit int; Now func() time.Time; Logger *slog.Logger; mu sync.Mutex; day string; sent int }
  func (c *DailyCount) Send(to, subject, body string) error
  func (c *DailyCount) NearLimit() bool
  ```
  - `Send` delegates. Only on success does it count; the count resets when the UTC date changes.
  - When a successful send makes the count cross 80% of `Limit` (`prev*5 < Limit*4 && sent*5 >= Limit*4`), it logs Warn `email sending near daily limit` with `sent` and `limit`. When it reaches `Limit`, it logs Error `email daily limit reached`. Each fires once per day.
  - `NearLimit` is false when `Limit == 0`; otherwise it reports today's `sent*5 >= Limit*4`.
  - Comment: `shortcut: the count lives in memory and restarts at 0 when the api restarts; move it to a table if deploys become frequent.`
- Produces: `Config.EmailDailyLimit int`, from `DAYBOOK_EMAIL_DAILY_LIMIT`. Empty means 0 (off). Anything else must be a whole number ≥ 1, else "DAYBOOK_EMAIL_DAILY_LIMIT must be a positive whole number".
- Produces: `httpapi.Options.MailNearLimit func() bool`. `GET /api/health` answers `{"ok":true}` as today, and `{"mailNearLimit":true,"ok":true}` while it returns true.
- Produces: `checkUrl` results gain `mailNearLimit: boolean`, true when any healthy try's body has `mailNearLimit === true`. `problemsFor` adds `mail: daily sending is near the provider limit; upgrade the email plan today`.

- [x] **Step 1: Write the failing tests**

- `TestDailyCount` in `mail_test.go`. Use a fake inner sender, a settable `now` and a `slog.NewJSONHandler` writing to a buffer, with `Limit: 10`:
  - 7 sends → `NearLimit()` false, no Warn line;
  - send 8 → `NearLimit()` true, exactly one Warn line;
  - sends 9 and 10 → exactly one Error line, and still one Warn line;
  - a failing inner send is not counted;
  - moving `now` to the next UTC day → `NearLimit()` false, and the next send counts 1;
  - `Limit: 0` → `NearLimit()` is never true, with no log lines.
- `TestEmailDailyLimitConfig`: empty → 0; `"100"` → 100; `"0"`, `"-5"`, `"abc"` → the error.
- In `handler_test.go`, a health case with `MailNearLimit: func() bool { return true }` → body `{"mailNearLimit":true,"ok":true}\n`. The existing nil case stays `{"ok":true}\n`.
- In `test/ops-check.test.js`:
  - `problemsFor({ ...healthy, mailNearLimit: true })` matches `/mail/`;
  - a served body `{"ok":true,"mailNearLimit":true}` gives `health.ok === true`, `mailNearLimit === true` and one problem.
- In Task 3's env-wiring test in `docs.test.ts`: the `api` block contains `DAYBOOK_EMAIL_DAILY_LIMIT: ${DAYBOOK_EMAIL_DAILY_LIMIT:-}`, and `.env.example` contains `DAYBOOK_EMAIL_DAILY_LIMIT=`.

- [x] **Step 2: Run them and see them fail**

Run: `bash scripts/test-api.sh` and `npm test`
Expected: FAIL.

- [x] **Step 3: Implement**

- `main.go`: `mailer := &auth.DailyCount{Sender: auth.SMTP{...as today}, Limit: cfg.EmailDailyLimit, Now: time.Now, Logger: logger}`. Pass `mailer` to `auth.New`, and `MailNearLimit: mailer.NearLimit` to `httpapi.Options`.
- `compose.yaml`: add `DAYBOOK_EMAIL_DAILY_LIMIT: ${DAYBOOK_EMAIL_DAILY_LIMIT:-}` under `api`.
- `.env.example`: "Daily email limit of the provider's plan (Postmark: monthly limit / 30). At 80% the api logs a warning and `/api/health` adds `mailNearLimit`. Empty turns the alert off."
- `README.md`:
  - O3: "Set `DAYBOOK_EMAIL_DAILY_LIMIT`."
  - O5's HTTP check: "it must match the exact body `{"ok":true}`, so it also alerts when email nears its daily limit (`mailNearLimit`); upgrade the email plan the same day."
  - AC-13: add a gate: when `DAYBOOK_SIGNUP_ALLOWLIST` is `open`, `dc config --format json | jq -r '.services.api.environment.DAYBOOK_EMAIL_DAILY_LIMIT'` is a positive number, because an empty value turns the alert off without any warning.

- [x] **Step 4: Run all checks**

Run: `bash scripts/test-api.sh` and `npm test`
Expected: PASS.

- [ ] **Step 5: Update `docs/CODEBASE.md`, then commit**

In `docs.test.ts`, add `"DAYBOOK_EMAIL_DAILY_LIMIT"` and `"mailNearLimit"` to the CODEBASE list and `"DAYBOOK_EMAIL_DAILY_LIMIT"` to the README list.

```bash
git add apps/api scripts/ops-check.mjs test/ops-check.test.js apps/web/test/docs.test.ts deploy README.md docs/CODEBASE.md
git commit -m "feat(ops): count daily email sends and flag the provider limit"
```

---

### Task 7: Whole-branch gate

- [ ] **Step 1:** Run `bash scripts/ci.sh` (npm test, API tests with Docker, sqlc drift, web build). Expected: every step passes.
- [ ] **Step 2:** Run `daybook-review` on `main...HEAD` with `{spec: "docs/superpowers/plans/2026-11-17-stage-1b-bot-check-and-email.md"}`. Fix confirmed critical or high findings, then re-run step 1.
- [ ] **Step 3:** Manual check on a throwaway stack (`-p daybook-1b-test`, never `daybook-self`), with the Cloudflare test pair in its env file and `DAYBOOK_EMAIL_DAILY_LIMIT=2`.
  1. Sign up. The widget passes and Mailpit gets the mail with the new headers.
  2. Then use Forgot password twice, and `curl -s http://127.0.0.1:<port>/api/health` shows `mailNearLimit`.
  3. Then switch the secret to `2x0000000000000000000000000000000AA` and restart `api`. Sign-up shows "The bot check didn't pass. Try it again.", and `logs api` shows `Turnstile test secret in use`.
  4. Then `stop mailpit` and sign up with a new address. The form shows "We couldn't send the email right now. Try again in a while." Start Mailpit, sign up again with the same address, and the mail arrives.
  5. `down -v` the throwaway stack.

---

## Hand-over to 1d

- **CSP (item 11):** the header must allow `script-src https://challenges.cloudflare.com` and `frame-src https://challenges.cloudflare.com`, or the widget shows its load-failure message. Task 4's e2e load-failure test covers that symptom.
- **Load test (item 14):**
  - Run with the Cloudflare test pair from `.env.example` and post `"botCheckToken":"XXXX.DUMMY.TOKEN.XXXX"`. The API still calls siteverify, so the latency is real.
  - Point SMTP at Mailpit or a provider sandbox for the run, so 50 sign-ups a minute do not spend the real daily limit or trip `mailNearLimit`.
  - The `register:<ip>` limit (10 per 15 minutes) means the load must come from many source addresses, or the test measures 429s.
  - Put the real keys back afterwards, then pass Task 3's AC-13 Turnstile gate again.
- **Alerting:** `email daily limit reached` is logged at Error level and `email sending near daily limit` at Warn. 1d's API error alerting should catch both.
