# Daybook SaaS migration plan

> **History.** This plan describes the move away from SQLite, a Node server and Clerk, which is finished; Clerk itself was later removed.
> It was `docs/SAAS_MIGRATION_PLAN.md`, the name older plans here use for it.
> For the running app, read [the codebase map](../../CODEBASE.md).

Status: planning only. The existing application remains the production reference and is not modified by this document.

Branch: `codex/saas-migration-plan`

## Executive decision

Migrate by replacement behind stable contracts, not by rewriting the application in place:

```text
Today
browser -> Node HTTP server -> better-sqlite3 -> SQLite

Target
browser -> Next.js web app -> Go REST API -> pgx/sqlc -> PostgreSQL
                  |                |
                  +---- Clerk -----+
```

The current `/api/*` payloads, validation rules, tenant boundaries, backup format, visual tokens, keyboard behavior, and autosave guarantees are the compatibility boundary. New code should be added beside the current files and run on separate local ports until a feature passes contract and browser-flow checks. The existing Node app remains the rollback path until final cutover.

There is no current subscription, file upload, object-storage, organization, or multi-journal feature. Do not create those modules yet. The product has one implicit daily journal per user, so a separate `journals` aggregate would add an entity that does not exist. Use an `entries` module for daily entries and add `journals` only if users can own multiple journals later.

## Current system inventory

### Runtime and repository

| Area | Current implementation |
| --- | --- |
| Runtime | Node.js 22+, ECMAScript modules, one process |
| Browser | One static `public/index.html`, one `public/app.js`, one `public/styles.css`; no build step |
| Routing | Browser hash routing; manual HTTP route matching in `server.js` |
| Authentication | Clerk Account Portal, ClerkJS v6 in the browser, `@clerk/backend` on the server |
| Storage | SQLite in ignored `data/journal.db` through synchronous `better-sqlite3` |
| Tenancy | Internal integer user ID mapped from unique Clerk user ID; every owned query is user-scoped |
| Tests | One `node:test`/`assert` suite covering storage, HTTP, browser helpers, markup, auth, migration, and tenant isolation |
| Operations | `.env`, `npm start`, loopback port 4317, Windows browser launch, JSON backup/restore, Discord import command |
| Dependencies | `@clerk/backend` and `better-sqlite3`; browser ClerkJS is loaded remotely; fonts are self-hosted |

Current request flow:

```text
hash route
  -> renderer in public/app.js
  -> fetch /api/*
  -> auth/origin/route chain in server.js
  -> validation and SQL in journal-db.js
  -> SQLite
```

### Pages and browser routes

| Current route | Page and behavior | Data used |
| --- | --- | --- |
| `#/dashboard` and unknown routes | Life-in-weeks display, writing streak, current-month days/words/completion, quick actions, three recent thoughts, wishlist summary | `GET /api/dashboard` |
| `#/journal` | Opens today's daily entry | Journal entry and month APIs |
| `#/journal/YYYY-MM-DD` | Daily editor, month calendar, entry markers, word count, previous-day/today controls, 700 ms autosave, manual save/retry | `GET/PUT /api/journal/:date`, `GET /api/journal/month/:month` |
| `#/memories` | Descending journal/thought timeline grouped by local day with cursor pagination | `GET /api/memories` with browser IANA time zone |
| `#/thoughts` | Searchable/filterable card list; delete action | Thoughts and thought-type APIs |
| `#/thoughts/new` | Autosaving thought editor; first save creates, later saves update | `POST /api/thoughts`, then `PUT /api/thoughts/:id` |
| `#/thoughts/:id` | Autosaving thought editor with optional title/type and delete | Thought and thought-type APIs |
| `#/wishlist` | Status tabs, date-range cards, complete/uncomplete, drop/restore, edit, delete | Wishlist APIs |
| `#/wishlist?new=1` | Opens the new-item dialog | Wishlist APIs |
| `#/wishlist?item=:id` | Focuses a search-selected item | Wishlist APIs |
| `#/settings` | Appearance, accent, birth date, backup export/restore, thought-type management | Settings, backup, restore, and thought-type APIs |
| `#/account` | Clerk profile identity, email, connected providers, sign-out/profile links | Loaded Clerk user; no Daybook endpoint |

