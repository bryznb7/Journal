# Daybook SaaS Authentication and Tenant Isolation Design

Status: Implementation complete; Clerk development smoke test pending
Date: 2026-09-09

## Goal

Turn the existing single-user local Daybook application into a production-authenticated, tenant-safe SaaS foundation. Customers sign in with Google or an email one-time code through Clerk, and every stored record is isolated to the authenticated customer.

This milestone establishes identity and data isolation. It does not make Daybook a complete commercial SaaS product: billing, deployment infrastructure, team workspaces, account deletion, and multi-device conflict handling remain separate milestones.

## Product boundary

- Each Clerk account maps to one private Daybook account.
- Accounts do not share journals, thoughts, wishlists, settings, or backups.
- Team workspaces, invitations, roles, and delegated access are excluded.
- Static application assets remain public. All `/api/*` routes except `/api/health` require authentication.
- The existing offline-only promise ends because Clerk login requires internet access.
- Existing journal features and visual design remain unchanged except for authentication controls and cloud-appropriate save text.

## Authentication

Clerk provides hosted sign-in, sign-up, and profile management through its Account Portal. The enabled sign-in methods are:

- Google OAuth;
- email verification code;
- no password authentication;
- no SMS authentication;
- no organization support.

The browser initializes Clerk using a publishable key and redirects signed-out visitors to the hosted sign-in page. After sign-in, Clerk returns the visitor to Daybook with an active session. The server uses `@clerk/backend` to verify every protected request and reads the verified Clerk user identifier from the authentication result.

The application never trusts a user identifier supplied in a URL, query parameter, header, or request body. It never stores authentication tokens in `localStorage`. Clerk secret keys are server-only environment variables.

`auth.js` owns Clerk configuration and request verification. It exposes one production authenticator to `server.js`; `createServer` accepts an authenticator so HTTP integration tests can supply deterministic signed-in identities without calling Clerk. Every Clerk authentication result may carry response headers, which the server forwards before routing. A Clerk result with a redirect location returns a `307` response instead of reaching application routing.

Authentication failures return:

```json
{ "error": { "code": "UNAUTHENTICATED", "message": "Sign in required." } }
```

with HTTP status `401`. Attempts to access another customer's record return the existing `404` envelope so record existence is not disclosed.

## Internal user identity

A new `users` table separates Daybook data ownership from Clerk:

| Column | Rule |
|---|---|
| `id` | Internal integer primary key |
| `clerk_user_id` | Non-empty text, unique, never exposed as an ownership selector |
| `created_at` | Canonical UTC timestamp |

On the first authenticated request, the storage layer inserts the Clerk user identifier if it is new, then returns the existing or newly-created internal `users.id`. All domain methods receive this internal ID as their first argument.

The application does not persist email addresses or profile names in SQLite during this milestone. Clerk remains the source of truth for profile data, avoiding stale duplicated personal information.

## Tenant-owned schema

Every domain table gains a non-null `user_id` foreign key referencing `users(id)` with cascading deletion:

- `daily_entries`
- `thought_types`
- `thoughts`
- `wishlist_items`
- `app_settings`

Daily-entry uniqueness becomes `(user_id, date)`. Thought-type name uniqueness becomes `(user_id, name COLLATE NOCASE)`. Settings become one row per user, keyed by `user_id` rather than the global `id = 1` row.

Thought and wishlist numeric identifiers remain globally unique integers. Every lookup, update, and delete includes both the record identifier and `user_id`. Thought-type validation also requires the type and thought to share the same owner. Joins include tenant ownership where applicable.

Every query used by these features is tenant-scoped:

- daily journal load, save, calendar, and streak;
- dashboard statistics and recent thoughts;
- thought and thought-type CRUD and filtering;
- wishlist CRUD and summaries;
- global search;
- settings;
- backup and restore.

No unscoped domain query remains callable through the returned journal API.

## Schema migration

SQLite `user_version` advances from 3 to 4 in one explicit transaction.

For a new database, version 4 tables are created directly. Existing version 1 and 2 databases first receive the current compatibility migrations to version 3, then follow the version-4 migration. For an existing version 3 database:

1. Startup treats the database as populated when a journal, thought type, thought, or wishlist row exists, or when the settings row differs from the version-3 defaults.
2. If data exists, `DAYBOOK_LEGACY_CLERK_USER_ID` must contain the Clerk user identifier that owns it. Startup fails before mutation when it is absent or blank.
3. The migration creates that internal user and assigns every existing record and the existing settings row to it.
4. Tables whose keys or uniqueness rules change are rebuilt using the version-4 definitions.
5. Existing record identifiers, content, timestamps, relationships, and preferences are preserved.
6. Foreign-key validation runs before the transaction commits.

An empty version 3 database may migrate without `DAYBOOK_LEGACY_CLERK_USER_ID`; no owner is created until the first authenticated request.

The configured legacy Clerk ID is migration input only. Normal request authorization always comes from the verified Clerk session.

## Request flow

For protected API requests, `server.js` performs this sequence:

