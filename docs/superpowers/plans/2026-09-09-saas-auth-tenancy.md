# Daybook SaaS Authentication and Tenant Isolation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add production Clerk login and prove that every Daybook read, write, search, backup, and restore is isolated to the authenticated customer.

**Architecture:** Clerk Account Portal supplies Google and email-code login. A small `auth.js` adapter converts Clerk request states into signed-in, signed-out, or handshake results; `server.js` resolves the verified Clerk subject to an internal SQLite user and passes that ID into tenant-scoped storage methods. SQLite schema version 4 adds ownership without adding a framework, ORM, organization model, or second database.

**Tech Stack:** Node.js 22 ESM, native `node:http`, `@clerk/backend`, ClerkJS, SQLite through `better-sqlite3`, native `node:test`, plain HTML/CSS/JavaScript.

**Spec:** `docs/superpowers/specs/2026-09-09-saas-auth-tenancy-design.md`

## Global Constraints

- Work only in `.worktrees/saas-auth-tenancy` on branch `codex/saas-auth-tenancy`; never commit implementation work to `main`.
- Each Clerk account owns one private Daybook account; organizations, roles, invitations, and shared records are excluded.
- Protect every `/api/*` route except `GET /api/health`; never accept a user ID from client input.
- Keep existing route paths and successful JSON response shapes stable.
- Store only Clerk's stable user ID, not duplicated email or profile data.
- Advance SQLite `user_version` from 3 to 4 and backup `schemaVersion` from 3 to 4 while preserving imports from versions 1 through 3.
- A populated legacy database must not migrate without `DAYBOOK_LEGACY_CLERK_USER_ID`.
- Keep SQLite, native HTTP, the current SPA, and the existing test runner; add no framework, ORM, password system, organization model, FTS, pagination, or deployment stack.
- The milestone ends with local verification against a Clerk development instance and does not authorize public deployment.

---

## File Map

| File | Responsibility after this milestone |
|---|---|
| `auth.js` | Validate Clerk configuration and translate Clerk request states into Daybook authentication results. |
| `journal-db.js` | Own schema version 4, Clerk-subject mapping, tenant-scoped SQL, migration, backup, and restore. |
| `server.js` | Convert Node requests for Clerk, enforce authentication/origin policy, propagate handshakes, and route with internal user IDs. |
| `public/index.html` | Provide the account/profile controls and load public auth configuration before the SPA module. |
| `public/app.js` | Initialize ClerkJS, redirect signed-out users, preserve return routes/drafts, and sign out. |
| `public/styles.css` | Style the small account control without redesigning the application. |
| `import-discord.js` | Import local Discord history into an explicitly resolved owner. |
| `test/journal.test.js` | Keep the existing suite and add authentication, migration, and two-user isolation coverage. |
| `.env.example` | Document the required public and secret Clerk configuration names. |
| `.gitignore` | Prevent local `.env` credentials from entering git. |
| `README.md` | Explain Clerk dashboard setup, legacy ownership, local launch, and the manual smoke check. |
| `package.json`, `package-lock.json` | Add only `@clerk/backend` and allow local `.env` loading through Node 22. |

---

### Task 1: Clerk authentication adapter and configuration

**Files:**
- Create: `auth.js`
- Modify: `package.json`
- Modify: `package-lock.json`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_FRONTEND_API_URL`, `CLERK_SIGN_IN_URL`, `CLERK_USER_PROFILE_URL`, and `DAYBOOK_ORIGIN` from an environment-like object.
- Produces: `loadAuthConfig(env)` and `createClerkAuthenticator(config, clerkClient?)`.
- Authentication result: `{ kind: 'signed-in', clerkUserId: string, headers: Headers }`, `{ kind: 'signed-out', headers: Headers }`, or `{ kind: 'handshake', headers: Headers }`.

- [ ] **Step 1: Install the one server-side dependency**

Run:

```powershell
npm install @clerk/backend
```

Expected: `package.json` and `package-lock.json` add `@clerk/backend`; no frontend framework or bundler appears.

- [ ] **Step 2: Write failing configuration and request-state tests**

Add the import and tests to `test/journal.test.js`:

```js
import { createClerkAuthenticator, loadAuthConfig } from '../auth.js';

const authEnvironment = {
  CLERK_PUBLISHABLE_KEY: 'pk_test_daybook',
  CLERK_SECRET_KEY: 'sk_test_daybook',
  CLERK_FRONTEND_API_URL: 'https://clerk.daybook.test',
  CLERK_SIGN_IN_URL: 'https://accounts.daybook.test/sign-in',
  CLERK_USER_PROFILE_URL: 'https://accounts.daybook.test/user',
  DAYBOOK_ORIGIN: 'https://daybook.test'
};

