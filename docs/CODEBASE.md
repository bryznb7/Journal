# Daybook codebase context

This is the current technical map for agents working on Daybook. It describes the implemented system, not a proposed design. Source and tests remain authoritative. The dated files under `docs/superpowers/` are historical specifications and implementation plans; consult them for rationale, not current behavior. The remaining Next.js/Go/PostgreSQL transition is documented separately in `docs/SAAS_MIGRATION_PLAN.md`; only the phases described below are implemented.

## Product and runtime

Daybook is a small multi-user journal web application. An authenticated user can:

- write one daily journal entry per date;
- browse a dashboard, calendar, streak, and combined Memories timeline;
- create free-form thoughts and optional thought types;
- track wishlist items over custom date ranges;
- search all three content types;
- choose appearance settings and a birth date;
- export and restore their own data.

An additive migration stack also exists under `apps/` and `deploy/`. It exposes a Clerk-authenticated Next.js shell, dashboard, journal, memories, thoughts, wishlist, settings, global search, and Daybook-hosted sign-in/sign-up and account-management pages, keeps the legacy browser at `/legacy/` for acceptance and UI reference, and uses Go-owned health, Clerk browser configuration, authentication, and every existing PostgreSQL-backed product API, including backup and restore. The Node/SQLite application described below remains the rollback/reference runtime.

The application is deliberately simple:

- Node.js 22+ runs a single HTTP server.
- `better-sqlite3` provides synchronous SQLite storage.
- Clerk supplies hosted sign-in and browser session management.
- The browser is a vanilla HTML/CSS/JavaScript hash-routed app with no build step.
- Runtime data lives in the ignored `data/` directory.

Request flow:

```text
browser hash route
  -> public/app.js render function
  -> fetch /api/*
  -> server.js authentication + origin check
  -> journal-db.js tenant-scoped operation
  -> data/journal.db
```

The migration-stack acceptance path is separate:

```text
/legacy/#/settings, /legacy/#/journal, /legacy/#/thoughts, /legacy/#/wishlist, /legacy/#/dashboard, or /legacy/#/memories
  -> public/app.js
  -> Caddy /auth/config.js and /api/*
  -> Go Clerk token/origin middleware
  -> tenant-scoped pgx/sqlc store
  -> PostgreSQL users + app_settings + daily_entries + thought_types + thoughts + wishlist_items
```

The Next.js migration path now begins at `/`, maps supported legacy hashes to path routes, and implements `/dashboard`, `/journal`, `/journal/[date]`, `/memories`, `/thoughts`, `/thoughts/new`, `/thoughts/[id]`, `/wishlist`, `/settings`, and `/account` inside the shared authenticated shell. `/sign-in` and `/sign-up` embed Clerk components on Daybook's origin, and `/account/manage` embeds Clerk's user profile inside the authenticated shell. Clerk supplies identity and the embedded account controls; same-origin `/api/*` authorization remains entirely in Go.

## Start and verify

```powershell
npm install
npm test
npm start
```

`npm start` loads `.env` when present, listens on `127.0.0.1:4317`, and opens the site in the default Windows browser. Root `npm test` runs the legacy JavaScript suites under `test/`; the Next.js TypeScript tests use the separate web command below. Automated verification includes both suites plus a whitespace check:

```powershell
npm test
npm --prefix apps/web test
npm --prefix apps/web run build
git diff --check
```

The isolated migration stack requires Go 1.27.1 and Docker Desktop:

```powershell
go -C apps/api test ./...
npm --prefix apps/web test
npm --prefix apps/web run build
docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
docker compose --env-file deploy/.env.example -f deploy/compose.yaml up --build -d
```

The opt-in Playwright suite runs `npm --prefix apps/web run test:e2e` against a signed-in disposable Clerk account on a loopback migration stack. It requires `DAYBOOK_E2E_BASE_URL`, `DAYBOOK_E2E_STORAGE_STATE` pointing to an existing Git-ignored signed-in Chromium state, and `DAYBOOK_E2E_ALLOW_RESTORE=1`; otherwise it aborts before its schema-version-4 synthetic restore. The configuration hides the state path/content in errors. Each authenticated case loads the Dashboard first to refresh Clerk's short-lived session before posting its synthetic restore through the browser context. Fresh browser contexts check that signed-out Next and legacy deep routes reach Daybook's own `/sign-in` with `redirect_url` preserved, and that sign-up stays on the same origin. The desktop and mobile Chromium projects use 1440×1000 and 390×844 viewports, check horizontal overflow and the Settings birth-date label width, retain failed traces, and store route comparison captures only under ignored `apps/web/test-results/`. Local browser and visual/keyboard evidence is recorded in the Phase 6 readiness report; the public HTTPS route must be checked separately before cutover.

