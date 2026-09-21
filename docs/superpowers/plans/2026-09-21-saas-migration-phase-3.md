# Daybook SaaS Migration Phase 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every existing Daybook product API route from Node/SQLite to Go/PostgreSQL while preserving the unchanged legacy browser contract.

**Architecture:** Extend the existing tenant-owned PostgreSQL schema in the migration plan's fixed route-group order. Keep SQL and transactions in `internal/postgres`, keep pure validation and derived behavior in small feature packages, and register exact compatibility routes in `internal/httpapi`; Caddy and `public/` remain unchanged acceptance boundaries.

**Tech Stack:** Go 1.27.1, PostgreSQL 18.6, pgx v5, sqlc 1.31.1, Node.js 22 legacy contract tests, Docker Compose, unchanged vanilla browser client.

**Spec:** `docs/SAAS_MIGRATION_PLAN.md` (Phase 3 and verification strategy); `server.js`, `journal-db.js`, `public/app.js`, and `test/journal.test.js` are the executable compatibility contract.

## Global Constraints

- Start from merged PR #8 on `main`; Phase 3 branch is `codex/saas-migration-phase-3`.
- Preserve every existing request/response shape, status, error code/message, ordering rule, timestamp format, body limit, and `HEAD`/unknown-route behavior used by `public/app.js`.
- Authenticate every `/api/*` route except `GET /api/health`; reject mutation origins before parsing bodies or touching storage.
- Every owned primary key, lookup, join, update, delete, index, and transaction is tenant scoped by internal `user_id`.
- Use database constraints and existing dependencies before adding Go code; add no new runtime dependency.
- Keep `deploy/.env` ignored and never print or commit its contents.
- Update `docs/CODEBASE.md` in the same task whenever implemented ownership, schema, contract, workflow, or verification facts change.
- Keep `npm test` green until the legacy runtime is retired; do not merge PR #8 or any Phase 3 PR without an explicit user request.
- Each route group stops at its review checkpoint until unit, PostgreSQL, HTTP contract, tenant, ordering, error, and concurrency checks pass.

## Review Focus

- Unicode-only whitespace must remain excluded from activity and Memories exactly as the Node SQL trim expression does.
- Thought-type uniqueness and ordering must retain SQLite `NOCASE`'s ASCII-only folding, including distinct non-ASCII names.
- PostgreSQL timestamps must serialize as canonical UTC strings with exactly milliseconds (`YYYY-MM-DDTHH:mm:ss.sssZ`).
- `GET` routes must not accidentally make `HEAD` successful through Go `ServeMux`'s implicit `GET` handling.
- Restore must validate completely before mutation, replace only the authenticated tenant in one transaction, remap thought-type IDs, and leave prior data intact on every error.

---

### Task 1: Daily entries, month activity, onboarding status, and streak

**Files:**
- Create: `apps/api/db/migrations/000003_create_daily_entries.up.sql`
- Create: `apps/api/db/migrations/000003_create_daily_entries.down.sql`
- Create: `apps/api/db/queries/journal.sql`
- Regenerate: `apps/api/internal/postgres/gen/`
- Create: `apps/api/internal/daily/daily.go`
- Create: `apps/api/internal/daily/daily_test.go`
- Create: `apps/api/internal/postgres/journal.go`
- Create: `apps/api/internal/postgres/journal_test.go`
- Create: `apps/api/internal/httpapi/journal_routes.go`
- Create: `apps/api/internal/httpapi/journal_routes_test.go`
- Modify: `apps/api/internal/httpapi/handler.go`
- Modify: `apps/api/cmd/api/main.go`
- Modify: `docs/CODEBASE.md`

**Interfaces:**
- Consumes: authenticated internal user ID, `Options.Now() time.Time`, `Options.Today() string`, normal 2 MiB JSON-object parsing, and `postgres.Store`.
- Produces: `daily.DailyEntry`, `daily.Streak`, `GetDailyEntry`, `SaveDailyEntry`, `HasJournalEntries`, `ListJournalMonth`, and `GetStreak`; routes `GET /api/journal/status`, `GET/PUT /api/journal/{date}`, `GET /api/journal/month/{month}`, and `GET /api/journal/streak`.