1. Verify the Clerk session.
2. Forward a Clerk handshake redirect when session renewal is required.
3. Resolve or create the internal Daybook user.
4. Route the request with the internal user ID.
5. Call a tenant-scoped journal method.
6. Return the existing JSON response shape.

`GET /api/health` remains unauthenticated and reports only process liveness. Authentication runs before reading protected request bodies so unauthenticated clients cannot trigger backup parsing or storage work.

The API does not add user IDs to existing routes. For example, `GET /api/thoughts/12` means thought 12 belonging to the signed-in user, never an arbitrary user's thought.

## Backup and restore

Backup schema version advances from 3 to 4. A backup contains only the authenticated user's settings and domain records. It contains no Clerk identifier or internal `user_id`.

Restore validates the complete document before changing data. Inside one transaction it:

1. deletes only the authenticated user's domain records;
2. inserts the backup's thought types and records under that user;
3. remaps imported thought-type and record identifiers when global identifiers collide with records owned by another user;
4. restores that user's settings;
5. leaves every other user's data unchanged.

Version 1, 2, and 3 local backups remain importable into the authenticated account. Imported identifiers are treated as backup-local references, not authority to overwrite existing global rows.

The rolling whole-database safety copy remains an operational safeguard before restore. It is never exposed through the HTTP API.

## Browser behavior

The shared shell gains a profile control showing Clerk-managed account UI and sign-out. When the browser has no valid session, it redirects to Clerk instead of rendering journal data.

The existing API helper handles `401` by starting sign-in while preserving pending journal or thought drafts in `sessionStorage`. After successful reauthentication, the original hash route is restored and the draft remains available.

Save feedback changes from `Saved locally` to `Saved securely`. No other journal, thought, wishlist, dashboard, search, appearance, or backup interaction is redesigned in this milestone.

## Security headers and request protection

- Mutating API requests keep the existing JSON content-type and body-size requirements.
- Mutating requests must have a same-origin `Origin` header in production; absent or mismatched origins are rejected with `403`.
- The Content Security Policy is expanded only for the exact Clerk script, frame, and connection origins required by the chosen Clerk instance.
- Responses add `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and a frame restriction compatible with Clerk's hosted flow. Retaining origin referrers allows Clerk's request verification and handshake logic to evaluate the request safely.
- Production authentication configuration is loaded from environment variables and validated at startup.
- Unexpected errors remain server-side logs with generic client responses.

## Configuration

Production requires:

- `CLERK_PUBLISHABLE_KEY`
- `CLERK_SECRET_KEY`
- the Clerk Frontend API URL used to load ClerkJS and compose the Content Security Policy
- the Clerk Account Portal sign-in URL
- the Clerk Account Portal user-profile URL
- the deployed Daybook origin used for redirect and origin validation

Existing populated databases additionally require `DAYBOOK_LEGACY_CLERK_USER_ID` for the version-3-to-version-4 migration. Secrets are not committed, written into browser source, or returned by an endpoint.

The existing `createServer` dependency-injection pattern remains. Tests supply an authenticator directly; production startup constructs the Clerk authenticator from validated environment configuration.

## Verification

The existing `node:test` file remains the only automated test suite. Tests use two deterministic identities, Alice and Bob, and verify:

- unauthenticated access returns `401` for every protected API family;
- each user sees only their daily entries, calendar history, streak, settings, thoughts, thought types, wishlist, dashboard, and search results;
- guessed record IDs cannot read, update, or delete another user's data;
- thought types cannot be assigned across users;
- duplicate dates and thought-type names are allowed across users but not within one user;
- backup exports only the current user's records;
- restoring Alice's backup cannot change Bob's records;
- restore remaps colliding identifiers and preserves thought-type references;
- a populated version 3 database migrates only to `DAYBOOK_LEGACY_CLERK_USER_ID` without data loss;
- populated legacy migration fails without an owner before changing the database;
- empty legacy and new databases initialize correctly;
- pending autosave drafts survive a simulated `401` and reauthentication;
- all existing domain behavior continues to pass.

A manual Clerk smoke check is pending a user-provided Clerk development instance and test credentials. It must verify Google sign-in, email-code sign-in, automatic linking of the same verified email, sign-out, session expiry, Account Portal access, return-route restoration, draft survival, and cross-user isolation.

## Verification

2026-09-09: automated verification is recorded by `npm test` and `git diff --check`; the eight Clerk checks above remain pending because no external Clerk account or credentials were created in this task.

## Delivery boundary

Completion means authentication and tenant isolation are implemented and verified locally against a Clerk development instance. The application must not be publicly deployed as part of this milestone.

Separate follow-up milestones cover:

- production hosting, TLS, persistent database storage, and automated database backups;
- subscriptions, billing, and entitlement checks;
- account deletion and privacy-policy workflows;
- user time zones;
- optimistic concurrency for simultaneous edits;
- team workspaces and enterprise SSO;
- PostgreSQL or multi-instance deployment if measured load requires them.

No frontend framework, ORM, custom password system, microservice, organization model, FTS index, or pagination is introduced.