Persistent shell behavior includes the sidebar, mobile navigation and backdrop, top bar, current date, account popover, theme toggle, grouped global search, skip link, focus restoration, reduced-motion handling, and an ARIA live status region.

### Implemented features and invariants

- Authentication is mandatory for every `/api/*` path except health; unknown API paths are also authenticated.
- Mutations require an exact same-origin `Origin` header.
- A Clerk user is lazily mapped to an internal user and default settings.
- Each user has at most one daily entry per calendar date.
- Empty journal content may be stored but does not count toward activity, streaks, dashboard totals, or memories.
- Thoughts have optional titles and optional user-owned types. Deleting a type leaves its thoughts uncategorized.
- Wishlist items use custom inclusive date ranges. Derived state priority is complete, dropped, upcoming, active, overdue.
- Search is literal, case-insensitive, tenant-scoped, grouped by journal/thoughts/wishlist, and limited to 10 items per group.
- Memories merge journal entries and thoughts, 20 at a time. Same-day journals precede thoughts; thought ordering is timestamp then ID.
- Appearance supports light, dark, and system modes plus green, blue, plum, terracotta, and gold accents.
- Journal and thought drafts are account-scoped in `sessionStorage`; saves are serialized and failed drafts survive reauthentication.
- Backups use a strict, versioned JSON contract. Restore validates fully, takes a pre-restore SQLite copy, and replaces only the current user's data in one transaction.
- Discord import maps UTC timestamps to `Asia/Taipei`, groups messages by day, and never overwrites a nonblank existing entry.

### Current data model

SQLite `PRAGMA user_version` is 5. Exported backup schema version is 4.

| Table | Ownership/key | Important fields and rules |
| --- | --- | --- |
| `users` | `id`; unique `clerk_user_id` | Lazy creation, `created_at` |
| `daily_entries` | `(user_id, date)` | Text content, immutable creation timestamp, changing update timestamp |
| `thought_types` | `id`, `user_id`; unique name per user with SQLite `NOCASE` | Trimmed name, 1-50 characters |
| `thoughts` | `id`, `user_id` | Optional `type_id`, optional title up to 200 characters, content and timestamps |
| `wishlist_items` | `id`, `user_id` | Title, notes, category, progress, inclusive dates, mutually exclusive completed/dropped timestamps; retained `timeframe='custom'` compatibility field |
| `app_settings` | one row per `user_id` | Appearance mode, accent color, optional birth date |

Dates are real `YYYY-MM-DD` calendar values. Timestamps are canonical UTC ISO strings with milliseconds. User-provided text is validated at the storage boundary. The schema and all owned reads/writes are tenant-aware.

### Current HTTP surface

| Module | Methods and paths |
| --- | --- |
| Public/auth | `GET /api/health`, `GET /auth/config.js` |
| Settings/dashboard | `GET/PUT /api/settings`, `GET /api/dashboard?month=` |
| Journal | `GET/PUT /api/journal/:date`, `GET /api/journal/month/:month`, `GET /api/journal/streak` |
| Memories/search | `GET /api/memories?timeZone=&cursor=`, `GET /api/search?q=` |
| Thought types | `GET/POST /api/thought-types`, `PUT/DELETE /api/thought-types/:id` |
| Thoughts | `GET/POST /api/thoughts`, `GET/PUT/DELETE /api/thoughts/:id` |
| Wishlist | `GET/POST /api/wishlist`, `PUT/DELETE /api/wishlist/:id` |
| Data transfer | `GET /api/backup`, `POST /api/restore` |

Writes require a JSON object and `Content-Type: application/json`. Normal bodies are limited to 2 MiB and restore to 50 MiB. Expected validation errors are 400, missing owned records 404, duplicate thought types 409, oversized bodies 413, and unexpected storage failures a generic 500.

### Reusable and duplicated UI

Reusable behavior worth preserving as components or hooks:

- app shell, primary navigation, top bar, account popover, theme toggle, global search, and live status;
- `element()` safe DOM construction pattern: current user content is assigned as text, never injected as HTML;
- one autosave state machine shared by journal and thought editors;
- one confirmation-dialog pattern with focus restoration;
- shared card, button, form, focus, color-token, typography, and responsive CSS;
- self-hosted Newsreader and Plus Jakarta Sans fonts;
- native date/month inputs, dialogs, popover, and form semantics;
- browser helpers for dates, calendar cells, thought labels, backup preview, and life weeks.