test('Clerk configuration rejects missing values and non-HTTPS production URLs', () => {
  assert.throws(() => loadAuthConfig({}), /CLERK_PUBLISHABLE_KEY/);
  assert.throws(
    () => loadAuthConfig({ ...authEnvironment, DAYBOOK_ORIGIN: 'http://daybook.test' }),
    /DAYBOOK_ORIGIN/
  );
  assert.equal(loadAuthConfig(authEnvironment).origin, 'https://daybook.test');
  assert.equal(
    loadAuthConfig({ ...authEnvironment, DAYBOOK_ORIGIN: 'http://127.0.0.1:4317' }).origin,
    'http://127.0.0.1:4317'
  );
});

test('Clerk authenticator translates signed-in, signed-out, and handshake states', async () => {
  const states = [
    { status: 'signed-in', isAuthenticated: true, toAuth: () => ({ userId: 'user_alice' }), headers: new Headers() },
    { status: 'signed-out', isAuthenticated: false, toAuth: () => ({ userId: null }), headers: new Headers() },
    { status: 'handshake', isAuthenticated: false, toAuth: () => ({ userId: null }), headers: new Headers({ location: 'https://clerk.daybook.test/handshake' }) }
  ];
  const clerkClient = { authenticateRequest: async () => states.shift() };
  const authenticate = createClerkAuthenticator(loadAuthConfig(authEnvironment), clerkClient);
  const request = new Request('https://daybook.test/api/settings');

  assert.deepEqual(await authenticate(request), { kind: 'signed-in', clerkUserId: 'user_alice' });
  assert.deepEqual(await authenticate(request), { kind: 'signed-out' });
  const handshake = await authenticate(request);
  assert.equal(handshake.kind, 'handshake');
  assert.equal(handshake.headers.get('location'), 'https://clerk.daybook.test/handshake');
});
```

- [ ] **Step 3: Run the new tests and verify the missing module failure**

Run:

```powershell
node --test --test-name-pattern="Clerk configuration|Clerk authenticator" test/journal.test.js
```

Expected: FAIL because `auth.js` does not exist.

- [ ] **Step 4: Implement strict configuration parsing and Clerk translation**

Create `auth.js`:

```js
import { createClerkClient } from '@clerk/backend';

function required(env, name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function webUrl(env, name, { localHttp = false } = {}) {
  const value = required(env, name);
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(localHttp && url.protocol === 'http:' && loopback)) {
    throw new Error(`${name} must use HTTPS, except for local loopback development.`);
  }
  return url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/$/, ''));
}

export function loadAuthConfig(env = process.env) {
  return {
    publishableKey: required(env, 'CLERK_PUBLISHABLE_KEY'),
    secretKey: required(env, 'CLERK_SECRET_KEY'),
    frontendApiUrl: webUrl(env, 'CLERK_FRONTEND_API_URL'),
    signInUrl: webUrl(env, 'CLERK_SIGN_IN_URL'),
    userProfileUrl: webUrl(env, 'CLERK_USER_PROFILE_URL'),
    origin: webUrl(env, 'DAYBOOK_ORIGIN', { localHttp: true })
  };
}

