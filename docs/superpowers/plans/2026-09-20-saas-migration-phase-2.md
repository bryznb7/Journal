# SaaS Migration Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move Clerk session verification, lazy internal-user creation, settings persistence, and the shared HTTP security envelope into the Go/PostgreSQL migration stack without changing the legacy browser contract or migrating Phase 3 product routes.

**Architecture:** Keep one Go process and one PostgreSQL database. Wrap every non-health `/api/*` request with Clerk verification, exact-origin mutation protection, lazy user/default-settings resolution, and shared JSON/error/security handling; expose only `GET/PUT /api/settings` in this phase. Use Clerk's official Go SDK with a custom token extractor that reads bearer authorization first and the same-origin `__session` cookie second, and mount the unchanged legacy browser under `/legacy/` solely as an acceptance client while the normal root remains the Next.js readiness page.

**Tech Stack:** Go 1.27.1, `net/http`, Clerk Go SDK v2.7.0, pgx v5, PostgreSQL 18, sqlc 1.31.1, Docker Compose, Caddy 2, the unchanged vanilla browser client, and the existing Node test suite.

**Spec:** `docs/SAAS_MIGRATION_PLAN.md`

## Global Constraints

- Do not change `server.js`, `journal-db.js`, `auth.js`, `public/`, or any Phase 3 route contract.
- Preserve the current public routes: `GET /api/health` and `GET /auth/config.js`; authenticate every other `/api/*` path, including unknown routes.
- Preserve exact settings JSON: `{ "appearanceMode": "light|dark|system", "accentColor": "green|blue|plum|terracotta|gold", "birthDate": "YYYY-MM-DD|null" }`.
- Preserve current HTTP statuses, error codes/messages, JSON content type, `Cache-Control: no-store`, and the three security headers.
- Require an exact `Origin == DAYBOOK_ORIGIN` match for `POST`, `PUT`, and `DELETE` after authentication and before body parsing or user creation.
- Accept session tokens from `Authorization: Bearer ...` first and the same-origin `__session` cookie second; require Clerk's `azp` claim to match `DAYBOOK_ORIGIN` exactly.
- Use `Asia/Taipei` as the temporary compatibility date zone for future-birth-date validation; do not add a per-user time-zone field.
- Limit ordinary JSON bodies to 2 MiB, require `application/json`, require one JSON object with no trailing value, and reject unknown settings keys.
- User creation and default settings creation must be concurrency safe and atomic from the request's point of view.
- Keep the Next.js readiness page at `/`; expose the unchanged legacy browser only at `/legacy/` for Phase 2 acceptance.
- Do not add subscriptions, organizations, object storage, multiple journals, entries, thoughts, wishlist, dashboard, search, memories, backup, or restore behavior.
- Keep `docs/CODEBASE.md` and `README.md` synchronized with implemented files, commands, environment variables, and operational behavior.

## Review Focus

- A malformed/expired token, a token with the wrong `azp`, and a missing token must all return the legacy `401 UNAUTHENTICATED` envelope without reaching PostgreSQL.
- Two simultaneous first requests for the same Clerk user must produce one `users` row and one default `app_settings` row.
- A valid user must never read or update another user's settings, even when a foreign internal ID is guessed in a test seam.
- Exactly 2 MiB is accepted, 2 MiB plus one byte returns `413 request_too_large`, and origin rejection happens before an invalid body is parsed.
- Clerk live-browser sign-in, cookie forwarding through Caddy, and any handshake response encountered in the configured Clerk instance must complete without a redirect loop; if the official Go SDK cannot satisfy an observed handshake, keep Go settings routing disabled and resolve that compatibility gap before merge.

---

### Task 1: Configuration and shared HTTP contract

**Files:**
- Modify: `apps/api/internal/config/config.go`
- Modify: `apps/api/internal/config/config_test.go`
- Create: `apps/api/internal/httpapi/response.go`
- Create: `apps/api/internal/httpapi/response_test.go`