- [ ] **Step 1: Add failing pure-contract tests**

Create table tests in `internal/daily/daily_test.go` for real Gregorian dates, invalid dates such as `2026-02-30`, valid/invalid `YYYY-MM`, content extraction, and streaks ending today, yesterday, or not at all. Pin the public error contract:

```go
func TestStreak(t *testing.T) {
	tests := []struct {
		name, today string
		dates       []string
		want        Streak
	}{
		{"today", "2026-09-03", []string{"2026-09-03", "2026-09-02", "2026-09-01"}, Streak{Count: 3, EndsOn: ptr("2026-09-03")}},
		{"yesterday", "2026-09-03", []string{"2026-09-02", "2026-09-01"}, Streak{Count: 2, EndsOn: ptr("2026-09-02")}},
		{"old gap", "2026-09-04", []string{"2026-09-02", "2026-09-01"}, Streak{}},
	}
	for _, test := range tests { t.Run(test.name, func(t *testing.T) {
		if got := CalculateStreak(test.dates, test.today); !reflect.DeepEqual(got, test.want) { t.Fatalf("got %#v, want %#v", got, test.want) }
	}) }
}
```

- [ ] **Step 2: Verify RED**

Run: `go -C apps/api test ./internal/daily`

Expected: FAIL because the package and functions do not exist.

- [ ] **Step 3: Create the tenant-owned journal schema**

Use native PostgreSQL `date` and `timestamptz`; the composite key is the concurrency control for one entry per user/date:

```sql
CREATE TABLE daily_entries (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date date NOT NULL,
    content text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, date)
);
```

The down migration contains only `DROP TABLE daily_entries;`.

- [ ] **Step 4: Add sqlc queries and regenerate**

`journal.sql` must use an atomic upsert that never changes `created_at`, ascending month dates, and descending streak candidates. Define the compatibility trim character set once in each activity query as:

```sql
btrim(content, E'\t\n\v\f\r ' || chr(160) || chr(5760) || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196) || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202) || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)) <> ''
```

Required query names: `GetDailyEntry`, `SaveDailyEntry`, `HasJournalEntries`, `ListJournalMonth`, and `ListStreakEntries`.

Run: `docker compose --env-file deploy/.env.example -f deploy/compose.yaml --profile tools run --rm sqlc`

- [ ] **Step 5: Implement the minimum daily package and store methods**

Use `time.Parse(time.DateOnly, value)` plus a format round-trip for validation. Keep the models in `internal/daily` so both storage and HTTP reuse them without an import cycle:

```go
type DailyEntry struct {
	Date      string  `json:"date"`
	Content   string  `json:"content"`
	CreatedAt *string `json:"createdAt"`
	UpdatedAt *string `json:"updatedAt"`
}

type Streak struct {
	Count  int     `json:"count"`
	EndsOn *string `json:"endsOn"`
}
```

Format stored timestamps with `time.UTC` and `2006-01-02T15:04:05.000Z`. A missing daily row returns the requested date, empty content, and null timestamps.

- [ ] **Step 6: Add failing PostgreSQL integration tests**

Using the existing `DAYBOOK_TEST_DATABASE_URL` helper, prove:

- two users may save the same date without reading each other;
- an update preserves the first `createdAt` and changes `updatedAt`;
- eight concurrent saves create exactly one `(user_id, date)` row;
- month activity is ascending and excludes ASCII plus the full documented Unicode whitespace set;
- future entries do not extend a streak calculated for an earlier `today`.

Run the migration first, then run:

```powershell
docker compose --env-file deploy/.env.example -f deploy/compose.yaml up -d db migrate
docker run --rm --network daybook-migration_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./internal/postgres
```

Expected before store implementation: FAIL on missing methods. Expected after implementation: PASS.

- [ ] **Step 7: Add failing HTTP contract tests**

Use a minimal in-memory fake and injected `Now`/`Today`. Copy the observable cases from `test/journal.test.js` lines 1482–1527: blank status, save/load, month list, streak, invalid calendar date, non-string content, invalid content type/JSON, 2 MiB limit, storage error hiding, tenant ID propagation, and explicit `HEAD` returning authenticated JSON `404`.

Expected envelopes include:

```json
{"error":{"code":"invalid_entry","message":"Content must be text."}}
{"error":{"code":"invalid_date","message":"Date must be a real YYYY-MM-DD value."}}
```

- [ ] **Step 8: Register the routes and verify GREEN**

Register static `/status`, `/streak`, and `/month/{month}` patterns before the date handler. Parse the JSON body with `readJSONObject`; require `content` to decode as a string but ignore unrelated keys, matching Node destructuring. Add explicit `HEAD` patterns so Go does not inherit each `GET` handler.

Run: `go -C apps/api test ./internal/daily ./internal/httpapi`

- [ ] **Step 9: Synchronize documentation and run checkpoint 1**

Update `docs/CODEBASE.md` to mark daily entries, month activity, onboarding status, and streak as Go/PostgreSQL-owned in the migration stack. Then run:

```powershell
npm test
docker run --rm -v "${PWD}/apps/api:/src" -w /src golang:1.27.1-alpine go test ./...
git diff --check
```

Review the complete Task 1 diff before continuing. Commit only after the checkpoint passes:

```powershell
git add apps/api docs/CODEBASE.md
git commit -m "feat: migrate journal routes to Go"
```

---

### Task 2: Thought types and thoughts

**Files:**
- Create: `apps/api/db/migrations/000004_create_thoughts.up.sql`
- Create: `apps/api/db/migrations/000004_create_thoughts.down.sql`
- Create: `apps/api/db/queries/thoughts.sql`
- Regenerate: `apps/api/internal/postgres/gen/`
- Create: `apps/api/internal/thoughts/thoughts.go`
- Create: `apps/api/internal/thoughts/thoughts_test.go`
- Create: `apps/api/internal/postgres/thoughts.go`
- Create: `apps/api/internal/postgres/thoughts_test.go`
- Create: `apps/api/internal/httpapi/thought_routes.go`
- Create: `apps/api/internal/httpapi/thought_routes_test.go`
- Modify: `apps/api/internal/httpapi/handler.go`
- Modify: `docs/CODEBASE.md`

**Interfaces:**
- Consumes: internal user ID, canonical current UTC time, literal search query, optional owned type ID, normal JSON parsing.
- Produces: `thoughts.ThoughtType`, `thoughts.Thought`, type CRUD methods, thought CRUD/search methods, and the existing `/api/thought-types` plus `/api/thoughts` route families.

- [ ] **Step 1: Write failing validation tests**