Phase 4 adds the SQLite export and PostgreSQL import checks:

```powershell
node scripts/export-sqlite-migration.mjs data/journal.db data/daybook-migration.json
go -C apps/api test ./...
go -C apps/api build ./cmd/import-daybook
npm --prefix apps/web run build
docker compose --env-file deploy/.env.example -f deploy/compose.yaml config
docker run --rm -v "${PWD}/deploy:/etc/caddy:ro" caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile
```

The export command is an operator action against a stopped or copied database, not a routine test. PostgreSQL product and importer integration tests require separate disposable databases through `DAYBOOK_TEST_DATABASE_URL` and `DAYBOOK_MIGRATION_TEST_DATABASE_URL`. The full Phase 4 gate also requires the live two-user Clerk smoke test and two independently empty rehearsals from the same copied production-like SQLite source; exact commands and the result-record contract are in `README.md`. Missing Docker, Caddy, PostgreSQL, Clerk credentials, or an authorized source copy leaves those gates unpassed.

## Repository map

| Path | Responsibility | Change together with |
| --- | --- | --- |
| `server.js` | HTTP server, routing, API error mapping, static files, security headers, startup | `journal-db.js` for storage calls; `public/app.js` for API contracts; tests |
| `journal-db.js` | Schema migrations, validation, tenant-scoped queries, derived domain data, backup/restore | `server.js` for exposed behavior; backup compatibility tests |
| `auth.js` | Environment validation and Clerk request authentication adapter | `.env.example`, `README.md`, auth tests |
| `public/index.html` | Persistent application shell, navigation, top bar, live status region | `public/app.js`, `public/styles.css`, shell/accessibility tests |
| `public/app.js` | ClerkJS bootstrap, hash router, DOM rendering, API client, autosave, browser state | HTTP contracts and browser tests |
| `public/styles.css` | Responsive layout, themes, visual states | generated DOM and shell markup |
| `import-discord.js` | One-off Discord JSON import with backup | database ownership and journal-entry contracts |
| `scripts/export-sqlite-migration.mjs` | One-use schema-version-5 SQLite snapshot exporter for the PostgreSQL migration | `test/migration.test.js`; its version-1 JSON document is Task 2's input |
| `test/journal.test.js`, `test/migration.test.js` | Unit, storage, HTTP, SQLite-export, browser-helper, and markup regression coverage | any changed observable behavior |
| `.env.example` | Checked-in environment variable contract | `auth.js`, setup documentation |
| `README.md` | Human setup, production Clerk guidance, manual smoke test | auth/deployment behavior |
| `docs/CODEBASE.md` | Current agent context | every change that alters a fact documented here |
| `docs/SAAS_MIGRATION_PLAN.md` | Current-system inventory and proposed incremental Next.js/Go/PostgreSQL migration | update when migration scope, compatibility boundaries, or sequence changes |
| `apps/api/` | Go health/config and complete product API, Clerk token middleware, pgx startup, PostgreSQL migrations, sqlc queries/generated code | `deploy/`, API tests, migration plan |
| `apps/api/cmd/import-daybook/` | One-use empty-target PostgreSQL importer for SQLite migration snapshots | `apps/api/internal/migration/`, the SQLite snapshot exporter, migration tests |
| `apps/web/` | Clerk-authenticated Next.js shell, strict legacy-hash redirect, identity-safe API client, theme bootstrap, dashboard, journal, memories, thought, wishlist, and settings routes, grouped global search, and Account page | `deploy/`, Go API contracts, migration plan |
| `apps/web/playwright.config.ts`, `apps/web/e2e/` | Guarded desktop/mobile browser flows, synthetic tenant fixture, and ignored visual comparison captures | `README.md`, `.gitignore`, Go restore contract, web UI |
| `apps/web/lib/backup.ts`, `apps/web/lib/settings.ts`, `apps/web/features/settings/` | Four-array backup preview, serialized optimistic settings saves, and settings/data-control UI | Go settings, thought-type, backup, and restore API; web tests |
| `apps/web/lib/autosave.ts`, `apps/web/features/journal/` | Identity-scoped journal draft ordering and the journal calendar/editor UI | `apps/web/lib/dates.ts`, Go journal API, web tests |
| `apps/web/lib/thoughts.ts`, `apps/web/features/thoughts/`, `apps/web/components/confirm-dialog.tsx` | Thought create-then-update saving, filtered list/editor UI, and native destructive confirmation | `apps/web/lib/autosave.ts`, Go thought API, web tests |
| `apps/web/lib/memories.ts`, `apps/web/features/memories/` | Opaque cursor request encoding, local-noon day labels, contiguous append grouping, and focus-safe Memories timeline | Go memories API, shared date/thought helpers, web tests |
| `apps/web/lib/wishlist.ts`, `apps/web/features/wishlist/` | Eight-field wishlist mutation payload, status filters, counted tabs, cards, and native item dialog | Go wishlist API, shared confirmation dialog, web tests |
| `deploy/` | Isolated PostgreSQL/migration/API/web/proxy Compose stack on port 4318 | both apps, migrations, operator documentation |
| `docs/superpowers/plans/2026-09-20-saas-migration-phase-1.md` | Executable Phase 1 foundation plan | Phase 1 implementation only |
| `docs/superpowers/` | Historical plans and design records | do not update for ordinary implementation changes |