**Interfaces:**
- Consumes: `DATABASE_URL`, optional `DAYBOOK_API_ADDRESS`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_FRONTEND_API_URL`, `CLERK_SIGN_IN_URL`, `CLERK_USER_PROFILE_URL`, `DAYBOOK_ORIGIN`.
- Produces: `config.Config` with the validated Clerk/browser values and `*time.Location` for `Asia/Taipei`; `writeJSON`, `writeError`, `readJSONObject`, and `withSecurityHeaders` helpers used by all later handlers.

- [ ] **Step 1: Extend the failing configuration tests**

Add table-driven cases proving every required Clerk variable fails when blank, production URLs require HTTPS, `DAYBOOK_ORIGIN` permits HTTP only for `localhost`, `127.0.0.1`, or `[::1]`, whitespace/root trailing slashes are normalized, and the secret key is retained only in server configuration.

```go
func validEnvironment() map[string]string {
	return map[string]string{
		"DATABASE_URL": "postgres://daybook",
		"CLERK_PUBLISHABLE_KEY": "pk_test_daybook",
		"CLERK_SECRET_KEY": "sk_test_daybook",
		"CLERK_FRONTEND_API_URL": "https://clerk.daybook.test/",
		"CLERK_SIGN_IN_URL": "https://accounts.daybook.test/sign-in/",
		"CLERK_USER_PROFILE_URL": "https://accounts.daybook.test/user/",
		"DAYBOOK_ORIGIN": "http://127.0.0.1:4318/",
	}
}
```

- [ ] **Step 2: Run configuration tests and verify RED**

Run: `go -C apps/api test ./internal/config`

Expected: FAIL because the Clerk fields and URL validation do not exist.

- [ ] **Step 3: Implement the minimal configuration validation**

Add these fields without introducing a config framework:

```go
type Config struct {
	Address            string
	DatabaseURL        string
	PublishableKey     string
	SecretKey          string
	FrontendAPIURL     string
	SignInURL          string
	UserProfileURL     string
	Origin             string
	CompatibilityZone *time.Location
	ShutdownTimeout    time.Duration
}
```

Use `strings.TrimSpace`, `net/url`, `time.LoadLocation("Asia/Taipei")`, and a blank import of the standard-library `time/tzdata` package so the zone exists in the Alpine runtime image. Normalize each web URL to `url.Origin + path-without-one-trailing-slash`, matching `auth.js`; reject credentials, query strings, and fragments so configuration cannot silently broaden an origin.

- [ ] **Step 4: Add failing response/body tests**

Cover the exact legacy cases:

```go
func TestReadJSONObjectContract(t *testing.T) {
	tests := []struct {
		name, contentType, body, code string
		status int
	}{
		{"wrong content type", "text/plain", `{}`, "invalid_content_type", 400},
		{"invalid JSON", "application/json", `{`, "invalid_json", 400},
		{"array", "application/json", `[]`, "invalid_json", 400},
		{"null", "application/json", `null`, "invalid_json", 400},
		{"trailing value", "application/json", `{} {}`, "invalid_json", 400},
	}
	// Build httptest requests, call readJSONObject, and compare the emitted envelope.
}
```

Also assert the limit boundary, `application/json; charset=utf-8` acceptance, `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, and headers `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `X-Frame-Options: DENY` on success and errors.

- [ ] **Step 5: Run response tests and verify RED**

Run: `go -C apps/api test ./internal/httpapi -run 'Test(ReadJSONObject|Response|Security)'`

Expected: FAIL because the helpers do not exist.

- [ ] **Step 6: Implement the transport helpers**

Use only the standard library. `readJSONObject` must parse the media type with `mime.ParseMediaType`, read through `io.LimitReader(maxBytes+1)`, decode into `map[string]json.RawMessage`, and require EOF after the object. Represent expected errors as:

```go
type apiError struct {
	Status  int
	Code    string
	Message string
}