export function createClerkAuthenticator(config, clerkClient = createClerkClient({
  publishableKey: config.publishableKey,
  secretKey: config.secretKey
})) {
  return async function authenticate(request) {
    const state = await clerkClient.authenticateRequest(request, {
      authorizedParties: [config.origin]
    });
    if (state.status === 'handshake') return { kind: 'handshake', headers: state.headers };
    if (!state.isAuthenticated) return { kind: 'signed-out', headers: state.headers };
    const { userId } = state.toAuth();
    return typeof userId === 'string' && userId
      ? { kind: 'signed-in', clerkUserId: userId, headers: state.headers }
      : { kind: 'signed-out', headers: state.headers };
  };
}
```

- [ ] **Step 5: Run adapter tests and the full suite**

Run:

```powershell
node --test --test-name-pattern="Clerk configuration|Clerk authenticator" test/journal.test.js
npm test
```

Expected: both commands PASS; the full suite still reports 39 existing tests plus the 2 new tests.

- [ ] **Step 6: Commit the adapter**

```powershell
git add auth.js package.json package-lock.json test/journal.test.js
git commit -m "feat: add Clerk authentication adapter"
```

---

### Task 2: Tenant-safe storage, migration, backup, and HTTP routing

**Files:**
- Modify: `journal-db.js:52-603`
- Modify: `import-discord.js:18-63`
- Modify: `server.js:16-225`
- Modify: `test/journal.test.js`

**Interfaces:**
- Consumes: `openJournalDb({ filePath, beforeRestorePath, legacyClerkUserId })` and the Task 1 authenticator.
- Produces: `journal.resolveUser(clerkUserId, now): number`, schema version 4, and tenant-scoped storage methods whose first argument is `userId`.
- Storage backup signatures: `exportBackup(userId, now)` and `restoreBackup(userId, backup)`.
- Consumes: `createServer({ journal, publicDir, authenticate, origin, authPublic })`.
- Produces: authenticated route dispatch, `401` signed-out responses, `307` Clerk handshakes, `403` cross-origin mutation rejection, and public `GET /auth/config.js`.
- `authPublic` shape: `{ publishableKey, frontendApiUrl, signInUrl, userProfileUrl }`.

- [ ] **Step 1: Write failing version-4 migration tests**

Add this real version-3 fixture:

```js
function createVersion3Database(filePath, { populated = true } = {}) {
  const sqlite = new Database(filePath);
  sqlite.exec(`
    CREATE TABLE daily_entries (date TEXT PRIMARY KEY, content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE thought_types (id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE);
    CREATE TABLE thoughts (id INTEGER PRIMARY KEY, type_id INTEGER REFERENCES thought_types(id) ON DELETE SET NULL, title TEXT, content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE wishlist_items (id INTEGER PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', timeframe TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL, completed_at TEXT, category TEXT NOT NULL DEFAULT 'Uncategorized', progress INTEGER NOT NULL DEFAULT 0, dropped_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY CHECK(id = 1), appearance_mode TEXT NOT NULL, accent_color TEXT NOT NULL, birth_date TEXT);
    INSERT INTO app_settings VALUES (1, 'system', 'green', NULL);
    PRAGMA user_version = 3;
  `);
  if (populated) sqlite.prepare('INSERT INTO daily_entries VALUES (?, ?, ?, ?)').run('2026-09-09', 'Legacy entry', '2026-09-09T01:00:00.000Z', '2026-09-09T01:00:00.000Z');
  sqlite.close();
}
```

Assert that opening a populated fixture without `legacyClerkUserId` throws before mutation, then reopen with `legacyClerkUserId: 'user_legacy'` and assert:

```js
const owner = journal.resolveUser('user_legacy', new Date('2026-09-09T02:00:00.000Z'));
assert.equal(journal.schemaVersion(), 4);
assert.equal(journal.getDailyEntry(owner, '2026-09-09').content, 'Legacy entry');
```

Create a second empty version-3 fixture and assert it migrates with zero rows in `users`. The existing version-1 migration test must continue reaching version 4.

- [ ] **Step 2: Write failing two-user storage and backup tests**

```js
test('storage, search, backup, and restore isolate two users', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      const now = new Date('2026-09-09T08:00:00.000Z');
      const alice = journal.resolveUser('user_alice', now);
      const bob = journal.resolveUser('user_bob', now);
      journal.saveDailyEntry(alice, '2026-09-09', 'Alice private', now);
      journal.saveDailyEntry(bob, '2026-09-09', 'Bob private', now);
      const aliceType = journal.createThoughtType(alice, 'Private');
      const aliceThought = journal.createThought(alice, { typeId: aliceType.id, title: 'Alice', content: 'Secret', now });
      assert.equal(journal.getThought(bob, aliceThought.id), null);
      assert.throws(() => journal.createThought(bob, { typeId: aliceType.id, title: 'Cross tenant', content: 'No', now }), /thought type/i);
      assert.deepEqual(journal.searchAll(bob, 'Alice', '2026-09-09'), { journal: [], thoughts: [], wishlist: [] });
      assert.equal(journal.exportBackup(alice, now).dailyEntries[0].content, 'Alice private');
      assert.equal(journal.exportBackup(alice, now).schemaVersion, 4);
      await journal.restoreBackup(alice, journal.exportBackup(alice, now));
      assert.equal(journal.getDailyEntry(bob, '2026-09-09').content, 'Bob private');
    } finally { journal.close(); }
  });
});
```

Add a legacy version-3 backup whose thought-type ID equals an existing Bob type ID. Restore it into Alice and assert Alice's thought points to Alice's remapped type while Bob's type and thought remain unchanged.

```js
const bobType = journal.createThoughtType(bob, 'Bob type');
journal.createThought(bob, { typeId: bobType.id, title: 'Bob survives', content: 'Private', now });
const legacy = {
  schemaVersion: 3,
  exportedAt: now.toISOString(),
  settings: { appearanceMode: 'dark', accentColor: 'blue', birthDate: null },
  dailyEntries: [],
  thoughtTypes: [{ id: bobType.id, name: 'Alice type' }],
  thoughts: [{ id: 1, typeId: bobType.id, title: 'Alice restored', content: 'Mapped', createdAt: now.toISOString(), updatedAt: now.toISOString() }],
  wishlistItems: []
};
await journal.restoreBackup(alice, legacy);
assert.equal(journal.searchThoughts(alice, { query: 'Mapped' })[0].typeName, 'Alice type');
assert.equal(journal.searchThoughts(bob, { query: 'Private' })[0].title, 'Bob survives');
```

- [ ] **Step 3: Upgrade the HTTP helper and write failing auth-boundary tests**

Replace `withServer` with:

```js
async function withServer(journal, run, options = {}) {
  const publicDir = path.resolve('public');
  const authenticate = options.authenticate ?? (async () => ({ kind: 'signed-in', clerkUserId: 'user_test' }));
  const origin = 'https://daybook.test';
  const authPublic = {
    publishableKey: 'pk_test_daybook',
    frontendApiUrl: 'https://clerk.daybook.test',
    signInUrl: 'https://accounts.daybook.test/sign-in',
    userProfileUrl: 'https://accounts.daybook.test/user'
  };
  const server = createServer({ journal, publicDir, authenticate, origin, authPublic });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await run(`http://127.0.0.1:${port}`, { origin });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}
