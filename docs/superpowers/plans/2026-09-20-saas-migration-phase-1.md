# SaaS Migration Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an isolated, runnable Next.js/Go/PostgreSQL migration stack without changing the existing Node/SQLite application.

**Architecture:** The legacy app stays on port 4317. A new Caddy entrypoint on port 4318 sends `/api/*` to one Go modular-monolith process and all other traffic to one Next.js process. PostgreSQL is private to the Compose network; migrations run once before the API starts.

**Tech Stack:** Next.js 16.3.3, React 19, TypeScript, Go 1.27.1, `net/http`, `slog`, pgx v5, PostgreSQL 18, sqlc 1.31.1, golang-migrate 4.20.1, Docker Compose, Caddy 2.

**Spec:** `docs/SAAS_MIGRATION_PLAN.md`

## Global Constraints

- Do not change `server.js`, `journal-db.js`, `auth.js`, `public/`, or the current port 4317 workflow.
- The migration stack is additive and exposed only on `127.0.0.1:4318`.
- Keep the existing public `GET /api/health` response exactly `{ "ok": true }`.
- Use standard library code before adding dependencies; pgx is the only Go runtime dependency in this phase.
- Do not implement authentication, product routes, subscriptions, object storage, or multiple journals in this phase.
- Keep secrets out of committed files; Compose development credentials are local-only defaults and are overridable.
- Update `docs/CODEBASE.md` and `README.md` for every new command and file responsibility.

## Review Focus

- Missing `DATABASE_URL` must fail fast with a useful error rather than start an unusable API.
- A client disconnect or process signal must not make graceful shutdown hang indefinitely.
- The health route must keep the legacy JSON/status/content-type contract.
- PostgreSQL readiness must gate migration, and successful migration must gate API startup.
- The new stack must not bind or overwrite the legacy app's port or SQLite data.

---

### Task 1: Go API foundation

**Files:**
- Create: `apps/api/go.mod`
- Create: `apps/api/go.sum`
- Create: `apps/api/internal/config/config.go`
- Create: `apps/api/internal/config/config_test.go`
- Create: `apps/api/internal/httpapi/handler.go`
- Create: `apps/api/internal/httpapi/handler_test.go`
- Create: `apps/api/cmd/api/main.go`
- Create: `apps/api/Dockerfile`

**Interfaces:**
- Consumes: `DATABASE_URL` and optional `DAYBOOK_API_ADDRESS` environment variables.
- Produces: `config.Load(getenv func(string) string) (Config, error)`, `httpapi.New() http.Handler`, an API listening on `:8080` by default, and `GET /api/health`.

- [ ] **Step 1: Write failing configuration tests**

```go
func TestLoadRequiresDatabaseURL(t *testing.T) {
    _, err := Load(func(string) string { return "" })
    if err == nil { t.Fatal("expected missing DATABASE_URL to fail") }
}

func TestLoadUsesDefaultAddress(t *testing.T) {
    cfg, err := Load(func(name string) string {
        if name == "DATABASE_URL" { return " postgres://daybook " }
        return ""
    })
    if err != nil || cfg.Address != ":8080" || cfg.DatabaseURL != "postgres://daybook" {
        t.Fatalf("unexpected config: %#v, %v", cfg, err)
    }
}
```

- [ ] **Step 2: Run the configuration tests and verify RED**

Run: `go test ./internal/config`

Expected: compilation fails because `Load` does not exist.

- [ ] **Step 3: Implement the minimal configuration loader**

Create a `Config` containing `Address`, `DatabaseURL`, and a five-second `ShutdownTimeout`. Trim values, require `DATABASE_URL`, and default the address to `:8080`.

- [ ] **Step 4: Run the configuration tests and verify GREEN**

Run: `go test ./internal/config`

Expected: both tests pass.

- [ ] **Step 5: Write the failing health-handler test**

```go
func TestHealth(t *testing.T) {
    response := httptest.NewRecorder()
    New().ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/health", nil))
    if response.Code != http.StatusOK { t.Fatalf("status = %d", response.Code) }
    if response.Header().Get("Content-Type") != "application/json; charset=utf-8" { t.Fatalf("content type = %q", response.Header().Get("Content-Type")) }
    if response.Body.String() != "{\"ok\":true}\n" { t.Fatalf("body = %q", response.Body.String()) }
}
```

- [ ] **Step 6: Run the handler test and verify RED**

Run: `go test ./internal/httpapi`

Expected: compilation fails because `New` does not exist.

- [ ] **Step 7: Implement health and process wiring**

Use `http.NewServeMux` and `encoding/json`. In `main`, load config, create a pgx pool, ping it with a five-second context, log with `slog.NewJSONHandler`, run `http.Server`, listen for interrupt/termination, and call `Shutdown` with the configured timeout. The Dockerfile builds the binary with Go 1.27.1 and runs it in Alpine without source files.

- [ ] **Step 8: Verify Task 1**

Run: `go test ./...`

Expected: all Go tests pass.

- [ ] **Step 9: Commit**

```powershell
git add apps/api docs/SAAS_MIGRATION_PLAN.md docs/superpowers/plans/2026-09-20-saas-migration-phase-1.md
git commit -m "feat: add Go API foundation"
```

### Task 2: PostgreSQL migration and sqlc toolchain