Duplication or concentration to remove only as each feature moves:

- every page manually creates its heading, intro, loading/error state, controls, and cards in `public/app.js`;
- API calls and request payloads are handwritten at each call site without shared response types;
- wishlist full-update payload construction appears in the dialog and quick actions;
- settings cards and option groups repeat layout and save/rollback wiring;
- `public/styles.css` contains original component rules followed by redesign overrides for the shell, dashboard, journal, and cards;
- `server.js` is one ordered route chain containing auth, transport parsing, and error translation;
- `journal-db.js` combines migrations, validation, domain rules, queries, backups, and transactions in one closure;
- cross-feature dashboard, search, and memories queries reach multiple tables directly.

Do not extract abstractions in the legacy app solely to make it look like React or Go. Remove duplication when the corresponding feature is migrated, where the framework already provides the component or package boundary.

## Target architecture

### Deployment shape

```text
                        Clerk
                       /     \
browser -> edge/same origin
             |       \
             |        +-> Go API (/api/*) -> PostgreSQL
             +-> Next.js pages/assets
```

Keep browser and API on one public origin. This preserves same-origin mutation protection, avoids a new CORS surface, and lets an edge proxy or platform router send `/api/*` to Go and everything else to Next.js. Clerk remains the identity provider; Daybook keeps its internal user ID and tenant-scoped data model.

### Proposed repository structure

Add the new applications beside the untouched legacy files:

```text
apps/
  web/
    app/
      (authenticated)/
        dashboard/page.tsx
        journal/page.tsx
        journal/[date]/page.tsx
        memories/page.tsx
        thoughts/page.tsx
        thoughts/new/page.tsx
        thoughts/[id]/page.tsx
        wishlist/page.tsx
        settings/page.tsx
        account/page.tsx
        layout.tsx
    components/
      app-shell.tsx
      confirm-dialog.tsx
      status-region.tsx
    features/
      entries/
      thoughts/
      wishlist/
      settings/
    lib/
      api.ts
      auth.ts
      dates.ts
    styles/
      globals.css
    public/fonts/
    package.json
  api/
    cmd/api/main.go
    cmd/import-daybook/main.go
    internal/
      auth/
      users/
      entries/
      thoughts/
      wishlist/
      settings/
      readmodel/
      backup/
      httpapi/
      postgres/
    db/
      migrations/
      queries/
      sqlc.yaml
    go.mod
deploy/
  compose.yaml
  proxy configuration
scripts/
  export-sqlite-migration.mjs
public/                 # current app, unchanged until cutover
server.js               # current app, unchanged until cutover
journal-db.js           # current app, unchanged until cutover
```

Do not move legacy files at the start. That creates noisy diffs and weakens rollback without delivering product value.

### Go modular monolith

Use one deployable Go API. Each domain package owns its HTTP handler, service rules, repository queries, and DTO mapping:

```text
request -> httpapi middleware -> module handler -> module service -> concrete pgx/sqlc repository
```

| Package | Owns |
| --- | --- |
| `auth` | Clerk verification, authenticated principal, exact-origin mutation middleware |
| `users` | Clerk-ID-to-internal-user resolution and default-row creation |
| `entries` | Daily entry validation/upsert, month activity, streak rules |
| `thoughts` | Thoughts, thought types, type ownership, literal search, uncategorization |
| `wishlist` | Item validation, date ranges, terminal status rules, derived state |
| `settings` | Appearance, accent, birth date |
| `readmodel` | Cross-feature dashboard, global search, and memories queries only |
| `backup` | Backup v1-v4 validation/export/restore and restore safety |
| `httpapi` | Route registration, JSON limits, error envelope, security headers, health |
| `postgres` | Pool/configuration, transactions, generated sqlc code |

Use concrete types first. Do not add an interface for every service or repository; introduce an interface only where a test or alternate implementation needs the seam. Use Go's standard `net/http` router patterns unless a demonstrated route requirement needs another router.

### PostgreSQL and sqlc

Use SQL migrations as the schema authority, `pgx` for connections and transactions, and `sqlc` for typed queries. Run migrations as a separate deployment/local Compose step before starting the API; do not have every API replica race to migrate at startup.

Initial PostgreSQL tables mirror the current model:

- `users`
- `daily_entries`
- `thought_types`
- `thoughts`
- `wishlist_items`
- `app_settings`