type errorEnvelope struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}
```

Use these exact messages:

```text
invalid_content_type: Requests must use application/json.
invalid_json: Request body must be valid JSON object.
request_too_large: Request body is too large.
NOT_FOUND: Not found
storage_error: Unable to access local journal storage.
```

- [ ] **Step 7: Verify and commit Task 1**

Run: `go -C apps/api test ./internal/config ./internal/httpapi`

Expected: PASS.

```powershell
git add apps/api/internal/config apps/api/internal/httpapi
git commit -m "feat: add Go API security envelope"
```

### Task 2: Atomic users and tenant-scoped settings storage

**Files:**
- Create: `apps/api/db/migrations/000002_create_app_settings.up.sql`
- Create: `apps/api/db/migrations/000002_create_app_settings.down.sql`
- Modify: `apps/api/db/queries/users.sql`
- Create: `apps/api/db/queries/settings.sql`
- Regenerate: `apps/api/internal/postgres/gen/`
- Create: `apps/api/internal/postgres/store.go`
- Create: `apps/api/internal/postgres/store_test.go`

**Interfaces:**
- Consumes: `*pgxpool.Pool`, Clerk user ID, request time, internal user ID, and validated settings.
- Produces: `postgres.Store.ResolveUser(context.Context, string, time.Time) (int64, error)`, `GetSettings(context.Context, int64) (Settings, error)`, and `UpdateSettings(context.Context, int64, Settings) (Settings, error)`.

- [ ] **Step 1: Write the PostgreSQL migration**

```sql
CREATE TABLE app_settings (
    user_id bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    appearance_mode text NOT NULL DEFAULT 'system'
        CHECK (appearance_mode IN ('light', 'dark', 'system')),
    accent_color text NOT NULL DEFAULT 'green'
        CHECK (accent_color IN ('green', 'blue', 'plum', 'terracotta', 'gold')),
    birth_date date
);
```

The down migration contains only `DROP TABLE app_settings;`.

- [ ] **Step 2: Add the exact sqlc queries**

`users.sql`:

```sql
-- name: ResolveUser :one
WITH resolved_user AS (
    INSERT INTO users (clerk_user_id, created_at)
    VALUES ($1, $2)
    ON CONFLICT (clerk_user_id)
    DO UPDATE SET clerk_user_id = EXCLUDED.clerk_user_id
    RETURNING id
), inserted_settings AS (
    INSERT INTO app_settings (user_id)
    SELECT id FROM resolved_user
    ON CONFLICT (user_id) DO NOTHING
)
SELECT id FROM resolved_user;
```

`settings.sql`:

```sql
-- name: GetSettings :one
SELECT appearance_mode, accent_color, birth_date
FROM app_settings
WHERE user_id = $1;

-- name: UpdateSettings :one
UPDATE app_settings
SET appearance_mode = $2,
    accent_color = $3,
    birth_date = CASE WHEN $5::boolean THEN $4 ELSE birth_date END
WHERE user_id = $1
RETURNING appearance_mode, accent_color, birth_date;
```

- [ ] **Step 3: Regenerate sqlc and verify compilation**

Run: `docker compose --env-file deploy/.env.example -f deploy/compose.yaml --profile tools run --rm sqlc`

Run: `go -C apps/api test ./...`

Expected: generated code compiles; storage tests do not exist yet.

- [ ] **Step 4: Write failing PostgreSQL store tests**

Use `DAYBOOK_TEST_DATABASE_URL`; skip only when it is absent so normal unit tests remain fast. The sequential tests start a transaction, construct the store with that transaction, and roll it back. The concurrency test uses the pool with a unique Clerk ID, then deletes that test user after its assertions. Prove:

```go
func TestResolveUserIsIdempotentAndCreatesDefaults(t *testing.T)
func TestConcurrentResolveUserCreatesOneAccount(t *testing.T)
func TestSettingsAreTenantScoped(t *testing.T)
```

The concurrent test uses eight goroutines with a unique Clerk ID, asserts every returned ID matches, then asserts exactly one `users` row and one `app_settings` row. The tenant test creates Alice and Bob, updates Alice, and confirms Bob remains `{system, green, nil}`.

- [ ] **Step 5: Run storage tests and verify RED**

Start only PostgreSQL and migrations:

```powershell
docker compose --env-file deploy/.env.example -f deploy/compose.yaml up -d db migrate
```

Run the tests in the pinned Go image on the Compose network:

```powershell
docker run --rm --network daybook-migration_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./internal/postgres
```

Expected: FAIL because `postgres.Store` does not exist.

- [ ] **Step 6: Implement the thin store**

Define the shared transport-facing value once:

```go
type Settings struct {
	AppearanceMode string  `json:"appearanceMode"`
	AccentColor    string  `json:"accentColor"`
	BirthDate      *string `json:"birthDate"`
}