Pin trimmed 1–50 character type names, nullable titles up to 200 characters, required string content, positive IDs, literal `%_\` search escaping, and optional type ownership. The parser must accept only JSON-compatible numbers that are positive integers.

```go
func TestASCIIKey(t *testing.T) {
	if got := ASCIIKey("Work À"); got != "work À" { t.Fatalf("ASCIIKey = %q", got) }
}
```

Run: `go -C apps/api test ./internal/thoughts`

Expected: FAIL because the package does not exist.

- [ ] **Step 2: Create thought tables with tenant-safe references**

```sql
CREATE TABLE thought_types (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 50),
    UNIQUE (user_id, id)
);
CREATE UNIQUE INDEX thought_types_user_ascii_name_unique
    ON thought_types (user_id, (translate(name, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') COLLATE "C"));

CREATE TABLE thoughts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type_id bigint,
    title text CHECK (title IS NULL OR char_length(title) <= 200),
    content text NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    FOREIGN KEY (user_id, type_id) REFERENCES thought_types(user_id, id) ON DELETE SET NULL (type_id)
);
CREATE INDEX thoughts_user_type_updated ON thoughts(user_id, type_id, updated_at DESC, id DESC);
CREATE INDEX thoughts_user_created ON thoughts(user_id, created_at DESC, id DESC);
```

The down migration drops `thoughts` before `thought_types`.

- [ ] **Step 3: Add exact sqlc queries and regenerate**

Required names: `ListThoughtTypes`, `GetThoughtType`, `CreateThoughtType`, `RenameThoughtType`, `DeleteThoughtType`, `TypeExists`, `GetThought`, `CreateThought`, `UpdateThought`, `DeleteThought`, `SearchThoughts`, and `SearchThoughtsByType`. All reads and writes include `user_id`; joins match both `type_id` and `user_id`; type lists order by the ASCII-folded expression with `COLLATE "C"`, then ID; searches order by `updated_at DESC, id DESC`.

Use `LIKE ... ESCAPE '\'` against `lower(coalesce(title,''))` and `lower(content)` after escaping backslash, percent, and underscore in Go.

Run the existing sqlc Compose command.

- [ ] **Step 4: Implement pure validation and store mapping**

Expose exact JSON models from `internal/thoughts` so validation, storage, and HTTP share one representation:

```go
type ThoughtType struct { ID int64 `json:"id"`; Name string `json:"name"` }
type Thought struct {
	ID int64 `json:"id"`; TypeID *int64 `json:"typeId"`; TypeName string `json:"typeName"`
	Title *string `json:"title"`; Content string `json:"content"`
	CreatedAt string `json:"createdAt"`; UpdatedAt string `json:"updatedAt"`
}
```

Map PostgreSQL unique violation `23505` on `thought_types_user_ascii_name_unique` to a typed duplicate error; map zero affected owned updates/deletes to a typed not-found error. Do not add a repository abstraction beyond methods on the existing `postgres.Store`.

- [ ] **Step 5: Add PostgreSQL integration tests and verify RED/GREEN**

Prove ASCII-case duplicates conflict, non-ASCII case variants remain distinct, list ordering is ASCII-folded name then ID, deleting a type nulls only the owned thought's type, foreign type assignment fails, literal search works, result order is stable, tenant reads/updates/deletes are isolated, and two concurrent creates of `Work`/`work` produce one row plus one duplicate error.

Run the Task 1 PostgreSQL container command for `./internal/postgres`.

- [ ] **Step 6: Add HTTP contract tests and handlers**

Port the cases at `test/journal.test.js` lines 1552–1643. Cover `201` creates, `200` lists/gets/updates, `204` deletes, `404` for foreign/missing owned records, `409 duplicate_type`, invalid `typeId`, long/null titles, omitted `typeId`/`title`, wrong methods and `HEAD`, body errors, and exact ordering.

Register:

```text
GET/POST   /api/thought-types
PUT/DELETE /api/thought-types/{id}
GET/POST   /api/thoughts
GET/PUT/DELETE /api/thoughts/{id}
```

Keep Node's query behavior: missing or empty `typeId` means no filter; a present non-positive/non-integer/unowned value returns `400 invalid_input` with `Invalid thought type.`.

- [ ] **Step 7: Synchronize documentation and run checkpoint 2**

Update the PostgreSQL schema, route ownership, ordering, ASCII uniqueness, and type-deletion behavior in `docs/CODEBASE.md`. Run `npm test`, all Go tests including PostgreSQL, and `git diff --check`. Review the complete Task 2 diff, then commit:

```powershell
git add apps/api docs/CODEBASE.md
git commit -m "feat: migrate thought routes to Go"
```

---

### Task 3: Wishlist

**Files:**
- Create: `apps/api/db/migrations/000005_create_wishlist.up.sql`
- Create: `apps/api/db/migrations/000005_create_wishlist.down.sql`
- Create: `apps/api/db/queries/wishlist.sql`
- Regenerate: `apps/api/internal/postgres/gen/`
- Create: `apps/api/internal/wishlist/wishlist.go`
- Create: `apps/api/internal/wishlist/wishlist_test.go`
- Create: `apps/api/internal/postgres/wishlist.go`
- Create: `apps/api/internal/postgres/wishlist_test.go`
- Create: `apps/api/internal/httpapi/wishlist_routes.go`
- Create: `apps/api/internal/httpapi/wishlist_routes_test.go`
- Modify: `apps/api/internal/httpapi/handler.go`
- Modify: `docs/CODEBASE.md`

**Interfaces:**
- Consumes: internal user ID, current UTC time for created/updated values, compatibility local date for list state, and existing JSON/origin middleware.
- Produces: `wishlist.WishlistItem`, validated create/update input, store CRUD methods, derived state, and `GET/POST /api/wishlist` plus `PUT/DELETE /api/wishlist/{id}`.

- [ ] **Step 1: Write failing wishlist tests**

Pin title trimming and length 1–200, notes string default `""`, category default `Uncategorized` and length 1–50 after trim, integer progress 0–100, required real start/end dates, inclusive ranges, canonical nullable completion/drop timestamps, mutual exclusion, and state priority `complete`, `dropped`, `upcoming`, `active`, `overdue`.

Run: `go -C apps/api test ./internal/wishlist`

- [ ] **Step 2: Create the constrained wishlist schema**

```sql
CREATE TABLE wishlist_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
    notes text NOT NULL DEFAULT '',
    timeframe text NOT NULL DEFAULT 'custom' CHECK (timeframe = 'custom'),
    category text NOT NULL DEFAULT 'Uncategorized' CHECK (char_length(btrim(category)) BETWEEN 1 AND 50),
    progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    starts_on date NOT NULL,
    ends_on date NOT NULL CHECK (ends_on >= starts_on),
    completed_at timestamptz,
    dropped_at timestamptz,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    CHECK (completed_at IS NULL OR dropped_at IS NULL)
);
CREATE INDEX wishlist_user_dates ON wishlist_items(user_id, starts_on, ends_on, id);
```

The down migration contains only `DROP TABLE wishlist_items;`.

- [ ] **Step 3: Add CRUD sqlc queries and regenerate**

Required names: `GetWishlistItem`, `CreateWishlistItem`, `UpdateWishlistItem`, `DeleteWishlistItem`, and `ListWishlistItems`. Keep list order `starts_on, ends_on, id`. Every mutation returns or checks the tenant-owned row.

- [ ] **Step 4: Implement validation, state, and store methods**

```go
type WishlistItem struct {
	ID int64 `json:"id"`; Title string `json:"title"`; Notes string `json:"notes"`
	Category string `json:"category"`; Progress int32 `json:"progress"`
	StartsOn string `json:"startsOn"`; EndsOn string `json:"endsOn"`
	CompletedAt *string `json:"completedAt"`; DroppedAt *string `json:"droppedAt"`
	CreatedAt string `json:"createdAt"`; UpdatedAt string `json:"updatedAt"`; State string `json:"state"`
}
```

Create/update responses derive state from the UTC date of `Now`, matching Node's `toISOString().slice(0,10)` behavior; list responses use injected compatibility-local `Today`.

- [ ] **Step 5: Add PostgreSQL integration tests**

Cover tenant isolation, stable list ordering, default category/progress, all state priorities, invalid ranges, the completion/drop constraint, canonical output timestamps, foreign update/delete as not found, and concurrent update/delete behavior without cross-tenant effects.

- [ ] **Step 6: Add HTTP contract tests and handlers**

Port `test/journal.test.js` lines 693–704 and 768–904. Pin exact `400 invalid_input`, `400 invalid_date_range`, `404`, `201`, `200`, and `204` responses; omitted optional fields; noncanonical timestamps; reticking with a fresh achieved timestamp; origin/body-limit precedence; and explicit `HEAD` rejection.

- [ ] **Step 7: Synchronize documentation and run checkpoint 3**

Update `docs/CODEBASE.md`, then run `npm test`, all Go tests including PostgreSQL, and `git diff --check`. Review the complete Task 3 diff, then commit:

```powershell
git add apps/api docs/CODEBASE.md
git commit -m "feat: migrate wishlist routes to Go"
```

---

### Task 4: Dashboard, global search, and Memories read models

**Files:**
- Create: `apps/api/db/queries/read_models.sql`
- Regenerate: `apps/api/internal/postgres/gen/`
- Create: `apps/api/internal/readmodels/readmodels.go`
- Create: `apps/api/internal/readmodels/readmodels_test.go`
- Create: `apps/api/internal/postgres/read_models.go`
- Create: `apps/api/internal/postgres/read_models_test.go`
- Create: `apps/api/internal/httpapi/read_model_routes.go`
- Create: `apps/api/internal/httpapi/read_model_routes_test.go`
- Modify: `apps/api/internal/httpapi/handler.go`
- Modify: `docs/CODEBASE.md`

**Interfaces:**
- Consumes: already-migrated journal/thought/wishlist/settings rows, compatibility `Today`, IANA time zone, and optional opaque Memories cursor.
- Produces: exact dashboard object, grouped global-search object, and `{items,nextCursor}` Memories page; routes `GET /api/dashboard`, `GET /api/search`, and `GET /api/memories`.

- [ ] **Step 1: Write failing pure read-model tests**

Test month elapsed-day math across past/current/future months, Unicode-aware word counts via `strings.Fields`, completion rounding via `math.Round`, literal query escaping, query trim/length 1–200, excerpt whitespace collapse and 320-character ellipsis, IANA time-zone validation with `time.LoadLocation`, cursor base64url validation and time-zone binding, and merge order:

```text
occurredOn descending
same day: journal before thought
same-day thoughts: createdAt descending, then id descending
page size: 20
```

The cursor JSON is exactly `{"v":1,"timeZone":"...","journalBefore":...,"thoughtBefore":...}` before raw base64url encoding.

- [ ] **Step 2: Add read queries and regenerate**

Required query names:

```text
ListDashboardEntries
ListRecentThoughts
ListDashboardWishlist
SearchJournal
SearchAllThoughts
SearchWishlist
ListFirstMemoryEntries
ListNextMemoryEntries
ListFirstMemoryThoughts
ListNextMemoryThoughts
```

All search groups cap at 10 and order exactly as Node: journal `updated_at DESC, date DESC`; thoughts/wishlist `updated_at DESC, id DESC`. Escape `\`, `%`, and `_` before adding `%` wildcards. Memories queries fetch 21 rows and use the complete compatibility whitespace trim expression from Task 1.

- [ ] **Step 3: Implement store read methods and pure aggregation**

Keep SQL responsible for tenant filtering, limits, and stable raw ordering. Keep dashboard arithmetic, wishlist state counts, excerpt formatting, time-zone date conversion, merge ordering, and cursor encoding in `internal/readmodels`; do not add a cache or materialized view.

- [ ] **Step 4: Add PostgreSQL integration tests**

Port the behavior at `test/journal.test.js` lines 424–496 and 1362–1450. Cover two-tenant pagination, cursor continuation without duplicates, time-zone changes invalidating cursors, tab/newline/full Unicode whitespace exclusion, three-item recent-thought tie-breaking, literal `%_\` search, 10-item group caps, and wishlist summary state counts.

- [ ] **Step 5: Add HTTP contract tests and handlers**

Pin exact errors:

```json
{"error":{"code":"invalid_input","message":"Invalid search."}}
{"error":{"code":"invalid_input","message":"Invalid time zone."}}
{"error":{"code":"invalid_input","message":"Invalid memories cursor."}}
```

Also cover missing/invalid month, missing time zone, blank/201-character search, response ordering/shapes, storage error hiding, `HEAD`, and tenant ID propagation.

- [ ] **Step 6: Synchronize documentation and run checkpoint 4**

Update `docs/CODEBASE.md`, run `npm test`, all Go tests including PostgreSQL, and `git diff --check`. Review the complete Task 4 diff, then commit:

```powershell
git add apps/api docs/CODEBASE.md
git commit -m "feat: migrate Daybook read models to Go"
```

---

### Task 5: Backup, export, and atomic tenant restore

**Files:**
- Create: `apps/api/db/queries/backup.sql`
- Regenerate: `apps/api/internal/postgres/gen/`
- Create: `apps/api/internal/backup/backup.go`
- Create: `apps/api/internal/backup/backup_test.go`
- Create: `apps/api/internal/postgres/backup.go`
- Create: `apps/api/internal/postgres/backup_test.go`
- Create: `apps/api/internal/httpapi/backup_routes.go`
- Create: `apps/api/internal/httpapi/backup_routes_test.go`
- Modify: `apps/api/internal/httpapi/response.go`
- Modify: `apps/api/internal/httpapi/handler.go`
- Modify: `docs/CODEBASE.md`

**Interfaces:**
- Consumes: authenticated user ID, schema-version 1–4 backup JSON object up to 50 MiB, injected `Now` and `Today`, and a PostgreSQL transaction starter.
- Produces: schema-version 4 export, indented download response/header, strict backup validation, atomic tenant replacement, and the four-record-count restore response.

- [ ] **Step 1: Write failing backup validation tests**

Port every malformed-shape case at `test/journal.test.js` lines 1707–1845. Require exact top-level and record key sets; canonical dates/timestamps; positive unique IDs; valid type references; text/title/category/progress limits; ASCII-only type-name duplicate detection; versions 1–4 with legacy defaults; and future birth-date rejection.

Define the transport model beside the transaction code in `internal/postgres/backup.go`; `internal/backup` validates raw JSON into this model but `internal/postgres` does not import the validator, avoiding a package cycle:

```go
type BackupDocument struct {
	SchemaVersion int `json:"schemaVersion"`; ExportedAt string `json:"exportedAt"`
	Settings Settings `json:"settings"`
	DailyEntries []BackupDailyEntry `json:"dailyEntries"`; ThoughtTypes []BackupThoughtType `json:"thoughtTypes"`
	Thoughts []BackupThought `json:"thoughts"`; WishlistItems []BackupWishlistItem `json:"wishlistItems"`
}
```

Use pointer/raw-message fields during parsing so omitted, explicit null, wrong-type, and extra-key cases remain distinguishable.

- [ ] **Step 2: Add export/restore sqlc queries and regenerate**

Export queries order daily entries by date and other records by ID. Restore queries clear in dependency order (`thoughts`, `wishlist_items`, `thought_types`, `daily_entries`), insert validated records, remap old type IDs to newly generated IDs, and update settings. Every query includes `user_id`.

- [ ] **Step 3: Implement one PostgreSQL transaction for replacement**

Extend `postgres.Store` only with a private `Begin(context.Context) (pgx.Tx, error)` capability detected from its existing `gen.DBTX`; both `*pgxpool.Pool` and `pgx.Tx` provide it. Validate the entire document before `Begin`; inside the transaction lock the authenticated `users` row with `SELECT id FROM users WHERE id = $1 FOR UPDATE`, clear and insert only that user's rows, update settings, and commit once. Roll back on any error. Do not create a history table or filesystem snapshot in Phase 3; PostgreSQL transaction rollback supplies failure atomicity, while operational point-in-time recovery remains deployment work.

- [ ] **Step 4: Add PostgreSQL integration tests**

Prove export/restore round-trip, type-ID remapping, canonical timestamp output, older-version defaults, invalid input leaving prior rows unchanged, SQL failure rollback, two-tenant isolation, stable export ordering, and serialized concurrent restores for the same user: both calls complete, and the final state equals one whole input document rather than a mixture.

- [ ] **Step 5: Add HTTP contract tests and handlers**

Register `GET /api/backup` and `POST /api/restore`. The download must return status `200`, `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, two-space-indented JSON ending in a newline, and:

```text
Content-Disposition: attachment; filename="daybook-YYYY-MM-DD.json"
```

Restore returns exactly:

```json
{"dailyEntries":1,"thoughtTypes":2,"thoughts":3,"wishlistItems":4}
```

Use the existing 2 MiB limit for ordinary routes and 50 MiB only for restore. Pin `invalid_content_type`, `invalid_json`, `request_too_large`, `invalid_backup`, origin precedence, storage error hiding, and `HEAD` behavior.

- [ ] **Step 6: Synchronize documentation and run checkpoint 5**

Update `docs/CODEBASE.md` to distinguish SQLite's pre-restore file copy from PostgreSQL's validated single-tenant transaction. Run `npm test`, all Go tests including PostgreSQL, and `git diff --check`. Review the complete Task 5 diff, then commit:

```powershell
git add apps/api docs/CODEBASE.md
git commit -m "feat: migrate backup and restore to Go"
```

---

### Task 6: Legacy-browser acceptance, operator docs, and full Phase 3 gate

**Files:**
- Modify: `README.md`
- Modify: `docs/CODEBASE.md`
- Modify: `apps/web/app/page.tsx`
- Modify only if the acceptance harness requires it: `deploy/Caddyfile`
- Modify only if the acceptance harness requires it: `deploy/compose.yaml`

**Interfaces:**
- Consumes: unchanged `public/` browser, Phase 3 Go API, PostgreSQL schema, ignored live Clerk configuration, and the existing port `4318` proxy.
- Produces: all legacy product flows working through `/legacy/` without browser contract changes, accurate operator documentation, and complete static/live verification evidence.

- [ ] **Step 1: Verify no browser product code changed**

Run:

```powershell
git diff origin/main -- public/app.js public/index.html public/styles.css
```

Expected: no product-contract change. If a harness/proxy change is required, keep it outside `public/`.

- [ ] **Step 2: Update the readiness page and operator documentation**

Change the Next.js readiness copy so it no longer claims the active migrated acceptance path is on port 4317. Rename the README section to Phase 3, document that all existing product APIs are now Go/PostgreSQL-owned at `http://127.0.0.1:4318/legacy/`, retain port 4317 as the rollback/reference Node app, and remove the expected thought-type `404` note.

- [ ] **Step 3: Run static gates**

```powershell
npm test
docker run --rm -v "${PWD}/apps/api:/src" -w /src golang:1.27.1-alpine go test ./...
npm --prefix apps/web run build
docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
docker run --rm -v "${PWD}/deploy:/etc/caddy:ro" caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile
git diff --check
```

- [ ] **Step 4: Run PostgreSQL gates from a fresh database**

Use a disposable Compose project name so the existing live volume is not deleted or reused:

```powershell
docker compose -p daybook-phase3-test --env-file deploy/.env.example -f deploy/compose.yaml up -d db migrate
docker run --rm --network daybook-phase3-test_default -v "${PWD}/apps/api:/src" -w /src -e DAYBOOK_TEST_DATABASE_URL=postgres://daybook:daybook-local@db:5432/daybook?sslmode=disable golang:1.27.1-alpine go test ./...
docker compose -p daybook-phase3-test --env-file deploy/.env.example -f deploy/compose.yaml down -v
```

Before the destructive final line, resolve and verify that the Compose project is exactly `daybook-phase3-test`; it must never target the live `daybook-migration` volume.

- [ ] **Step 5: Run live two-user browser acceptance**

Start the existing stack with the ignored file without printing it:

```powershell
docker compose --env-file deploy/.env -f deploy/compose.yaml up --build -d
```

At `http://127.0.0.1:4318/legacy/`, verify with two Clerk development users:

1. sign-in returns to the preserved hash route without a handshake loop;
2. daily autosave, blank activity exclusion, month markers, and streak persist after reload;
3. thought type create/rename/delete and thought create/update/search/delete work;
4. wishlist create, retick, drop, filters, and delete work;
5. dashboard, literal global search, and Memories pagination/time-zone dates match Node;
6. export downloads valid schema version 4 JSON; invalid restore changes nothing; valid restore affects only the signed-in user;
7. switching to user 2 shows no user 1 data, then switching back preserves user 1 data;
8. signed-out product API requests return `401`.

- [ ] **Step 6: Final documentation and branch review**

Compare the complete diff with `docs/CODEBASE.md`. Remove every obsolete statement that only settings are migrated or other product APIs return `404`. Confirm the Node/SQLite path is still documented as rollback/reference behavior and the Phase 3 PostgreSQL path documents all tables, routes, invariants, and verification commands.

Run:

```powershell
git status --short
git diff --stat origin/main
git diff --check
```

Confirm `deploy/.env` and secrets are absent, then commit:

```powershell
git add README.md docs/CODEBASE.md apps/web/app/page.tsx deploy/Caddyfile deploy/compose.yaml
git commit -m "docs: complete Phase 3 migration operations"
```

Do not create or merge a pull request unless the user explicitly requests it.

## Final branch verification

- [ ] `npm test` passes.
- [ ] All Go unit and PostgreSQL integration tests pass in Go 1.27.1.
- [ ] `npm --prefix apps/web run build` passes.
- [ ] Compose config and Caddy validation pass.
- [ ] A fresh PostgreSQL database migrates from zero through migration 000005.
- [ ] The unchanged legacy browser passes all Phase 3 route-group flows for two live Clerk users.
- [ ] `git diff --check` passes.
- [ ] `git status --short` contains only intended Phase 3 files and never `deploy/.env`.
- [ ] `docs/CODEBASE.md` matches the final code and no longer describes Phase 2 route ownership as current.
- [ ] No Phase 4 data-migration pipeline, Phase 5 Next.js product page, subscription, organization, cache, materialized view, or dual-write behavior was added.