```

Add `Origin: https://daybook.test` to every existing POST, PUT, and DELETE fetch in HTTP tests.

Test signed-out `401`, handshake `307` with Clerk's `location`, and foreign-origin mutation `403`:

```js
test('HTTP API requires identity, forwards handshakes, and rejects foreign mutations', async () => {
  const journal = openJournalDb({ filePath: ':memory:', beforeRestorePath: '' });
  try {
    await withServer(journal, async (origin) => {
      assert.equal((await fetch(`${origin}/api/settings`)).status, 401);
    }, { authenticate: async () => ({ kind: 'signed-out' }) });
    await withServer(journal, async (origin) => {
      const response = await fetch(`${origin}/api/settings`, { redirect: 'manual' });
      assert.equal(response.status, 307);
      assert.equal(response.headers.get('location'), 'https://clerk.daybook.test/handshake');
    }, { authenticate: async () => ({ kind: 'handshake', headers: new Headers({ location: 'https://clerk.daybook.test/handshake' }) }) });
    await withServer(journal, async (origin) => {
      const response = await fetch(`${origin}/api/settings`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', origin: 'https://evil.test' },
        body: JSON.stringify({ appearanceMode: 'dark', accentColor: 'blue', birthDate: null })
      });
      assert.equal(response.status, 403);
    });
  } finally { journal.close(); }
});
```

Use this fake authenticator for a second HTTP test:

```js
const authenticate = async (request) => ({ kind: 'signed-in', clerkUserId: request.headers.get('x-test-user') });
const headers = (user, json = false) => ({
  'x-test-user': user,
  origin: 'https://daybook.test',
  ...(json ? { 'content-type': 'application/json' } : {})
});
```

Create Alice's thought and Bob's thought with their respective headers. Assert Bob receives `404` for Alice's thought ID, Bob's `/api/search?q=Alice` groups are empty, and Alice's `/api/backup` contains no Bob text. Restore Alice's backup with Alice's headers and assert Bob's thought is still returned with Bob's headers.

- [ ] **Step 4: Run all new tests and verify the expected failures**

Run:

```powershell
node --test --test-name-pattern="version 3 migration|storage, search, backup|HTTP API requires identity|HTTP tenant isolation" test/journal.test.js
```

Expected: FAIL because schema version 4, `resolveUser`, tenant-scoped queries, and authenticated routing do not exist.

- [ ] **Step 5: Build schema version 4 and the guarded legacy migration**

Create `users(id, clerk_user_id UNIQUE, created_at)`. Add non-null `user_id REFERENCES users(id) ON DELETE CASCADE` to all five domain tables. Use `(user_id, date)` as the daily-entry primary key, `(user_id, name)` as the thought-type unique key, and `user_id` as the settings primary key. Add user-leading indexes for thought updates and wishlist dates.