**Files:**
- Create: `apps/api/db/migrations/000001_create_users.up.sql`
- Create: `apps/api/db/migrations/000001_create_users.down.sql`
- Create: `apps/api/db/queries/users.sql`
- Create: `apps/api/db/sqlc.yaml`

**Interfaces:**
- Consumes: PostgreSQL 18 and pgx v5 types.
- Produces: `users(id bigint, clerk_user_id text, created_at timestamptz)`, a `GetUserByClerkID` sqlc query, and generated package `daybook/api/internal/postgres/gen`.

- [ ] **Step 1: Write the migration before generating code**

The up migration creates `users` with a generated identity primary key, nonblank unique `clerk_user_id`, and `created_at timestamptz`. The down migration drops only `users`.

- [ ] **Step 2: Add the typed query and sqlc configuration**

```sql
-- name: GetUserByClerkID :one
SELECT id, clerk_user_id, created_at
FROM users
WHERE clerk_user_id = $1;
```

Configure sqlc schema at `db/migrations`, queries at `db/queries`, pgx/v5 output at `internal/postgres/gen`, JSON tags on, and interfaces off.

- [ ] **Step 3: Validate generation**

Run from `apps/api`: `sqlc generate`

Expected: generated Go compiles with `go test ./...`.

- [ ] **Step 4: Commit**

```powershell
git add apps/api/db apps/api/internal/postgres
git commit -m "feat: add PostgreSQL migration toolchain"
```

### Task 3: Next.js migration shell

**Files:**
- Create: `apps/web/package.json`
- Create: `apps/web/package-lock.json`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/next-env.d.ts`
- Create: `apps/web/next.config.ts`
- Create: `apps/web/app/layout.tsx`
- Create: `apps/web/app/page.tsx`
- Create: `apps/web/app/globals.css`
- Create: `apps/web/Dockerfile`
- Create: `apps/web/.dockerignore`

**Interfaces:**
- Consumes: Node.js 22+ locally and Node.js 24 LTS in its image.
- Produces: a production Next.js server on port 3000 and a visible migration-shell page that states the legacy app remains unchanged.

- [ ] **Step 1: Create the minimal App Router shell**

Use only Next.js, React, React DOM, TypeScript, and React/Node types. The root layout sets title `Daybook migration`, imports one CSS file, and the page renders one `<main>` with an `<h1>Daybook migration stack</h1>` and a short readiness message.

- [ ] **Step 2: Install exact dependencies and create the lockfile**

Run: `npm install`

Expected: install succeeds without deprecated-package warnings or vulnerabilities.

- [ ] **Step 3: Build the web app**

Run: `npm run build`

Expected: Next.js production build succeeds.

- [ ] **Step 4: Commit**

```powershell
git add apps/web
git commit -m "feat: add Next.js migration shell"
```

### Task 4: Isolated Compose stack and operator documentation

**Files:**
- Create: `deploy/compose.yaml`
- Create: `deploy/Caddyfile`
- Create: `deploy/.env.example`
- Modify: `README.md`
- Modify: `docs/CODEBASE.md`

**Interfaces:**
- Consumes: API port 8080, web port 3000, migrations under `/migrations`, and Docker health checks.
- Produces: `docker compose --env-file deploy/.env.example -f deploy/compose.yaml up --build`, exposed at `http://127.0.0.1:4318` without touching port 4317.

- [ ] **Step 1: Add Compose services**

Add `db`, `migrate`, `api`, `web`, `proxy`, and opt-in `sqlc` services. Use PostgreSQL 18.6 Alpine, migrate 4.20.1, sqlc 1.31.1, and Caddy 2 Alpine. Gate `migrate` on a healthy database, `api` on successful migration, and `proxy` on healthy API/web. Store PostgreSQL data in a named volume mounted at `/var/lib/postgresql`.

- [ ] **Step 2: Add same-origin routing**

The Caddyfile listens on `:8080`, proxies `/api/*` to `api:8080`, and proxies everything else to `web:3000`.

- [ ] **Step 3: Document commands and boundaries**

Document start, stop, reset-volume, sqlc generation, direct legacy startup, ports, and the fact that Phase 1 contains no migrated product routes or authentication. Update the CODEBASE repository map and start/verify commands without describing proposed behavior as implemented product behavior.

- [ ] **Step 4: Validate Compose and the running stack**

Run: `docker compose --env-file deploy/.env.example -f deploy/compose.yaml config`

Expected: normalized configuration prints with no errors.

Run: `docker compose --env-file deploy/.env.example -f deploy/compose.yaml up --build -d`

Expected: database becomes healthy, migrate exits 0, and API/web/proxy become healthy.

Run: `Invoke-RestMethod http://127.0.0.1:4318/api/health`

Expected: `ok` is `True`.

Run: `Invoke-WebRequest http://127.0.0.1:4318/`

Expected: status 200 and response contains `Daybook migration stack`.

- [ ] **Step 5: Run all verification**

```powershell
npm test
& "$env:TEMP\daybook-go1.27.1\go\bin\go.exe" test ./...
npm --prefix apps/web run build
git diff --check
```

Expected: 55 legacy tests pass, all Go tests pass, Next.js builds, and the diff check is clean.

- [ ] **Step 6: Commit**

```powershell
git add deploy README.md docs/CODEBASE.md
git commit -m "feat: add isolated migration stack"
```