The legacy application has no framework layer, controller layer, ORM, bundler, or client-side state library. The separate migration stack uses Next.js and pgx/sqlc. Every existing product route is implemented in the migration stack; the legacy Node application remains the rollback/reference implementation.

## Startup and configuration

`startServer()` in `server.js` performs the production startup sequence:

1. `loadAuthConfig()` validates environment variables.
2. `createClerkAuthenticator()` creates the Clerk request adapter.
3. `data/` is created if missing.
4. `openJournalDb()` opens or migrates `data/journal.db`.
5. `createServer()` wires injected storage, auth, public assets, and origin into the HTTP server.
6. The server listens; on failure the database is closed.

Required variables:

| Variable | Meaning |
| --- | --- |
| `CLERK_PUBLISHABLE_KEY` | Browser-safe Clerk key exposed through `/auth/config.js` |
| `CLERK_SECRET_KEY` | Server-only Clerk key |
| `CLERK_FRONTEND_API_URL` | ClerkJS script/API base URL |
| `CLERK_SIGN_IN_URL` | Node: hosted Account Portal sign-in; migration stack: Daybook's `/sign-in` URL |
| `CLERK_USER_PROFILE_URL` | Node: hosted Account Portal profile; migration stack: Daybook's `/account/manage` URL |
| `DAYBOOK_ORIGIN` | Exact authorized application origin and mutation-origin value |
| `DAYBOOK_LEGACY_CLERK_USER_ID` | Temporary owner for a populated pre-tenancy database migration or Discord import |

The Node/SQLite runtime requires HTTPS for Clerk URLs; only its `DAYBOOK_ORIGIN` may use loopback HTTP. The Go migration runtime also permits loopback HTTP for sign-in/profile URLs, but only under the exact `DAYBOOK_ORIGIN`. Production URLs use HTTPS. Configuration values are trimmed and trailing root slashes are normalized. Never expose the secret key through the public config route.

The migration stack reads the five Clerk values plus `DAYBOOK_ORIGIN` from an ignored `deploy/.env`; `deploy/.env.example` contains placeholders and loopback Daybook account URLs. Local Clerk allowed origins and redirects must use exactly `http://127.0.0.1:4318`. Compose passes `CLERK_PUBLISHABLE_KEY`, `CLERK_SIGN_IN_URL`, and `CLERK_USER_PROFILE_URL` to Next.js at runtime. Its authenticated layout shows a configuration error if any is missing. The Clerk secret and product API authorization stay Go-only; Caddy receives only the frontend and sign-in URLs needed for the legacy shell CSP. The old Node configuration and hosted Account Portal URLs are unchanged for rollback.

## Authentication and security invariants

- `GET /api/health` and `GET /auth/config.js` are public. Every other `/api/*` request is authenticated, including unknown API routes.
- Clerk authenticates against `authorizedParties: [DAYBOOK_ORIGIN]`.
- Clerk handshake headers and redirects are forwarded; handshake responses use status `307`.
- Signed-out API requests return `401 UNAUTHENTICATED`.
- `POST`, `PUT`, and `DELETE` requests require an `Origin` header exactly equal to `DAYBOOK_ORIGIN`; mismatches return `403 FORBIDDEN_ORIGIN`.
- The authenticated Clerk user ID is resolved to an internal integer user ID. Storage APIs receive that integer, and all owned reads and writes include it.
- Ownership failures are exposed as not found or invalid input, never as another tenant's record.
- Static paths are decoded and resolved under `public/`; traversal outside that root is rejected.
- Responses receive `X-Content-Type-Options`, `Referrer-Policy`, and `X-Frame-Options`. The app shell additionally receives a Clerk-aware Content Security Policy.
- Unexpected storage errors are logged server-side and returned as the generic `storage_error` response.

On the Go migration path, Clerk's official Go SDK verifies a bearer token first and the `__session` cookie second against Clerk JWKS. Daybook additionally requires the token's `azp` to equal `DAYBOOK_ORIGIN`, rejects mutation origins before resolving a user, and stores only the resolved internal integer ID in request context. The SDK does not expose the Node adapter's `authenticateRequest()` handshake response headers; a real-browser Clerk smoke test is therefore a merge gate. Do not reimplement Clerk's private handshake protocol.