Use these version-4 definitions:

```sql
CREATE TABLE users (id INTEGER PRIMARY KEY, clerk_user_id TEXT NOT NULL UNIQUE CHECK(length(trim(clerk_user_id)) > 0), created_at TEXT NOT NULL);
CREATE TABLE daily_entries (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, date));
CREATE TABLE thought_types (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name)) BETWEEN 1 AND 50), UNIQUE (user_id, name));
CREATE TABLE thoughts (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, type_id INTEGER REFERENCES thought_types(id) ON DELETE SET NULL, title TEXT CHECK(title IS NULL OR length(title) <= 200), content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX thoughts_user_type_updated ON thoughts(user_id, type_id, updated_at DESC);
CREATE TABLE wishlist_items (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200), notes TEXT NOT NULL DEFAULT '', timeframe TEXT NOT NULL CHECK(timeframe = 'custom'), starts_on TEXT NOT NULL, ends_on TEXT NOT NULL CHECK(ends_on >= starts_on), completed_at TEXT, category TEXT NOT NULL DEFAULT 'Uncategorized', progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100), dropped_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX wishlist_user_dates ON wishlist_items(user_id, starts_on, ends_on, id);
CREATE TABLE app_settings (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, appearance_mode TEXT NOT NULL CHECK(appearance_mode IN ('light', 'dark', 'system')), accent_color TEXT NOT NULL CHECK(accent_color IN ('green', 'blue', 'plum', 'terracotta', 'gold')), birth_date TEXT);
```

Before mutation, treat a legacy database as populated when any content table has a row or settings differ from `{ appearanceMode: 'system', accentColor: 'green', birthDate: null }`. Require a non-empty `legacyClerkUserId`, rebuild changed tables in one transaction, preserve existing IDs/content/timestamps, run `PRAGMA foreign_key_check`, then set `user_version = 4`. Versions 1 and 2 first run the existing migrations.

Implement user resolution with one transaction:

```js
const existing = findUser.get(clerkUserId);
if (existing) return existing.id;
const id = Number(createUser.run(clerkUserId, now.toISOString()).lastInsertRowid);
createSettings.run(id, 'system', 'green', null);
return id;
```

- [ ] **Step 6: Scope the complete storage API**

Change every public domain method to take `userId` first. Every runtime select, insert, update, delete, list, aggregate, join, type check, search, settings, and dashboard statement includes `user_id`. Use `WHERE user_id = ? AND id = ?` for record access and tenant ownership in thought-type joins. Ensure `getDashboard(userId, ...)` calls `getStreak(userId, today)`.

The complete public signatures are:

```text
getSettings(userId); updateSettings(userId, settings)
getDailyEntry(userId, date); saveDailyEntry(userId, date, content, now)
listJournalMonth(userId, month); getStreak(userId, today); getDashboard(userId, options)
listThoughtTypes(userId); createThoughtType(userId, name); renameThoughtType(userId, id, name); deleteThoughtType(userId, id)
createThought(userId, input); getThought(userId, id); updateThought(userId, id, input); deleteThought(userId, id); searchThoughts(userId, options)
searchAll(userId, query, today)
createWishlistItem(userId, input); getWishlistItem(userId, id, today); updateWishlistItem(userId, id, input); deleteWishlistItem(userId, id); listWishlistItems(userId, options)
exportBackup(userId, now); restoreBackup(userId, backup)
```

Update each direct-storage test by resolving `user_test` once and passing its internal ID. Update `importDiscordMessages` to `importDiscordMessages(journal, userId, messages, now)`; its CLI resolves `DAYBOOK_LEGACY_CLERK_USER_ID` explicitly.

- [ ] **Step 7: Make backup and restore tenant-only**

Emit schema version 4 and add `WHERE user_id = ?` to all export statements. Emit no Clerk or internal ownership fields. Accept backup versions 1 through 4.

Delete only the restoring user's rows. Insert imported types first and map backup-local IDs to new global IDs:

```js
const typeIds = new Map();
for (const item of backup.thoughtTypes) {
  const result = restoreThoughtType.run(userId, item.name);
  typeIds.set(item.id, Number(result.lastInsertRowid));
}
for (const item of backup.thoughts) {
  restoreThought.run(userId, item.typeId === null ? null : typeIds.get(item.typeId), item.title, item.content, item.createdAt, item.updatedAt);
}
```

Give thoughts and wishlist items fresh global IDs, retain daily dates under `(user_id, date)`, replace only that user's settings, and keep the whole-database safety copy before the replacement transaction.