Preserve current IDs during data migration so thought references, backup round trips, and cursor tie-breakers remain stable. Use PostgreSQL `date` for calendar dates and `timestamptz` for instants. Keep UTC at the API boundary.

Compatibility details that need explicit schema/query tests:

- `daily_entries` remains unique on `(user_id, entry_date)`;
- every owned lookup/update/delete includes `user_id`;
- thought-type uniqueness must reproduce SQLite's ASCII-style `NOCASE` behavior instead of accidentally collapsing additional Unicode names;
- literal search must escape `%`, `_`, and `\\` and preserve current result limits/order;
- nullable thought types remain `ON DELETE SET NULL` without permitting cross-user type assignment;
- completed and dropped timestamps remain mutually exclusive;
- wishlist date ranges remain inclusive;
- backup version and database migration versions remain separate concepts.

### Next.js frontend

Use the App Router and TypeScript. Start by porting the current shell and CSS tokens, not redesigning them. Use `next/font/local` or equivalent local font loading for the existing font files.

Use server rendering for the stable shell where useful, but keep interactive feature surfaces as focused client components: global search, theme settings, journal autosave, thought autosave, wishlist dialogs/actions, and mobile navigation. Preserve existing `sessionStorage` draft key names so a failed draft can survive the frontend cutover.

The first component boundaries should come directly from current repetition:

- `AppShell`, `PrimaryNav`, `TopBar`, `AccountMenu`, `GlobalSearch`;
- `PageHeading`, `Card`, `StatusRegion`, `ConfirmDialog`;
- `useAutosave` implementing the current serialized-save state machine;
- feature-local components under entries, thoughts, wishlist, and settings.

Do not introduce a global state library initially. Clerk state, Next routing, component state, URL search parameters, and a small typed API client cover the current behavior.

### API compatibility policy

Keep the existing endpoint paths and JSON shapes during migration. This lets the current browser app verify the Go API before the Next.js frontend becomes a dependency. Add `/api/v1` only when a real breaking contract is required; versioning every unchanged route now would double the migration surface.

Capture representative request/response/error fixtures from the Node implementation and run them against both servers. Compatibility includes status codes, error envelopes, ordering, pagination, size limits, tenant isolation, and not-found behavior—not only happy-path JSON fields.

## Current-to-target feature map

| Current capability | Next.js destination | Go destination | PostgreSQL ownership | Migration note |
| --- | --- | --- | --- | --- |
| Clerk bootstrap/sign-in/account | authenticated layout and account page | `auth`, `users` | `users` | Keep Clerk and current redirect/account behavior |
| Shared shell/theme/mobile nav | authenticated layout/components | settings endpoint only | `app_settings` | Port CSS tokens and accessibility behavior first |
| Daily journal/calendar/autosave | journal pages, entries feature | `entries` | `daily_entries` | Preserve draft keys and serialized writes |
| Streak/month stats | dashboard/journal UI | `entries`, `readmodel` | `daily_entries` | Preserve empty-content and elapsed-day rules |
| Thoughts/types/autosave | thought pages/components | `thoughts` | `thoughts`, `thought_types` | Preserve create-then-update saver behavior |
| Wishlist/date status/actions | wishlist page/components | `wishlist` | `wishlist_items` | Keep hidden category/progress fields in the contract |
| Dashboard | dashboard page | `readmodel` | read across existing tables | Keep current ordering and summary rules |
| Global search | shell search component | `readmodel` | read across existing tables | Preserve literal matching and 10-per-group cap |
| Memories timeline | memories page | `readmodel` | entries/thoughts indexes | Keep cursor version/time-zone binding and order |
| Appearance/birth date | settings page/theme provider | `settings` | `app_settings` | Avoid flash and retain optimistic rollback behavior |
| Backup/restore | settings controls | `backup` | all owned tables plus restore snapshot | Retain v1-v4 import compatibility and atomic replacement |
| Discord import | no customer UI | one-off import command | `daily_entries` | Keep `Asia/Taipei`, ordering, and skip rules |

Deferred because no current feature requires them:

- `subscriptions`: add with billing plans and entitlement rules, not before;
- `storage`: add when uploads/attachments exist; JSON backup is data transfer, not object storage;
- `journals`: add when one user can own multiple named journals;
- organizations/teams, collaboration, rich text, and mobile-native clients.