The browser loads ClerkJS from the configured Clerk frontend URL. Sign-in redirects preserve the current hash route in `sessionStorage`. A Clerk identity change invalidates the current app state, cancels autosave, clears the main view, and reloads. API calls verify that the identity is still current both before and after `fetch` so an old user's asynchronous callback cannot update a new user's session.

## Storage model and migrations

`openJournalDb()` enables SQLite foreign keys and returns the entire storage API as one object. Prepared statements live in the closure; callers do not access SQLite directly.

Current SQLite `PRAGMA user_version` is **5**. Current exported backup `schemaVersion` is **4**. These are separate version domains. The public `journal.schemaVersion()` currently reports the backup/data contract version (`4`), not the SQLite pragma version.

| Table | Key and ownership | Important rules |
| --- | --- | --- |
| `users` | integer `id`; unique `clerk_user_id` | created lazily on first authenticated request |
| `daily_entries` | `(user_id, date)` | one entry per user/date; empty content is stored but excluded from activity calculations |
| `thought_types` | integer `id`, `user_id` | name is trimmed, 1–50 chars, unique per user with SQLite `NOCASE` |
| `thoughts` | integer `id`, `user_id`, optional `type_id` | title is null or at most 200 chars; deleting a type sets `type_id` to null |
| `wishlist_items` | integer `id`, `user_id` | only custom date ranges; title 1–200, category 1–50, progress 0–100, completion and drop are mutually exclusive |
| `app_settings` | one row per `user_id` | appearance is light/dark/system; accent is one of five fixed colors; birth date is optional |

Dates use real calendar `YYYY-MM-DD` strings. Persisted timestamps are canonical UTC ISO strings with milliseconds. Input is validated at the storage boundary even when the browser also constrains it.

Migration behavior:

- A new database creates the tenant-aware schema and ends at pragma version 5.
- Legacy versions 0–3 are upgraded transactionally through wishlist/settings changes and then rebuilt as tenant-owned tables.
- A populated legacy database requires `DAYBOOK_LEGACY_CLERK_USER_ID`; migration aborts before ownership is guessed.
- An empty legacy database can migrate without an owner.
- Version 4 adds `thoughts_user_created` and becomes version 5.
- Versions newer than 5 are rejected.

The PostgreSQL schema is separate. `users` maps unique Clerk user IDs to internal `bigint` IDs, `app_settings` has one row per user with the same appearance, accent, and optional birth-date constraints, and `daily_entries` has one row per user and date. `thought_types` and `thoughts` use bigint identities plus tenant-owned composite references; deleting a type sets only its owned thoughts' `type_id` to null. Type uniqueness and ordering fold ASCII `A`–`Z` only, preserving distinct non-ASCII names such as `É` and `é`. `wishlist_items` uses tenant-owned bigint identities and database constraints for custom inclusive date ranges, progress, and mutually exclusive completion/drop timestamps. First authentication uses one SQL statement to upsert the user and insert the default settings row safely under concurrent requests. Settings reads and updates use the internal user ID; an omitted birth date is preserved atomically, while explicit JSON `null` clears it. Journal saves use an atomic upsert that preserves `created_at`; status, month activity, streak, dashboard, search, and memories queries ignore empty and broad-Unicode-whitespace-only content where activity requires it and remain tenant scoped. Backup exports use stable date/ID ordering. Restore locks the authenticated user, clears and rebuilds only that tenant, remaps thought-type IDs, and commits once.

When changing the schema, preserve migration coverage for a fresh database, the immediately previous version, and any supported legacy fixture affected by the change. Keep tenant columns in every owned index, join, lookup, update, and delete.

## Domain behavior

### Journal and dashboard

Saving a daily entry is an upsert: `created_at` remains from the first insert and `updated_at` changes. Month activity and streaks count only content for which SQLite `trim(content)` is non-empty. A streak may end today or yesterday; older gaps end it.

Dashboard data combines:

- written days and words for a requested month;
- completion percentage over elapsed days only;
- current streak;
- the three most recently updated thoughts, with ID as the stable tie-breaker;
- wishlist counts grouped into active (active/upcoming/overdue), completed, and dropped;
- the user's birth date for the life-weeks display.

### Thoughts and search

Thoughts may have a nullable title and nullable type. An absent type is presented as `Uncategorized`. Thought list search is literal, case-insensitive matching over title/content, optionally filtered by a user-owned type. The PostgreSQL migration path preserves `updated_at DESC, id DESC` ordering, rejects cross-tenant type assignments, and performs type uniqueness in the database so concurrent creates cannot duplicate an ASCII-folded name.