- [ ] **Step 8: Convert the Node request into the Web Request Clerk expects**

Add a small conversion that copies all headers without consuming the body:

```js
function authenticationRequest(request, origin) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) headers.append(name, item);
  }
  return new Request(new URL(request.url, origin), { method: request.method, headers });
}
```

The production reverse proxy must preserve `Host`, `Origin`, `Referer`, `Sec-Fetch-*`, `User-Agent`, `X-Forwarded-Host`, and `X-Forwarded-Proto` headers; do not synthesize client security headers.

- [ ] **Step 9: Authenticate once and route with the internal user ID**

After recognizing `GET /api/health`, but before reading any protected request body:

```js
const auth = await authenticate(authenticationRequest(request, origin));
for (const [name, value] of auth.headers.entries()) response.setHeader(name, value);
if (auth.headers.getSetCookie) response.setHeader('set-cookie', auth.headers.getSetCookie());
if (auth.kind === 'handshake' || auth.headers.has('location')) {
  response.statusCode = 307;
  return response.end();
}
if (auth.kind === 'signed-out') {
  return sendJson(response, 401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in required.' } });
}
const userId = journal.resolveUser(auth.clerkUserId, new Date());
```

Pass `userId` first to every journal call. Keep all user IDs out of URLs and bodies.

- [ ] **Step 10: Enforce same-origin writes and tenant-safe not-found behavior**

For `POST`, `PUT`, and `DELETE`, reject `request.headers.origin !== origin` before reading JSON:

```js
if (['POST', 'PUT', 'DELETE'].includes(request.method) && request.headers.origin !== origin) {
  return sendJson(response, 403, { error: { code: 'FORBIDDEN_ORIGIN', message: 'Request origin is not allowed.' } });
}
```

Because storage updates/deletes include `userId`, guessed foreign IDs naturally produce the existing `404` mapping.

- [ ] **Step 11: Add security headers and public auth configuration**

Apply these headers to JSON and static responses:

```js
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY'
};
```

Serve `GET /auth/config.js` before API authentication:

```js
response.writeHead(200, { ...securityHeaders, 'Content-Type': 'text/javascript; charset=utf-8' });
response.end(`globalThis.daybookAuthConfig=${JSON.stringify(authPublic)};`);
```

Validate all `authPublic` values through `loadAuthConfig` before constructing the server; this route must never include `secretKey`.

Compose CSP with exact configured origins:

```js
const frontendOrigin = new URL(authPublic.frontendApiUrl).origin;
const accountOrigin = new URL(authPublic.signInUrl).origin;
const csp = `default-src 'self'; script-src 'self' ${frontendOrigin}; style-src 'self'; font-src 'self'; connect-src 'self' ${frontendOrigin} https://api.clerk.com; img-src 'self' data: https:; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${accountOrigin}`;
```

- [ ] **Step 12: Wire startup and run the complete backend verification**

In `startServer`, call `loadAuthConfig`, create the Clerk authenticator, pass public configuration, and pass `legacyClerkUserId: process.env.DAYBOOK_LEGACY_CLERK_USER_ID` to `openJournalDb`. Keep the current loopback host and port for this non-deployment milestone.

```powershell
node --test --test-name-pattern="version 3 migration|storage, search, backup|HTTP API requires identity|HTTP tenant isolation|Discord import" test/journal.test.js
npm test
rg -n "WHERE id = \?|WHERE date = \?|FROM daily_entries|FROM thought_types|FROM thoughts|FROM wishlist_items" journal-db.js
```

Expected: focused and full tests PASS. Inspect every `rg` result: runtime statements must be tenant-scoped; unscoped statements may exist only inside the migration transaction.

- [ ] **Step 13: Commit the complete backend tenant boundary**

```powershell
git add journal-db.js import-discord.js server.js test/journal.test.js
git commit -m "feat: isolate authenticated journal data"
```

---

### Task 3: ClerkJS session bootstrap and account controls

**Files:**
- Modify: `public/index.html:6-47`
- Modify: `public/app.js:1-121,866-908`
- Modify: `public/styles.css`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: `globalThis.daybookAuthConfig`, the ClerkJS global, and `GET /auth/config.js` loaded before the module.
- Produces: `initializeAuthentication(config, clerk)`, `redirectToSignIn(config)`, and authenticated SPA startup.
- Preserves: `sessionStorage` drafts and current hash route across reauthentication.

- [ ] **Step 1: Write failing authentication-bootstrap tests**

Import the new functions and add:

```js
import { initializeAuthentication, redirectToSignIn } from '../public/app.js';