## Migration sequence and gates

### Phase 0 — Baseline and contract freeze

Deliverables:

- keep the existing app on `codex/saas-migration-plan` with no runtime edits;
- record current routes, payloads, schema, invariants, visual tokens, and accessibility behavior;
- retain `npm test` as the legacy regression gate;
- create API contract fixtures for success and error cases without coupling them to implementation internals.

Gate: current `npm test` and `git diff --check` pass before scaffolding begins.

### Phase 1 — Local infrastructure and empty Go service

Add only:

- `deploy/compose.yaml` with PostgreSQL, migration job, Go API, Next.js web, and a same-origin proxy;
- Go configuration, health endpoint, structured logging, graceful shutdown, and PostgreSQL connectivity;
- SQL migration and sqlc generation commands;
- a separate migration-stack port so `npm start` remains usable on 4317.

Gate: Compose starts from an empty volume, migrations are repeatable, health is green, and stopping/restarting preserves data. No product route is switched.

### Phase 2 — Identity, users, settings, and security envelope

Implement Clerk verification, internal user resolution, exact-origin mutation checks, JSON parsing/limits, security headers, error envelopes, and settings. Use the old browser app against the new settings routes in the migration stack.

Gate: auth, handshake/header forwarding as applicable, tenant isolation, settings validation, and current status/error behavior match the Node server.

### Phase 3 — Core vertical slices in Go

Move route groups in this order, with Node-vs-Go contract tests after each group:

1. daily entries, month activity, and streak;
2. thought types and thoughts;
3. wishlist;
4. dashboard, global search, and memories read models;
5. backup/export/restore.

Keep the current frontend as the acceptance client. Do not switch a route group until its tenant, validation, ordering, error, and concurrency tests pass.

Gate: the full legacy browser test suite can target the Go API with only harness/proxy configuration changes, not product-contract rewrites.

### Phase 4 — Rehearsable SQLite-to-PostgreSQL migration

The implemented one-use pipeline has two explicit stages:

1. `node scripts/export-sqlite-migration.mjs <source.db> <output.json>` reads a stopped or copied schema-version-5 SQLite database, verifies integrity and foreign keys around a consistent temporary backup, and atomically publishes a stable-order version-1 migration document without overwriting an existing artifact;
2. `go -C apps/api run ./cmd/import-daybook --input <snapshot.json>` strictly validates that document, requires a clean migration-version-5 PostgreSQL database with all six target tables empty, locks those tables in a fixed order, and imports everything in one transaction.

The importer preserves IDs, ownership, nulls, content, calendar dates, and timestamps; checks canonical readback per-user/per-table counts and SHA-256 hashes plus tenant isolation; resets identity sequences above imported IDs; and commits once. Failed row work rolls back. Sequence changes are nontransactional, so each retry resets them from imported maxima before committing. The migration artifact is distinct from the customer backup contract: it uses format version 1 while customer backups remain schema version 4.

The operator runbook in `README.md` keeps the private artifact under ignored `data/`, uses two independently empty disposable Compose projects, records elapsed time and exact report equality, and discards rehearsal PostgreSQL while retaining the unchanged SQLite database as rollback. No live database is used without explicit authorization.

Do not dual-write SQLite and PostgreSQL. The synchronization and failure modes cost more than a short maintenance cutover for the current application size.

Gate: Node tests, Go tests and importer build, Next.js build, Compose/Caddy validation, dedicated PostgreSQL integration/import tests, the two-user live Clerk smoke, and at least two clean rehearsals from one copied production-like database with matching reports, documented elapsed times, and the rollback procedure. Missing Docker/PostgreSQL/Clerk access or a production-like source leaves the corresponding gate unpassed; it does not create rehearsal evidence.

### Phase 5 — Next.js shell and feature pages

Implemented in user-visible dependency order:

1. authenticated shell, local fonts, visual tokens, theme, mobile navigation, status region, account;
2. dashboard and global search;
3. journal and its autosave/calendar flow;
4. thoughts and their create-then-update autosave flow;
5. wishlist dialogs, tabs, and quick actions;
6. memories;
7. settings, thought types, backup, and restore.