type SettingsUpdate struct {
	AppearanceMode string
	AccentColor    string
	BirthDate      *string
	SetBirthDate   bool
}
```

`Store` holds sqlc's generated `gen.DBTX`, so production passes `*pgxpool.Pool` and tests can pass `pgx.Tx`. Convert `time.Time` to `pgtype.Timestamptz` and `*string` to/from `pgtype.Date`; do not add another repository interface or a generic transaction helper. The SQL statements own first-user concurrency, default-row creation, and atomic preservation of an omitted birth date.

- [ ] **Step 7: Verify and commit Task 2**

Run the pinned-container command from Step 5 with `go test ./...`.

Expected: all Go unit and PostgreSQL integration tests pass.

```powershell
git add apps/api/db apps/api/internal/postgres
git commit -m "feat: add tenant-scoped settings storage"
```

### Task 3: Clerk verification and internal principal resolution

**Files:**
- Modify: `apps/api/go.mod`
- Modify: `apps/api/go.sum`
- Create: `apps/api/internal/auth/auth.go`
- Create: `apps/api/internal/auth/auth_test.go`

**Interfaces:**
- Consumes: Clerk secret key, exact application origin, bearer token or `__session` cookie, `postgres.Store.ResolveUser`, and the process logger.
- Produces: `type ResolveUser func(context.Context, string, time.Time) (int64, error)`, `auth.New(secretKey, origin string, resolve ResolveUser, now func() time.Time, logger *slog.Logger) func(http.Handler) http.Handler`, plus `auth.UserID(context.Context) (int64, bool)` for protected handlers.

- [ ] **Step 1: Add the pinned official Clerk dependency**

Run: `go -C apps/api get github.com/clerk/clerk-sdk-go/v2@v2.7.0`

Expected: `go.mod` and `go.sum` contain the SDK and its transitive dependencies.

- [ ] **Step 2: Write failing token-extraction and middleware tests**

Test the extractor directly:

```go
func TestSessionTokenPrefersBearerThenCookie(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/api/settings", nil)
	request.Header.Set("Authorization", "Bearer header-token")
	request.AddCookie(&http.Cookie{Name: "__session", Value: "cookie-token"})
	if got := sessionToken(request); got != "header-token" { t.Fatalf("token = %q", got) }
	request.Header.Del("Authorization")
	if got := sessionToken(request); got != "cookie-token" { t.Fatalf("token = %q", got) }
}
```

Use Clerk's `clerktest.GenerateJWT`, encode its public key as PKIX PEM with `x509.MarshalPKIXPublicKey`/`pem.EncodeToMemory`, and pass that string through `clerkhttp.JSONWebKey`. Prove a valid token injects the resolved internal user ID, a wrong `azp` returns the exact `401 UNAUTHENTICATED` envelope, missing/invalid tokens do not call the resolver, and resolver failure returns the generic `500 storage_error` envelope.

- [ ] **Step 3: Run auth tests and verify RED**

Run: `go -C apps/api test ./internal/auth`

Expected: FAIL because the auth middleware does not exist.

- [ ] **Step 4: Implement Clerk middleware using the supported extension points**

Construct the official middleware with an explicit JWKS client instead of Clerk package-global configuration:

```go
clientConfig := &clerk.ClientConfig{Key: clerk.String(secretKey)}
jwksClient := jwks.NewClient(clientConfig)
verify := clerkhttp.WithHeaderAuthorization(
	clerkhttp.JWKSClient(jwksClient),
	clerkhttp.AuthorizationJWTExtractor(sessionToken),
	clerkhttp.AuthorizedPartyMatches(origin),
	clerkhttp.AuthorizationFailureHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeAuthError(w, http.StatusUnauthorized, "UNAUTHENTICATED", "Sign in required.")
	})),
)
```

After verification, read `clerk.SessionClaimsFromContext`, require a nonblank `claims.Subject`, enforce exact origin for `POST`, `PUT`, and `DELETE`, resolve the internal user, and store only that integer in a private context key. Log resolver failures before returning the generic storage envelope. `writeAuthError` is a private four-line JSON writer for the two auth-owned envelopes; keeping it local avoids an `auth`↔`httpapi` import cycle. Do not fetch the Clerk user object and do not cache users outside PostgreSQL.

- [ ] **Step 5: Verify and commit Task 3**

Run: `go -C apps/api test ./internal/auth ./internal/httpapi`

Expected: PASS.

```powershell
git add apps/api/go.mod apps/api/go.sum apps/api/internal/auth
git commit -m "feat: verify Clerk sessions in Go"
```

### Task 4: Settings validation and protected Go routes

**Files:**
- Create: `apps/api/internal/settings/settings.go`
- Create: `apps/api/internal/settings/settings_test.go`
- Modify: `apps/api/internal/httpapi/handler.go`
- Modify: `apps/api/internal/httpapi/handler_test.go`
- Modify: `apps/api/cmd/api/main.go`

**Interfaces:**
- Consumes: authenticated internal user ID, exact settings JSON object, `postgres.Store`, public Clerk browser configuration, and the compatibility clock.
- Produces: public `GET /auth/config.js`, protected `GET /api/settings`, protected `PUT /api/settings`, authenticated `404` for unknown API paths, and unchanged `GET /api/health`.

- [ ] **Step 1: Write failing settings validation tests**

Table-test the exact accepted key sets and errors:

```go
valid := []string{
	`{"appearanceMode":"system","accentColor":"green"}`,
	`{"appearanceMode":"dark","accentColor":"blue","birthDate":null}`,
	`{"appearanceMode":"light","accentColor":"gold","birthDate":"2000-02-29"}`,
}
invalid := []struct{ body, message string }{
	{`{"appearanceMode":"night","accentColor":"green"}`, "Invalid appearance mode."},
	{`{"appearanceMode":"system","accentColor":"red"}`, "Invalid accent color."},
	{`{"appearanceMode":"system","accentColor":"green","birthDate":"2026-02-30"}`, "Invalid birth date."},
	{`{"appearanceMode":"system","accentColor":"green","extra":true}`, "Invalid settings."},
}
```

Use an injected `today` of `2026-09-20` to assert `2026-09-21` returns `Birth date cannot be in the future.`. When `birthDate` is omitted, assert the parsed update has `SetBirthDate == false`; when it is explicitly `null`, assert `SetBirthDate == true` and `BirthDate == nil`.

- [ ] **Step 2: Run validation tests and verify RED**

Run: `go -C apps/api test ./internal/settings`

Expected: FAIL because validation does not exist.

- [ ] **Step 3: Implement settings parsing without duplicate models**

`settings.ParseUpdate(object map[string]json.RawMessage, today string) (postgres.SettingsUpdate, error)` checks exact keys, enums, `time.Parse("2006-01-02", value)`, and the future-date comparison. Keep the response and update models in `internal/postgres`; do not create DTO/domain copies for three fields. The SQL `CASE` from Task 2 preserves an omitted birth date without a read-before-write race.

- [ ] **Step 4: Replace the health-only handler test with contract tests**

Create a tiny in-memory fake implementing only:

```go
type settingsStore interface {
	GetSettings(context.Context, int64) (postgres.Settings, error)
	UpdateSettings(context.Context, int64, postgres.SettingsUpdate) (postgres.Settings, error)
}
```

Wrap requests with a test auth middleware that inserts user ID `7`. Prove:

- health and auth config are public;
- auth config contains publishable/frontend/sign-in/profile values and never the secret key;
- GET settings returns the exact default shape;
- PUT with two keys preserves birth date and PUT with three keys replaces it;
- wrong origin wins over invalid content type/body;
- invalid media type, JSON, enum, date, extra key, and oversize errors match the Node server exactly;
- unknown `/api/*` is authenticated before returning `{ "error": { "code": "NOT_FOUND", "message": "Not found" } }`;
- a store error is logged and returns the generic storage envelope;
- all responses retain security and cache headers.

- [ ] **Step 5: Run HTTP tests and verify RED**

Run: `go -C apps/api test ./internal/httpapi`

Expected: FAIL because the protected routes and dependencies do not exist.

- [ ] **Step 6: Implement the minimal route composition**

Use one `http.ServeMux` for public routes and one protected `http.ServeMux` mounted at `/api/`. Keep dependency injection explicit:

```go
type Options struct {
	Store          settingsStore
	Authenticate   func(http.Handler) http.Handler
	PublishableKey string
	FrontendAPIURL string
	SignInURL      string
	UserProfileURL string
	Today          func() string
	Logger         *slog.Logger
}
```

Register only `GET /api/settings` and `PUT /api/settings`; the protected mux's fallback writes `NOT_FOUND`. `GET /auth/config.js` emits exactly `globalThis.daybookAuthConfig=<json>;` with JavaScript content type and `no-store`. The top-level security wrapper surrounds public and protected handlers.

- [ ] **Step 7: Wire main without global state**

Create `store := postgres.NewStore(pool)`, create the Clerk middleware from `cfg.SecretKey`, `cfg.Origin`, and `store.ResolveUser`, then pass the store/middleware/public config/compatibility clock into `httpapi.New`. Keep the current ping, logging, shutdown, and server timeouts unchanged.

- [ ] **Step 8: Verify and commit Task 4**

Run: `go -C apps/api test ./...`

Expected: all unit tests pass; PostgreSQL integration tests run when `DAYBOOK_TEST_DATABASE_URL` is set.

```powershell
git add apps/api/internal/settings apps/api/internal/httpapi apps/api/cmd/api/main.go
git commit -m "feat: serve authenticated settings from Go"
```

### Task 5: Legacy-browser acceptance route, operations, and full gate

**Files:**
- Modify: `deploy/compose.yaml`
- Modify: `deploy/Caddyfile`
- Modify: `deploy/.env.example`
- Modify: `README.md`
- Modify: `docs/CODEBASE.md`

**Interfaces:**
- Consumes: the repository's existing `public/` directory, Clerk development credentials supplied through an untracked env file, the Go auth/config/settings routes, and the existing Next.js readiness service.
- Produces: Next.js at `/`, unchanged legacy browser files at `/legacy/`, `/app.js`, `/styles.css`, and `/fonts/*`, and Go-backed `/auth/config.js` plus `/api/*` on the same origin.

- [ ] **Step 1: Pass required server-only and browser-safe configuration to the API**

Add these Compose API environment values:

```yaml
CLERK_PUBLISHABLE_KEY: ${CLERK_PUBLISHABLE_KEY}
CLERK_SECRET_KEY: ${CLERK_SECRET_KEY}
CLERK_FRONTEND_API_URL: ${CLERK_FRONTEND_API_URL}
CLERK_SIGN_IN_URL: ${CLERK_SIGN_IN_URL}
CLERK_USER_PROFILE_URL: ${CLERK_USER_PROFILE_URL}
DAYBOOK_ORIGIN: ${DAYBOOK_ORIGIN:-http://127.0.0.1:4318}
```

Add obvious non-secret placeholders to `deploy/.env.example`; never add working credentials. Pass `CLERK_FRONTEND_API_URL` and `CLERK_SIGN_IN_URL` to the proxy for the legacy shell's CSP. Mount `../public:/srv/legacy:ro` only into the proxy.

- [ ] **Step 2: Add the narrow legacy acceptance route**

Keep the current root proxy to Next.js. Before it, route `/auth/config.js` and `/api/*` to Go, rewrite `/legacy` and `/legacy/` to `/index.html` under `/srv/legacy`, and serve only `/app.js`, `/styles.css`, and `/fonts/*` from that same read-only directory. Apply the three security headers to all Caddy responses and apply the current Clerk-aware CSP to `/legacy` using `{$CLERK_FRONTEND_API_URL}` and `{$CLERK_SIGN_IN_URL}`. Do not proxy any product route to the Node server and do not copy legacy files into `apps/web`.

- [ ] **Step 3: Update operator and codebase documentation**

Document:

- the new required migration-stack Clerk variables and exact `DAYBOOK_ORIGIN=http://127.0.0.1:4318`;
- that `/legacy/#/settings` is a temporary acceptance client, not the migrated frontend;
- that non-settings product APIs intentionally remain `404` in this stack until Phase 3;
- the new `app_settings` schema, lazy user/default-row transaction, Go auth/security behavior, and settings route ownership;
- the official SDK limitation: the Go path validates session tokens but does not expose Node `authenticateRequest()` handshake response headers, so the live Clerk smoke is a merge gate rather than a custom reimplementation of Clerk's private handshake protocol.

- [ ] **Step 4: Run static and build gates**

```powershell
npm test
docker run --rm -v "${PWD}/apps/api:/src" -w /src golang:1.27.1-alpine go test ./...
npm --prefix apps/web run build
docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
git diff --check
```

Expected: 55 legacy tests pass, all non-live Go tests pass, Next.js builds, Compose validates, and the diff check is clean.

- [ ] **Step 5: Run PostgreSQL and tenant gates**

```powershell
docker compose --env-file deploy/.env.example -f deploy/compose.yaml up -d db migrate
docker run --rm --network daybook-migration_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./...
```

Expected: the concurrent user-resolution and two-tenant settings tests pass against PostgreSQL.

- [ ] **Step 6: Run the live Clerk/browser acceptance gate**

Copy `deploy/.env.example` to an ignored local file and supply real Clerk development credentials configured for `http://127.0.0.1:4318`. Then:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml up --build -d
Invoke-RestMethod http://127.0.0.1:4318/api/health
Invoke-WebRequest http://127.0.0.1:4318/
Invoke-WebRequest http://127.0.0.1:4318/legacy/
```

In a browser at `http://127.0.0.1:4318/legacy/#/settings`:

1. sign in through the hosted Clerk Account Portal and return to the same hash route;
2. confirm the settings controls load from PostgreSQL;
3. change appearance, accent, and birth date, reload, and confirm they persist;
4. sign out and confirm `GET /api/settings` returns `401`;
5. sign in as a second Clerk user and confirm default settings, then switch back and confirm the first user's values remain;
6. inspect any Clerk handshake encountered: it must complete without a loop and without dropping required cookies/headers.

Expected: all six checks pass. If step 6 fails because the Go SDK does not reproduce a handshake response, do not merge or invent the protocol; leave routing on Node and create a focused Clerk compatibility follow-up based on the observed request/response.

- [ ] **Step 7: Recheck documentation and commit Task 5**

Compare the complete diff with `docs/CODEBASE.md`; remove every Phase 1 statement that says Go has no authentication/settings while retaining that all other product routes remain legacy-only.

```powershell
git add deploy README.md docs/CODEBASE.md
git commit -m "docs: add Phase 2 migration operations"
```

## Final branch verification

- [ ] Run `npm test`.
- [ ] Run all Go tests, including PostgreSQL integration tests, in the pinned Go container.
- [ ] Run `npm --prefix apps/web run build`.
- [ ] Run `docker compose --env-file deploy/.env.example -f deploy/compose.yaml config`.
- [ ] Start the live stack with real ignored credentials and repeat the two-user browser smoke.
- [ ] Run `git diff --check` and confirm `git status --short` contains only intended Phase 2 files.
- [ ] Confirm no Phase 3 route, frontend rewrite, subscription, storage, organization, or journal aggregate was added.