test('browser authentication preserves the route and exposes account controls', async () => {
  const previous = Object.fromEntries(['location', 'sessionStorage'].map((key) => [key, globalThis[key]]));
  const values = new Map();
  globalThis.sessionStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  globalThis.location = { hash: '#/thoughts/7', assign: (url) => values.set('redirect', url) };
  const config = { signInUrl: 'https://accounts.daybook.test/sign-in', userProfileUrl: 'https://accounts.daybook.test/user' };
  try {
    redirectToSignIn(config);
    assert.equal(values.get('daybook:return-hash'), '#/thoughts/7');
    assert.equal(values.get('redirect'), config.signInUrl);

    const accountLink = { hidden: true, href: '' };
    const signOut = { hidden: true, addEventListener(type, handler) { this.handler = handler; } };
    const clerk = { isSignedIn: true, load: async () => {}, signOut: async () => values.set('signedOut', true) };
    await initializeAuthentication(config, clerk, { accountLink, signOut });
    assert.equal(accountLink.href, config.userProfileUrl);
    assert.equal(accountLink.hidden, false);
    assert.equal(signOut.hidden, false);
  } finally {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete globalThis[key] : globalThis[key] = value;
  }
});
```

- [ ] **Step 2: Run the focused test and verify missing exports**

Run:

```powershell
node --test --test-name-pattern="browser authentication" test/journal.test.js
```

Expected: FAIL because the authentication functions do not exist.

- [ ] **Step 3: Load auth configuration and add account controls to the shell**

In `public/index.html`, load configuration before `app.js`:

```html
<script src="/auth/config.js"></script>
<script type="module" src="/app.js"></script>
```

Add these topbar controls:

```html
<a id="account-link" class="account-link" href="#" hidden>Account</a>
<button id="sign-out" class="sign-out" type="button" hidden>Sign out</button>
```

Do not add a custom sign-in form; Clerk Account Portal owns sign-in and profile management.

- [ ] **Step 4: Initialize ClerkJS without a bundler**

In `public/app.js`, add:

```js
export function redirectToSignIn(config) {
  sessionStorage.setItem('daybook:return-hash', location.hash || '#/dashboard');
  location.assign(config.signInUrl);
}

async function loadClerk(config) {
  const script = document.createElement('script');
  script.src = `${config.frontendApiUrl}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`;
  script.crossOrigin = 'anonymous';
  script.dataset.clerkPublishableKey = config.publishableKey;
  const loaded = new Promise((resolve, reject) => {
    script.addEventListener('load', resolve, { once: true });
    script.addEventListener('error', () => reject(new Error('Unable to load sign-in.')), { once: true });
  });
  document.head.append(script);
  await loaded;
  return globalThis.Clerk;
}