The authenticated Next.js shell and all listed routes now use Clerk for frontend identity and same-origin Go APIs for authorization and data. A strict client-side map redirects supported old hashes (`#/journal/:date` to `/journal/:date`, and so on); the unchanged browser remains at `/legacy/`. Account-scoped session drafts and serialized autosave preserve journal and thought recovery, while Go remains the authoritative store. The Phase 5 Playwright suite uses a schema-version-4 synthetic restore behind a loopback/opt-in guard and prepares desktop/mobile flow checks and route captures. Screenshots, keyboard checks, and visual parity require a signed-in disposable stack and are unpassed without one.

Gate: the locally available static checks pass; critical browser flows and reviewed desktop/mobile parity still require a disposable Clerk/Go/PostgreSQL stack. Phase 4's separate PostgreSQL, two-user Clerk, and rehearsal gates remain unpassed without fresh evidence. The old UI remains runnable as rollback/reference.

### Phase 6 — Cutover and rollback window

1. announce a short write freeze;
2. take a recoverable SQLite/database backup;
3. run the verified data migration and parity report;
4. deploy migrations, Go API, Next.js, and same-origin routing;
5. smoke-test sign-in, two-user isolation, create/edit/search, backup download, and restore validation;
6. retain the old application and SQLite backup read-only for the rollback window;
7. remove legacy runtime files only in a later cleanup change after the rollback window closes.

Rollback: route traffic back to the Node app and original SQLite database. Do not attempt reverse synchronization after accepting writes in PostgreSQL; if rollback after writes is required, export those writes explicitly during the maintenance window.

## Verification strategy

Use the smallest test at the layer that owns the rule:

- Go service tests for validation and state rules;
- SQL integration tests against PostgreSQL for tenancy, ordering, constraints, transactions, and query semantics;
- HTTP contract tests for auth, origin, body limits, statuses, errors, and payloads;
- Next.js component tests only for interaction logic that is not covered more cheaply;
- a small browser suite for sign-in redirect, autosave recovery, navigation/focus, wishlist actions, search, backup/restore confirmation, and mobile navigation;
- migration tests that start from copied SQLite fixtures and compare PostgreSQL counts/hashes.

Per-phase commands should converge on:

```powershell
npm test
go test ./...
npm --prefix apps/web test
npm --prefix apps/web run build
docker compose -f deploy/compose.yaml up --build
git diff --check
```

Do not remove `npm test` until the legacy app is retired. Add new tools only in the phase that uses them.

## Principal risks and controls

| Risk | Control/gate |
| --- | --- |
| SQLite/PostgreSQL comparison differences | Golden contract fixtures for literal search, ASCII `NOCASE`, Unicode whitespace, null ordering, and tie-breakers |
| Time-zone drift in containers | Make compatibility time zone explicit; keep memories bound to the browser IANA zone; decide per-user time zone separately |
| Lost or cross-account autosave | Keep account-scoped draft keys, serialize writes, cancel on identity change/unmount, test delayed responses |
| Cross-tenant access | Require user ID in every owned query and mutation; test guessed foreign IDs and restore scope |
| Clerk behavior through proxy | Same public origin, exact authorized party/origin, header/cookie forwarding, signed-out and handshake tests |
| Restore causes unrecoverable replacement | Strict validation, one PostgreSQL transaction, pre-restore per-user snapshot or equivalent recoverable backup, restore audit metadata |
| Data migration loses IDs/timestamps | Preserve IDs, reset sequences, compare per-user counts and hashes, rehearse twice |
| Backup compatibility regression | Keep schema versions 1-4 fixtures and export schema version 4 until intentionally versioned |
| Hash URLs stop working | One-time hash-to-path client redirect map and redirect tests |
| Design drifts during componentization | Port tokens/CSS first, compare screenshots and responsive breakpoints, no redesign in migration PRs |
| Big-bang deployment | Independent migration stack, route-group parity gates, old app retained as rollback path |
| Premature SaaS scope | No subscriptions, object storage, organizations, or multiple journals until a product requirement exists |

## Decisions required before implementation reaches cutover

These do not block the first infrastructure and parity phases:

- target hosting platform and how it routes one origin to Next.js and Go;
- production PostgreSQL provider, backups, point-in-time recovery, and retention;
- whether compatibility uses `Asia/Taipei` as the application date zone or introduces a user time-zone setting;
- acceptable maintenance-window length based on measured migration rehearsals;
- restore-snapshot retention and privacy policy;
- observability and alert destination.

Everything else can default to the smallest compatible implementation described above.