Global search requires a non-empty query of at most 200 characters. `%`, `_`, and `\` are escaped so they are literal text, not SQL wildcard controls. Results are grouped into journal, thoughts, and wishlist, capped at 10 per group, and tenant scoped.

### Wishlist

Wishlist state is derived in this exact priority:

1. `complete` when `completedAt` exists;
2. `dropped` when `droppedAt` exists;
3. `upcoming` before `startsOn`;
4. `active` through `endsOn` inclusive;
5. `overdue` afterward.

The database retains a `timeframe` column for compatibility, but current writes always store `custom`. The browser currently exposes title, notes, status, start date, and end date. Category and progress remain in the storage/API/backup contracts with defaults even though the current dialog does not expose them.

### Memories

Memories merges nonblank daily entries and thoughts into a descending timeline of 20 items. Journal entries use their journal date. Thoughts derive their occurrence date from `createdAt` in the browser-supplied IANA time zone. On the same day, journal entries sort before thoughts; thoughts then sort by creation timestamp and ID.

The opaque base64url cursor is versioned and binds the time zone plus separate journal/thought positions. Changing the time zone invalidates an existing cursor. Whitespace-only records, including broad Unicode whitespace handled by the SQL trim expression, are excluded.

## HTTP contract

All JSON writes require `Content-Type: application/json` and a JSON object body. The normal body limit is 2 MiB; restore accepts up to 50 MiB. JSON responses are non-cacheable. Successful deletes return `204`.

| Method and path | Behavior |
| --- | --- |
| `GET /api/health` | public `{ ok: true }` |
| `GET /auth/config.js` | public browser auth configuration; never includes the secret key |
| `GET /api/settings` | current user's settings |
| `PUT /api/settings` | replace validated appearance/accent and optionally birth date |
| `GET /api/dashboard?month=YYYY-MM` | derived monthly dashboard using the server-local current date |
| `GET /api/memories?timeZone=...&cursor=...` | merged paginated timeline |
| `GET /api/search?q=...` | grouped global search |
| `GET/POST /api/thought-types` | list or create types |
| `PUT/DELETE /api/thought-types/:id` | rename or delete a type |
| `GET /api/thoughts?q=...&typeId=...` | search/list thoughts |
| `POST /api/thoughts` | create a thought |
| `GET/PUT/DELETE /api/thoughts/:id` | read, update, or delete one thought |
| `GET/POST /api/wishlist` | list or create wishlist items |
| `PUT/DELETE /api/wishlist/:id` | update or delete one wishlist item |
| `GET/PUT /api/journal/:date` | read or upsert a daily entry |
| `GET /api/journal/month/:month` | dates with nonblank entries in a month |
| `GET /api/journal/streak` | current streak using the server-local date |
| `GET /api/backup` | download the user's version-4 JSON backup |
| `POST /api/restore` | validate and replace only the current user's data |

Expected client errors map to `400`, missing owned resources to `404`, duplicate thought types to `409`, and oversized bodies to `413`. Unknown API paths return JSON `404`; unknown or non-GET static paths also return `404`.

In the migration stack, `GET /api/health`, `GET /auth/config.js`, and every authenticated product route in the table are implemented. Authentication runs before the protected mux returns JSON `404` for unknown `/api/*` paths; authenticated `HEAD` requests also return JSON `404` without invoking storage. The config script exposes only the publishable key and public Clerk URLs. Caddy keeps path routes on Next.js and serves `/legacy/`, `/app.js`, `/styles.css`, and `/fonts/*` from a read-only mount of `public/`; it does not proxy product traffic to Node.

## Backup, restore, and import safety

Backup validation is strict: accepted top-level and record keys must match exactly, identifiers and references must be valid, dates/timestamps must be canonical, stored text limits must hold, and duplicates are rejected. Restore accepts backup schema versions 1–4 and fills later defaults for older data.

Before restore, the whole SQLite database is copied to `data/journal-before-restore.db`. The validated replacement itself is a transaction scoped to the current user: their thoughts, wishlist items, types, and daily entries are replaced; settings are updated; other users remain untouched. Thought type IDs are remapped when thoughts are inserted.

The PostgreSQL path accepts the same strict schema versions 1–4 and validates the complete document before opening a transaction. It does not create a filesystem snapshot: it locks the authenticated user row, replaces only that tenant in one transaction, remaps thought-type IDs, and relies on rollback for any validation, constraint, or commit failure. Concurrent restores for one user serialize on that lock, while other tenants remain untouched.

`scripts/export-sqlite-migration.mjs` is the separate Phase 4 handoff from SQLite to PostgreSQL, not a user backup endpoint. Its migration-document format version is 1; the unrelated customer backup schema version remains 4. It reads only a schema-version-5 source, verifies SQLite integrity and foreign keys before and after making a temporary SQLite backup, then emits compact JSON with stable user/date/ID ordering. It refuses an existing output and publishes by hard link, so it never overwrites an export; temporary snapshots and partial files are cleaned up on failure. On POSIX, the partial file is created with mode `0600`, which the published hard link retains. Run it as `node scripts/export-sqlite-migration.mjs <source.db> <output.json>` and keep the private artifact under ignored `data/`.

`go -C apps/api run ./cmd/import-daybook --input <snapshot.json>` consumes that document using `DATABASE_URL`. It requires exact case-sensitive JSON keys and well-formed UTF-8/UTF-16 escapes, validates before opening one transaction, requires a clean migration-version-5 database with all six target tables empty, and locks those tables in a fixed order. It preserves explicit IDs, ownership, nulls, content, dates, and millisecond timestamps; rejects finer readback precision before hashing; verifies canonical readback per-user/per-table counts and SHA-256 hashes plus tenant isolation; resets all four identity sequences; and commits once. It never deletes or overwrites target rows and has no force path. Failed row work rolls back, while PostgreSQL sequence changes are nontransactional; retrying the import against the still-empty destination resets sequences from the imported maxima. Successful output is indented JSON with elapsed milliseconds and the parity report; failures expose only package-certified stage/table diagnostics and never print the database URL, credentials, row content, or raw driver errors. Rollback is the unchanged SQLite database, not reverse synchronization.

`import-discord.js` is a command-line migration tool:

```powershell
node --env-file-if-exists=.env import-discord.js path\to\messages.json
```

It requires `DAYBOOK_LEGACY_CLERK_USER_ID`, backs up an existing database to a timestamped file, converts Discord UTC timestamps to `Asia/Taipei` dates, orders messages by timestamp then ID, joins same-day messages with blank lines, and skips an entire date when that user already has nonblank content.

## Browser architecture

The Next.js shell uses Clerk only for client identity, redirects signed-out visitors to the configured Daybook `/sign-in` URL with the full return URL, and leaves API authorization in Go. Embedded Clerk sign-in and sign-up use the Daybook `/sign-in` and `/sign-up` routes; account management uses `/account/manage`. It fetches `/api/settings` after authentication, validates and caches appearance values, and applies theme/accent attributes. The theme button stays disabled until settings load successfully; its optimistic update sends only appearance/accent, preserving the server's birth date, and rolls back failed saves while the shell identity remains valid. The shell and settings page share one ordered settings writer; version checks reject an initial settings GET that finishes after a newer local choice, including while a save is pending. Its API client checks the initiating Clerk user ID after both fetch and JSON consumption. A switch or sign-out synchronously and permanently invalidates the shell's request identity, blocks further settings requests/completions, clears the rendered child route, and reloads. Font aliases are defined on `body`, alongside the generated Next.js font variables. The shared shell provides six primary links, the mobile navigation lifecycle, grouped 250 ms global search with abort and keyboard dismissal, account menu, current date, skip link, main landmark, and polite status region. `/dashboard` requests the browser-local current month, renders the 5,200-week grid, writing summary, quick actions, recent thoughts, and wishlist summary, and keeps the shell visible with an alert and retry action after load failure. `/account` renders safe React text from Clerk and links to the embedded profile page. `/` maps only supported legacy hashes, otherwise redirects to the working `/dashboard` route.

`/journal` selects the browser-local date and replaces the URL with `/journal/YYYY-MM-DD`; the date route rejects impossible days before client API work. The journal page starts the entry, displayed month markers, and today's entry status reads independently through same-origin Go APIs. Midnight refreshes today's prompt/status without reloading an already loaded entry, and a late entry GET cannot replace current editor text. The page keeps the native month control, calendar markers, one-session onboarding, word count, manual save/retry, and live shell status. A pending false status response cannot reopen onboarding after this user/date successfully saves nonblank content; a true status or the account-scoped dismissal still hides it. `apps/web/lib/autosave.ts` owns the string-valued 700 ms serialized save state machine; a thin React hook creates and cancels it for the current user/date. Saves of the same draft key remain ordered across route remounts, so a canceled active PUT settles before a revisited page sends a newer one. Every input writes `daybook:<Clerk user ID>:journal:<date>` in `sessionStorage`; only the exact current value is removed after a successful save. Failed or interrupted saves retain the draft for recovery, and pending work triggers a before-unload warning. A successful save refreshes month markers. The page aborts pending month reads and cancels queued saves on unmount or identity change; Go remains the authoritative store.

`/thoughts` lists filtered thoughts with type badges, update dates, excerpts, and the legacy empty states. Its search runs on form submission or field change, with `q` and `typeId` in the URL. `/thoughts/new` and `/thoughts/[id]` share an editor; the ID route rejects nonpositive, nondecimal, or unsafe integer IDs before client work. The editor loads types and an existing thought, then uses the journal autosave hook with `daybook:<Clerk user ID>:thought:new` or `daybook:<Clerk user ID>:thought:<id>` drafts. The first new-thought save posts once, subsequent saves put the returned ID, and the URL changes after the current draft saves. A per-draft in-memory created-ID handoff prevents a revisited new draft from posting twice while an earlier create settles. Invalid draft JSON stays in `sessionStorage` and is shown for copying while the editor is disabled. The shared confirmation component uses a native modal dialog, blocks repeat confirmation, reports errors inside the dialog, and restores focus to the connected invoker. Thought reads and writes use the same-origin Go API.

`/wishlist` lists four counted status tabs: All, Active (active/upcoming/overdue), Completed, and Dropped. Arrow keys wrap between tabs; Home and End select the edge tabs. Cards retain the legacy notes, dates, state, completion checkbox, drop/restore, edit, and delete actions. The native item dialog edits title, notes, status, and start/end dates while preserving hidden category and progress; it constrains the end date to the start date, reports save errors inside the dialog, and keeps Cancel/Delete disabled until a pending save settles. Mutation bodies contain only title, notes, category, progress, startsOn, endsOn, completedAt, and droppedAt, with terminal timestamps mutually exclusive. Completion rechecks use a fresh canonical UTC ISO timestamp. Completion, drop, and existing-item dialog edits serialize through one per-item writer in click order; an edit that leaves status untouched retains the preceding write's returned status. Successful mutation responses reconcile the visible list immediately; a following same-origin Go refresh replaces it, while a failed refresh leaves the reconciled state, retry alert, and card/tab focus intact. `?new=1` stabilizes the URL, focuses Add item, and opens the dialog even if the initial list read fails; `?item=<id>` selects All and focuses the card when present. Invalid or missing IDs, including empty `?item=`, fall back to the All tab after URL stabilization.

`/memories` resolves the browser IANA time zone once per mounted page and reads `GET /api/memories` through the identity-safe client. It treats the cursor as opaque, URL-encodes it, and appends server-ordered items in contiguous day groups; journal and thought cards retain their legacy destinations, labels, excerpts, and thought time. Day headings use local-noon dates. Load older sets the timeline busy state and disables/renames its button; success focuses the first newly appended day heading or item only after that button was activated. Errors leave existing cards visible with a Retry action. An exhausted cursor removes the button, and an empty timeline links to the browser-local current journal day and a new thought.

`/settings` loads current settings and thought types through the identity-safe client. Appearance and accent choices apply immediately through the shell theme/cache function and save complete settings payloads in the shell's shared order; a failed current choice rolls back to the last confirmed response. The native birth-date input is capped at browser-local today. Backup export links to same-origin `/api/backup`. A selected JSON file is previewed only when all four data arrays are present; invalid files keep their file selection and cannot be restored. On confirmed restore, the shared writer synchronously locks out new shell/settings writes, drains pending settings and type writes, then posts; a failed POST releases the lock. After a successful POST it suspends settings writes and clears old settings/type controls before a read-only reload; a failed reload leaves controls disabled and Retry settings only reloads, never reposts. If navigation interrupts reload, revisiting Settings retries the two reads with a newer recovery ticket; only the latest complete read unlocks the persistent shell. A successful reload reapplies the restored theme. Thought types can be added, renamed, and deleted; rename disables its row until completion so another rename or newer typed text cannot be overwritten. Failed add/rename focuses the relevant name field, and delete confirmation explains that writing becomes Uncategorized.

The legacy browser remains the behavior and visual reference:

`public/index.html` owns the persistent accessible shell. `public/app.js` renders route contents with DOM APIs and text nodes; user content is not injected as HTML.

| Hash route | Renderer |
| --- | --- |
| `#/dashboard` or unknown | `renderDashboard()` |
| `#/journal` or `#/journal/YYYY-MM-DD` | `renderJournal()` |
| `#/memories` | `renderMemories()` |
| `#/thoughts` | `renderThoughtList()` |
| `#/thoughts/new` or `#/thoughts/:id` | `renderThoughtEditor()` |
| `#/wishlist` | `renderWishlist()` |
| `#/settings` | `renderSettings()` |
| `#/account` | `renderAccount()` using the loaded Clerk user |

Important browser state:

- Journal and thought editors each create a `createAutosaver()` with a 700 ms default delay. The module-level `autosaver` reference points to the most recently initialized editor; route changes do not explicitly cancel an earlier saver.
- Drafts live in `sessionStorage` and are prefixed with the Clerk user ID once authenticated.
- Autosave serializes writes, retains failed drafts, retries newer values after an in-flight save, and warns on unload while the currently referenced saver is pending.
- A new thought starts with `POST`; after creation, the same saver switches to `PUT` and replaces the hash with the created ID.
- Global search waits 250 ms, aborts stale requests, closes on outside interaction/Escape/navigation, and renders safe links.
- Appearance updates optimistically and rolls back on failure. Settings saves are serialized so stale completions do not overwrite newer choices.
- Mobile navigation closes on selection, backdrop click, Escape, focus leaving the sidebar, and breakpoint changes.
- Destructive actions use native modal dialogs and restore focus afterward.

When changing a browser/API payload, update both sides together. Preserve keyboard behavior, focus movement, live regions, labels, and native form semantics; these are covered partly by tests and partly by manual review.

## Testing approach

`test/journal.test.js`, `test/migration.test.js`, and `apps/web/test/*.test.ts` use Node's built-in `node:test` and `assert` modules. They import production functions directly; the legacy suites create temporary SQLite databases and public directories, and the journal suite also starts injected HTTP servers on ephemeral ports. Next.js tests cover strict hash compatibility, identity-safe API responses, local-date and life-week math, journal autosave ordering and calendar validation, thought create-to-update saving, draft and ID validation, memory links/day labels/cursor encoding/grouping/focus choice, wishlist payload/filter/query/reconciliation/serialization rules, four-array backup preview, shared settings write ordering and pre-restore exclusion, delayed-read rejection, restore reload lockout and remount recovery, single-flight type renames, and search result labels/links. Browser behavior also has a guarded Playwright suite for signed-out deep-route redirect, authenticated flows, desktop/mobile navigation, keyboard/focus behavior, backup download/restore, and route captures; running it requires the separate disposable stack prerequisites above.

Tests cover:

- auth configuration and Clerk state translation;
- request authentication, origin enforcement, tenant isolation, and safe errors;
- fresh schema and migrations from supported legacy states;
- journal, dashboard, memories, thoughts, wishlist, settings, and search behavior;
- backup validation, compatibility, atomic replacement, and per-user restore;
- schema-version-5 SQLite snapshot export, integrity/foreign-key rejection, safe integer IDs, and non-overwriting publication;
- Discord import rules;
- autosave ordering, draft recovery, and identity changes;
- route/UI landmarks, accessibility hooks, and responsive shell contracts.

Go tests cover configuration normalization, Clerk token extraction and authorization, security/error envelopes, all product validation/routing, lazy user resolution, concurrent default-row creation, daily-entry upserts, ASCII-folded thought-type creation, and wishlist update/delete races, tenant isolation, stable ordering and per-group search limits, literal search, derived dashboard and wishlist state, omitted/explicit birth-date behavior, Unicode-whitespace activity filtering, streak calculation, time-zone-bound memory pagination, strict backup compatibility, type-ID remapping, rollback, serialized tenant restore, and exact empty-target snapshot import. Product PostgreSQL cases require `DAYBOOK_TEST_DATABASE_URL`; destructive snapshot-import cases use the separate `DAYBOOK_MIGRATION_TEST_DATABASE_URL` and roll back each test transaction. The full Phase 4 gate also builds the importer and Next.js, validates Compose/Caddy, runs both dedicated PostgreSQL suites and the two-user live Clerk browser smoke, and records two independent empty-target rehearsals with exact count/hash equality and elapsed times as described in `README.md`.

Add the smallest regression at the lowest responsible layer. Storage/domain rules belong in direct database tests; HTTP mapping and security belong in server tests; state-machine helpers belong in focused browser-helper tests. Playwright covers the remaining authenticated browser behavior and visual comparison gate.

## Change guide and documentation maintenance

Before finishing a change, use this impact map:

| If the change affects... | Inspect and usually update... |
| --- | --- |
| environment/authentication | `auth.js`, `.env.example`, `README.md`, CSP/origin behavior, auth tests |
| schema or stored field | migration path, every tenant predicate, backup validator/export/restore, HTTP/client payloads, fixtures/tests |
| API path or payload | `server.js`, `journal-db.js`, `public/app.js`, error mapping, HTTP tests, HTTP table above |
| browser route or interaction | `public/index.html`, `public/app.js`, `public/styles.css`, focus/keyboard/status behavior, browser tests, route table above |
| derived dashboard/search/memory behavior | query ordering/limits, time-zone/date assumptions, empty-content rules, regression tests, domain sections above |
| backup/import behavior | pre-write backup safety, compatibility versions, ownership scope, restore/import tests, safety section above |
| command or operational setup | `package.json`, `.env.example`, `README.md`, start/verify section above |

Documentation completion criterion: compare the final diff to this file, update each affected fact in place, delete facts that stopped being true, and leave historical reasoning in the dated design records rather than copying it here.