export async function initializeAuthentication(config, clerk, controls = {
  accountLink: document.querySelector('#account-link'),
  signOut: document.querySelector('#sign-out')
}) {
  await clerk.load();
  if (!clerk.isSignedIn) return redirectToSignIn(config);
  controls.accountLink.href = config.userProfileUrl;
  controls.accountLink.hidden = false;
  controls.signOut.hidden = false;
  controls.signOut.addEventListener('click', async () => {
    await clerk.signOut();
    location.assign(config.signInUrl);
  });
}
```

Move the existing bottom-of-file startup block into `startApp()`. Auto-start only when `window` and `globalThis.daybookAuthConfig` exist: load Clerk, initialize authentication, restore `daybook:return-hash`, then load settings and render the route. This keeps module-only unit imports deterministic.

- [ ] **Step 5: Preserve drafts and redirect on API `401`**

In `api`, before constructing the ordinary error:

```js
if (response.status === 401 && globalThis.daybookAuthConfig) {
  redirectToSignIn(globalThis.daybookAuthConfig);
  throw new Error('Sign in required. Your draft is still saved in this browser.');
}
```

Do not clear any `daybook:journal:*` or `daybook:thought:*` session keys. Change successful autosave status text from `Saved locally` to `Saved securely` and update matching tests/CSS state selectors.

- [ ] **Step 6: Style the account controls with existing tokens**

Add one compact `.account-link, .sign-out` rule using existing font, border, focus, and 44-pixel target patterns. Do not introduce an avatar component, dropdown, or new design system.

- [ ] **Step 7: Run browser-unit and full tests**

Run:

```powershell
node --test --test-name-pattern="browser authentication|autosaver|shared shell" test/journal.test.js
npm test
```

Expected: focused tests and the full suite PASS; static shell tests confirm `/auth/config.js`, account link, and sign-out controls exist.

- [ ] **Step 8: Commit browser authentication**

```powershell
git add public/index.html public/app.js public/styles.css test/journal.test.js
git commit -m "feat: add Clerk login and account controls"
```

---

### Task 4: Local setup documentation and final verification

**Files:**
- Create: `.env.example`
- Create: `README.md`
- Modify: `.gitignore`
- Modify: `package.json`
- Modify: `docs/superpowers/specs/2026-09-09-saas-auth-tenancy-design.md`

**Interfaces:**
- Consumes: Clerk development-instance values and the existing `npm start` command.
- Produces: a repeatable local setup and a recorded manual acceptance checklist.

- [ ] **Step 1: Ignore secrets and provide the exact configuration shape**

Add `.env` to `.gitignore`. Create `.env.example`:

```dotenv
CLERK_PUBLISHABLE_KEY=pk_test_example
CLERK_SECRET_KEY=sk_test_example
CLERK_FRONTEND_API_URL=https://example.clerk.accounts.dev
CLERK_SIGN_IN_URL=https://accounts.example.test/sign-in
CLERK_USER_PROFILE_URL=https://accounts.example.test/user
DAYBOOK_ORIGIN=http://127.0.0.1:4317
# Set this only when assigning an existing populated database:
# DAYBOOK_LEGACY_CLERK_USER_ID=user_from_clerk_dashboard
```

Explain in comments or `README.md` that the legacy owner variable may be omitted only for a new or genuinely empty database.

- [ ] **Step 2: Load optional local environment configuration using Node 22**

Change scripts to:

```json
{
  "start": "node --env-file-if-exists=.env server.js",
  "test": "node --test test/journal.test.js"
}
```

Keep `start.cmd` invoking Node through the existing local workflow, but ensure it uses the same `--env-file-if-exists=.env` flag.

- [ ] **Step 3: Document Clerk dashboard and local setup**

Create `README.md` with these executable sections:

1. Create a Clerk development application.
2. Enable Google and email verification code; disable passwords, SMS, and Organizations.
3. Enable Account Portal and copy its sign-in and user-profile URLs.
4. Copy `.env.example` to `.env` and replace every example value from Clerk's API Keys and Account Portal pages.
5. For an existing populated `data/journal.db`, create its owner in the Clerk dashboard, copy the resulting `user_...` ID, and set `DAYBOOK_LEGACY_CLERK_USER_ID` before the first version-4 startup.
6. Run `npm install`, `npm test`, and `npm start`.
7. Never deploy a Clerk development instance or commit `.env`.

- [ ] **Step 4: Run automated final verification**

Run:

```powershell
npm test
git diff --check
git status --short
```

Expected: all tests PASS, `git diff --check` prints nothing, and only the intended documentation/configuration files are uncommitted.

- [ ] **Step 5: Perform the Clerk development-instance smoke check**

Using a test email and Google account representing the same verified email:

1. Open `http://127.0.0.1:4317` signed out and confirm redirect to Account Portal.
2. Sign in with an email verification code and confirm return to the original Daybook hash route.
3. Create a journal draft, let it save, and confirm refresh preserves the authenticated data.
4. Sign out from the topbar and confirm protected APIs return `401`.
5. Sign in with Google using the same verified email and confirm Clerk links to the same Daybook account.
6. Leave a journal edit pending, invalidate the session, trigger save, reauthenticate, and confirm the `sessionStorage` draft remains.
7. Open Account and confirm Clerk's hosted profile page loads.
8. Confirm another Clerk test user sees an empty private account and cannot retrieve the first user's guessed thought or wishlist IDs.

- [ ] **Step 6: Record acceptance and commit documentation**

Change the design spec status to `Implemented and verified locally` only after Steps 4 and 5 pass. Add a short `Verification` note with the date, automated test count, and the eight manual checks above.

```powershell
git add .env.example .gitignore README.md package.json start.cmd docs/superpowers/specs/2026-09-09-saas-auth-tenancy-design.md
git commit -m "docs: add Clerk setup and verification"
```

- [ ] **Step 7: Inspect the complete branch**

Run:

```powershell
git log --oneline --decorate origin/main..HEAD
git diff --stat origin/main...HEAD
git status --short --branch
```

Expected: only the SaaS authentication/tenant-isolation commits are listed, the worktree is clean, and `main` remains untouched.
