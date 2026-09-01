# Local Journal Web Application Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a private, offline, single-user journal website with daily entries, categorized thoughts, time-bounded wishlist items, and safe JSON backup/restore.

**Architecture:** A native HTML/CSS/JavaScript browser interface talks to a Node HTTP server bound only to loopback. One deep `journal-db.js` module owns SQLite schema, prepared statements, derived state, transactions, and backup behavior; no framework or repository layer is introduced.

**Tech Stack:** Node.js 22+, `better-sqlite3` 13.0.3, SQLite, native browser modules, CSS, and `node:test`.

**Spec:** `docs/superpowers/specs/2026-09-02-journal-web-app-design.md`

## Global Constraints

- Bind only to `127.0.0.1` on port `4317`; fail with an actionable message if the port is occupied.
- Use native Node/browser features and exactly one runtime dependency: `better-sqlite3` 13.0.3.
- Store date-only values as local `YYYY-MM-DD`; store timestamps as ISO 8601 UTC strings.
- Keep journal and thought content as plain text and render it with DOM text/value properties, never `innerHTML`.
- Autosave after 700 ms, retain pending editor drafts in `sessionStorage`, and warn before unload while a save is pending.
- Cap ordinary JSON bodies at 2 MB and restore bodies at 50 MB.
- Use the approved Paper Journal tokens: `#F7F3EB`, `#FFFDF8`, `#203029`, `#315C4A`, `#66716B`, and `#D7D0C5`.
- Self-host Newsreader and Plus Jakarta Sans; the application must work without internet access.
- Keep all automated checks in one `test/journal.test.js` file using `node:test`.
- Do not add accounts, cloud sync, rich text, attachments, mood tracking, notifications, AI, analytics, dark mode, or browser automation.

## File Map

| File | Responsibility |
|---|---|
| `package.json`, `package-lock.json` | Runtime floor, scripts, pinned SQLite dependency |
| `server.js` | Static serving, local JSON interface, validation envelope, startup |
| `journal-db.js` | Schema, persistence, queries, derived state, transactions, backups |
| `start.cmd` | One-click Windows startup |
| `public/index.html` | Semantic shell and four screen containers |
| `public/app.js` | Hash navigation, rendering, forms, autosave, client feedback |
| `public/styles.css` | Approved Paper Journal tokens, responsive layout, focus/motion rules |
| `public/fonts/*` | Two variable fonts and their OFL license files |
| `test/journal.test.js` | Database and HTTP integration checks against temporary files |

---

### Task 1: Runnable Local Foundation

**Files:**
- Create: `package.json`
- Create: `package-lock.json`
- Create: `journal-db.js`
- Create: `server.js`
- Create: `start.cmd`
- Create: `public/index.html`
- Create: `public/app.js`
- Create: `public/styles.css`
- Create: `test/journal.test.js`

**Interfaces:**
- Produces: `openJournalDb({ filePath, beforeRestorePath }): JournalDb`
- Produces: `JournalDb.beforeRestorePath: string`
- Produces: `JournalDb.close(): void`
- Produces: `createServer({ journal, publicDir }): http.Server`
- Produces: `startServer({ port = 4317, host = '127.0.0.1' }): Promise<http.Server>`

- [ ] **Step 1: Define the package and install the one dependency**

Create `package.json` exactly as follows:

```json
{
  "name": "daybook",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22" },
  "scripts": {
    "start": "node server.js",
    "test": "node --test test/journal.test.js"
  },
  "dependencies": {
    "better-sqlite3": "13.0.3"
  }
}
```

Run: `npm.cmd install`

Expected: `package-lock.json` is generated and `npm.cmd ls better-sqlite3` reports `13.0.3`.

- [ ] **Step 2: Write the failing foundation test**

Create `test/journal.test.js` with shared temporary-file cleanup and this first test:

```js
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openJournalDb } from '../journal-db.js';
import { createServer } from '../server.js';

async function withTempDir(run) {
  const dir = await mkdtemp(path.join(tmpdir(), 'daybook-'));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function withServer(journal, run) {
  const publicDir = path.resolve('public');
  const server = createServer({ journal, publicDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('foundation creates a database and serves health plus the app shell', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({
      filePath: path.join(dir, 'journal.db'),
      beforeRestorePath: path.join(dir, 'journal-before-restore.db')
    });
    await withServer(journal, async (origin) => {
      const health = await fetch(`${origin}/api/health`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { ok: true });
      const page = await fetch(origin);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /Daybook/);
    });
    journal.close();
    assert.ok(await readFile(path.join(dir, 'journal.db')));
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npm.cmd test`

Expected: FAIL because `journal-db.js` and `server.js` do not exist.

- [ ] **Step 4: Implement the minimum database and server shell**

In `journal-db.js`, open one connection, enable foreign keys, set `user_version = 1`, and expose only the connection-closing behavior for now:

```js
import Database from 'better-sqlite3';

export function openJournalDb({ filePath, beforeRestorePath }) {
  const sqlite = new Database(filePath);
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('user_version = 1');
  return {
    beforeRestorePath,
    close() {
      sqlite.close();
    }
  };
}
```

In `server.js`, implement:

```js
export function createServer({ journal, publicDir })
export async function startServer({ port = 4317, host = '127.0.0.1' } = {})
```

Required behavior:

- `GET /api/health` returns status `200` and `{ "ok": true }`.
- `GET /` serves `public/index.html` with `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data:`.
- Static paths are resolved inside `publicDir`; encoded traversal returns `404`.
- Unknown `/api/*` paths return the documented JSON `404` envelope.
- When run directly, create `data/`, open `data/journal.db`, listen on `127.0.0.1:4317`, print the URL, and use `spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' })` to open the default browser.
- A listen `EADDRINUSE` error prints `Port 4317 is already in use. Close the other process and run start.cmd again.` and exits non-zero.

Create a semantic initial shell in `public/index.html` containing `Daybook`, a skip link, primary navigation, `<main id="app" tabindex="-1">`, and `<div id="status" role="status" aria-live="polite">`. Keep `public/app.js` and `public/styles.css` valid but minimal.

Create `start.cmd`:

```bat
@echo off
cd /d "%~dp0"
node server.js
if errorlevel 1 pause
```

- [ ] **Step 5: Add the traversal and CSP assertions, then run the foundation test**

Append inside the existing foundation test:

```js
const blocked = await fetch(`${origin}/..%2Fpackage.json`);
assert.equal(blocked.status, 404);
assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
```

Run: `npm.cmd test`

Expected: PASS with one test.

- [ ] **Step 6: Commit the runnable foundation**

```bash
git add package.json package-lock.json journal-db.js server.js start.cmd public test
git commit -m "feat: add local journal foundation"
```

---

### Task 2: Daily Journal Vertical Slice

**Files:**
- Modify: `journal-db.js`
- Modify: `server.js`
- Modify: `public/index.html`
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Modify: `test/journal.test.js`

**Interfaces:**
- Consumes: `openJournalDb`, `createServer`
- Produces: `DailyEntry = { date: string, content: string, createdAt: string | null, updatedAt: string | null }`
- Produces: `JournalDb.getDailyEntry(date: string): DailyEntry`
- Produces: `JournalDb.saveDailyEntry(date: string, content: string, now: Date): DailyEntry`
- Produces: `JournalDb.listJournalMonth(month: string): string[]`
- Produces: `JournalDb.getStreak(today: string): { count: number, endsOn: string | null }`
- Produces: `createAutosaver({ draftKey: string, save: (value) => Promise<void>, onStatus: (status) => void, delay: number }): { input(value), flush(), restore(), hasPending() }`
- Produces: `readJsonBody(request, maxBytes = 2 * 1024 * 1024): Promise<object>`

- [ ] **Step 1: Write failing database tests for entries and streaks**

Append a test that creates a fresh database and asserts:

```js
const first = journal.saveDailyEntry('2026-09-01', 'First day', new Date('2026-09-01T10:00:00Z'));
assert.equal(first.content, 'First day');
assert.equal(journal.getDailyEntry('2026-09-01').content, 'First day');
journal.saveDailyEntry('2026-09-01', 'Edited day', new Date('2026-09-01T11:00:00Z'));
assert.equal(journal.getDailyEntry('2026-09-01').content, 'Edited day');
journal.saveDailyEntry('2026-09-02', 'Second day', new Date('2026-09-02T10:00:00Z'));
assert.deepEqual(journal.listJournalMonth('2026-09'), ['2026-09-01', '2026-09-02']);
assert.deepEqual(journal.getStreak('2026-09-02'), { count: 2, endsOn: '2026-09-02' });
assert.deepEqual(journal.getStreak('2026-09-03'), { count: 2, endsOn: '2026-09-02' });
assert.deepEqual(journal.getStreak('2026-09-04'), { count: 0, endsOn: null });
```

Also assert invalid date `2026-02-30` throws a validation error and an entry containing only whitespace does not count toward the month or streak.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test --test-name-pattern="daily journal" test/journal.test.js`

Expected: FAIL because `saveDailyEntry` is not a function.

- [ ] **Step 3: Implement the daily-entry schema and methods**

Create `daily_entries` during database initialization:

```sql
CREATE TABLE IF NOT EXISTS daily_entries (
  date TEXT PRIMARY KEY,
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

Use one prepared upsert with `ON CONFLICT(date) DO UPDATE`, preserve `created_at`, and update `updated_at`. Validate dates with strict parse-and-round-trip logic rather than a regex alone. Implement streak lookup by reading non-empty dates descending and counting consecutive UTC date-only values ending today or yesterday according to the spec.

- [ ] **Step 4: Add daily journal HTTP checks before implementing routes**

Add assertions through `withServer`:

```js
const saved = await fetch(`${origin}/api/journal/2026-09-02`, {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ content: 'A local day' })
});
assert.equal(saved.status, 200);
assert.equal((await saved.json()).content, 'A local day');
assert.equal((await fetch(`${origin}/api/journal/2026-09-02`).then((r) => r.json())).content, 'A local day');
assert.equal((await fetch(`${origin}/api/journal/2026-02-30`)).status, 400);
```

Run: `node --test --test-name-pattern="daily journal" test/journal.test.js`

Expected: FAIL with HTTP `404` before routes are added.

- [ ] **Step 5: Implement journal routes and the browser screen**

Add the four documented journal routes. Implement `readJsonBody` by requiring `application/json`, counting streamed bytes before concatenation, parsing UTF-8 once, and mapping invalid content type, oversized input, and syntax errors to the documented envelopes. The missing-entry response is:

```json
{ "date": "2026-09-02", "content": "", "createdAt": null, "updatedAt": null }
```

In `public/app.js` implement hash parsing and these exact functions:

```js
function renderJournal(date)
function createAutosaver({ draftKey, save, onStatus, delay = 700 })
function api(path, options = {})
function localDateString(date = new Date())
```

`createAutosaver` writes every input value to `sessionStorage`, allows only one request in flight, schedules one follow-up save with the newest value, clears only the matching confirmed draft, and exposes `hasPending()` for `beforeunload`. Render the entry with a labeled `<textarea>`, previous/next controls, calendar button, streak, word count, and the three save states. Use `.value` and `.textContent` for user data.

Add the initial approved Paper Journal tokens to `public/styles.css`; defer final typography assets and visual polish to Task 6.

- [ ] **Step 6: Run tests and manually verify draft recovery**

Run: `npm.cmd test`

Expected: all automated tests pass.

Run: `npm.cmd start`

Manual check:

1. Type into today's entry and see `Saving` then `Saved locally`.
2. Stop the server, type again, and see `Save failed` with the text retained after page refresh.
3. Restart the server, use Retry, and see the draft persist to SQLite.

- [ ] **Step 7: Commit the daily journal slice**

```bash
git add journal-db.js server.js public test/journal.test.js
git commit -m "feat: add daily journal and autosave"
```

---

### Task 3: Thoughts and Custom Types Vertical Slice

**Files:**
- Modify: `journal-db.js`
- Modify: `server.js`
- Modify: `public/index.html`
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Modify: `test/journal.test.js`

**Interfaces:**
- Consumes: `createAutosaver`, `api`, `readJsonBody`, `openJournalDb`, `createServer`
- Produces: `ThoughtType = { id: number, name: string }`
- Produces: `Thought = { id: number, typeId: number | null, typeName: string, title: string | null, content: string, createdAt: string, updatedAt: string }`
- Produces: `ThoughtInput = { typeId: number | null, title: string | null, content: string, now: Date }`
- Produces: `JournalDb.listThoughtTypes(): ThoughtType[]`
- Produces: `JournalDb.createThoughtType(name: string): ThoughtType`, `renameThoughtType(id: number, name: string): ThoughtType`, `deleteThoughtType(id: number): void`
- Produces: `JournalDb.createThought(input: ThoughtInput): Thought`, `getThought(id: number): Thought | null`, `updateThought(id: number, input: ThoughtInput): Thought`, `deleteThought(id: number): void`
- Produces: `JournalDb.searchThoughts({ query: string, typeId: number | null }): Thought[]`

- [ ] **Step 1: Write failing thoughts/type tests**

Append a test with these assertions:

```js
const love = journal.createThoughtType('Love');
assert.throws(() => journal.createThoughtType('love'), /already exists/i);
const thought = journal.createThought({
  typeId: love.id,
  title: 'Letting go',
  content: 'I keep replaying this conversation.',
  now: new Date('2026-09-02T12:00:00Z')
});
assert.equal(journal.searchThoughts({ query: 'REPLAYING', typeId: love.id })[0].id, thought.id);
journal.deleteThoughtType(love.id);
assert.equal(journal.getThought(thought.id).typeId, null);
assert.equal(journal.getThought(thought.id).typeName, 'Uncategorized');
```

Also assert blank names, names over 50 characters, titles over 200 characters, and absent type IDs are rejected.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test --test-name-pattern="thoughts" test/journal.test.js`

Expected: FAIL because `createThoughtType` is not a function.

- [ ] **Step 3: Implement thoughts schema and persistence**

Add:

```sql
CREATE TABLE IF NOT EXISTS thought_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 50)
);
CREATE TABLE IF NOT EXISTS thoughts (
  id INTEGER PRIMARY KEY,
  type_id INTEGER REFERENCES thought_types(id) ON DELETE SET NULL,
  title TEXT CHECK(title IS NULL OR length(title) <= 200),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS thoughts_type_updated ON thoughts(type_id, updated_at DESC);
```

Implement case-insensitive title/content search with prepared `LIKE` parameters. Escape `%`, `_`, and `\` so search text is treated literally. Return newest-updated thoughts first and synthesize `typeName: 'Uncategorized'` for null references.

- [ ] **Step 4: Add failing HTTP checks, then implement all thought/type routes**

Test create type, create thought, combined query/type filtering, rename, category deletion, and thought deletion through the documented paths. Duplicate type creation must return:

```json
{ "error": { "code": "duplicate_type", "message": "A thought type with this name already exists." } }
```

Run the focused test before routes and expect `404`; implement routes and rerun until PASS.

- [ ] **Step 5: Implement Thoughts and Settings screens**

Add hash variants `#/thoughts`, `#/thoughts/new`, and `#/thoughts/:id`. Implement:

```js
function renderThoughtList({ query = '', typeId = '' } = {})
function renderThoughtEditor(id = 'new')
function renderSettings()
```

Rules:

- The list includes a labeled search field, labeled type filter, title/first-line label, type, and updated date.
- A new thought stays only in `sessionStorage` until its first autosave `POST`; then replace the hash with its returned ID and use `PUT` afterward.
- Existing thoughts reuse `createAutosaver` with a per-ID draft key.
- Delete requires native `<dialog>` confirmation and returns focus to the list.
- Settings supports create, rename, and delete type actions. Deleting a type states that writing will become Uncategorized.

- [ ] **Step 6: Run automated and manual checks**

Run: `npm.cmd test`

Expected: all tests pass.

Manual check: create Love and Work, write a thought, search with different casing, filter by Love, delete Love, and confirm the thought remains under Uncategorized.

- [ ] **Step 7: Commit the thoughts slice**

```bash
git add journal-db.js server.js public test/journal.test.js
git commit -m "feat: add searchable categorized thoughts"
```

---

### Task 4: Wishlist Vertical Slice

**Files:**
- Modify: `journal-db.js`
- Modify: `server.js`
- Modify: `public/index.html`
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Modify: `test/journal.test.js`

**Interfaces:**
- Consumes: `api`, `readJsonBody`, `openJournalDb`, `createServer`
- Produces: `WishlistItem = { id: number, title: string, notes: string, timeframe: 'day' | 'week' | 'year' | 'custom', startsOn: string, endsOn: string, completedAt: string | null, createdAt: string, updatedAt: string, state: 'upcoming' | 'active' | 'overdue' | 'complete' }`
- Produces: `WishlistInput = { title: string, notes: string, timeframe: 'day' | 'week' | 'year' | 'custom', startsOn: string, endsOn: string | null, completedAt: string | null, now: Date }`
- Produces: `JournalDb.createWishlistItem(input: WishlistInput): WishlistItem`, `updateWishlistItem(id: number, input: WishlistInput): WishlistItem`, `deleteWishlistItem(id: number): void`
- Produces: `JournalDb.getWishlistItem(id: number, today: string): WishlistItem | null`, `listWishlistItems({ timeframe: string, today: string }): WishlistItem[]`
- Produces: `presetEndDate(timeframe, startsOn): string` and `wishlistState(item, today): 'upcoming' | 'active' | 'overdue' | 'complete'` as named exports for direct date-rule testing

- [ ] **Step 1: Write failing date and state tests**

Add exact assertions:

```js
assert.equal(presetEndDate('day', '2026-09-02'), '2026-09-02');
assert.equal(presetEndDate('week', '2026-09-02'), '2026-09-08');
assert.equal(presetEndDate('year', '2024-02-29'), '2025-02-28');
assert.equal(wishlistState({ startsOn: '2026-09-03', endsOn: '2026-09-05', completedAt: null }, '2026-09-02'), 'upcoming');
assert.equal(wishlistState({ startsOn: '2026-09-02', endsOn: '2026-09-05', completedAt: null }, '2026-09-02'), 'active');
assert.equal(wishlistState({ startsOn: '2026-08-30', endsOn: '2026-09-01', completedAt: null }, '2026-09-02'), 'overdue');
assert.equal(wishlistState({ startsOn: '2026-08-30', endsOn: '2026-09-01', completedAt: '2026-09-01T10:00:00Z' }, '2026-09-02'), 'complete');
```

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test --test-name-pattern="wishlist" test/journal.test.js`

Expected: FAIL because the named exports do not exist.

- [ ] **Step 3: Implement date helpers, schema, and database methods**

Use UTC arithmetic internally for date-only strings so operating-system offsets cannot shift dates:

```js
function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
```

For `year`, advance `setUTCFullYear(current + 1)` and then subtract one day. Add:

```sql
CREATE TABLE IF NOT EXISTS wishlist_items (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
  notes TEXT NOT NULL DEFAULT '',
  timeframe TEXT NOT NULL CHECK(timeframe IN ('day', 'week', 'year', 'custom')),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL CHECK(ends_on >= starts_on),
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS wishlist_timeframe_dates ON wishlist_items(timeframe, starts_on, ends_on);
```

Preset creation ignores a supplied `endsOn` and derives it. Custom creation requires a valid `endsOn >= startsOn`. Return camelCase objects with derived `state`.

- [ ] **Step 4: Add failing HTTP checks, implement routes, and rerun**

Test `POST /api/wishlist`, timeframe filtering, completion by `PUT`, invalid custom ranges, and deletion. Implement the three documented wishlist paths and return `400 invalid_date_range` for reversed custom dates.

Run: `node --test --test-name-pattern="wishlist" test/journal.test.js`

Expected after implementation: PASS.

- [ ] **Step 5: Implement the Wishlist screen**

Add `#/wishlist` and implement:

```js
function renderWishlist(timeframe = 'day')
function openWishlistDialog(item = null)
```

Use Day, Week, Year, and Custom tabs. The dialog contains labeled native date inputs, hides/disables `endsOn` for presets, and shows the calculated range before saving. Group items by `active`, `upcoming`, `overdue`, then `complete`; include both text and styling for state. Completion is a checkbox with an accessible label. Edit and delete use the same dialog/confirmation patterns as Thoughts.

- [ ] **Step 6: Run automated and manual checks**

Run: `npm.cmd test`

Expected: all tests pass.

Manual check: create one item in each timeframe, use a future custom start, complete an overdue item, reload, and verify tabs/states persist.

- [ ] **Step 7: Commit the wishlist slice**

```bash
git add journal-db.js server.js public test/journal.test.js
git commit -m "feat: add timeframe wishlist"
```

---

### Task 5: Versioned Backup and Atomic Restore

**Files:**
- Modify: `journal-db.js`
- Modify: `server.js`
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Modify: `test/journal.test.js`

**Interfaces:**
- Consumes: all four table interfaces, `JournalDb.beforeRestorePath`, and `readJsonBody`
- Produces: `BackupDailyEntry = { date: string, content: string, createdAt: string, updatedAt: string }`
- Produces: `BackupThought = { id: number, typeId: number | null, title: string | null, content: string, createdAt: string, updatedAt: string }`
- Produces: `BackupWishlistItem = { id: number, title: string, notes: string, timeframe: 'day' | 'week' | 'year' | 'custom', startsOn: string, endsOn: string, completedAt: string | null, createdAt: string, updatedAt: string }`
- Produces: `BackupV1 = { schemaVersion: 1, exportedAt: string, dailyEntries: BackupDailyEntry[], thoughtTypes: ThoughtType[], thoughts: BackupThought[], wishlistItems: BackupWishlistItem[] }`
- Produces: `JournalDb.exportBackup(now: Date): BackupV1`
- Produces: `JournalDb.restoreBackup(backup: BackupV1): Promise<{ dailyEntries: number, thoughtTypes: number, thoughts: number, wishlistItems: number }>`

- [ ] **Step 1: Write failing backup round-trip and rollback tests**

Populate all four tables, call `exportBackup(new Date('2026-09-02T12:00:00Z'))`, and assert:

```js
assert.equal(backup.schemaVersion, 1);
assert.equal(backup.exportedAt, '2026-09-02T12:00:00.000Z');
assert.equal(backup.dailyEntries.length, 1);
assert.equal(backup.thoughtTypes.length, 1);
assert.equal(backup.thoughts.length, 1);
assert.equal(backup.wishlistItems.length, 1);
```

Restore into a second temporary database and assert its exported table arrays deep-equal the first export after ignoring `exportedAt`. Then attempt restore with a thought referencing absent `typeId: 999`, assert rejection, and assert the second database export is unchanged. Assert `journal-before-restore.db` exists after a restore attempt that passed validation.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test --test-name-pattern="backup" test/journal.test.js`

Expected: FAIL because `exportBackup` is not a function.

- [ ] **Step 3: Implement versioned export, validation, safety backup, and transaction**

Define the exact JSON shape:

```js
{
  schemaVersion: 1,
  exportedAt: '2026-09-02T12:00:00.000Z',
  dailyEntries: [],
  thoughtTypes: [],
  thoughts: [],
  wishlistItems: []
}
```

Validation must reject unknown schema versions, non-arrays, duplicate IDs/dates/type names, invalid dates/timestamps, missing references, invalid timeframes, reversed ranges, oversized strings, and non-object records before any mutation.

Implement restore ordering:

```js
await rm(beforeRestorePath, { force: true });
await sqlite.backup(beforeRestorePath);
replaceAllTransaction(validatedBackup);
```

`replaceAllTransaction` deletes child tables before parent tables, inserts parent tables before child tables, preserves IDs, and runs as one `better-sqlite3` transaction. The verified current backup interface is `sqlite.backup(destination) -> Promise`; do not copy a live WAL database with `copyFile`.

- [ ] **Step 4: Add request-size tests and backup/restore route tests**

Test that:

- `GET /api/backup` returns an attachment named `daybook-2026-09-02.json` and `schemaVersion: 1`.
- Valid `POST /api/restore` returns counts.
- Invalid restore returns `400 invalid_backup` without mutation.
- An ordinary JSON request over 2 MB and restore request over 50 MB return `413 request_too_large`.
- A non-JSON write returns `400 invalid_content_type`.

Run the focused test before routes and expect failure.

- [ ] **Step 5: Implement the body reader and routes**

Reuse `readJsonBody(request, maxBytes)` from Task 2. Keep its 2 MB default for ordinary writes and pass `50 * 1024 * 1024` for restore.

`GET /api/backup` serializes the export with two-space indentation. `POST /api/restore` awaits the database safety backup and transaction before returning counts.

- [ ] **Step 6: Add Settings backup/restore behavior**

Export uses a normal download link to `/api/backup`. Restore uses a labeled file input accepting `.json`; read the file in the browser, verify the four arrays exist, display exact counts, require confirmation, then send the original parsed object. Server validation remains authoritative. Show success inline and reload current screens only after success.

- [ ] **Step 7: Run tests and manually prove failure safety**

Run: `npm.cmd test`

Expected: all tests pass.

Manual check: export, create another entry, restore the export, verify the extra entry disappears, and verify `data/journal-before-restore.db` exists. Try a malformed JSON file and verify current data remains.

- [ ] **Step 8: Commit backup and restore**

```bash
git add journal-db.js server.js public test/journal.test.js
git commit -m "feat: add safe journal backup and restore"
```

---

### Task 6: Approved Paper Journal Polish and Final Acceptance

**Files:**
- Create: `public/fonts/Newsreader-Variable.ttf`
- Create: `public/fonts/PlusJakartaSans-Variable.ttf`
- Create: `public/fonts/OFL-Newsreader.txt`
- Create: `public/fonts/OFL-Plus-Jakarta-Sans.txt`
- Modify: `public/index.html`
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Modify: `test/journal.test.js`

**Interfaces:**
- Consumes: all browser render functions, `createAutosaver`, and every HTTP path
- Produces: the approved responsive Paper Journal experience at 375, 768, 1024, and 1440 px
- Produces: stable semantic hooks `#primary-nav`, `#app`, `#status`, `.skip-link`, and `[data-route]`

- [ ] **Step 1: Add an automated static-shell accessibility check before polish**

Append:

```js
test('app shell exposes navigation, skip target, status, and self-hosted fonts', async () => {
  const html = await readFile(path.resolve('public/index.html'), 'utf8');
  const css = await readFile(path.resolve('public/styles.css'), 'utf8');
  assert.match(html, /class="skip-link"/);
  assert.match(html, /id="primary-nav"/);
  assert.match(html, /id="app"[^>]*tabindex="-1"/);
  assert.match(html, /id="status"[^>]*aria-live="polite"/);
  assert.match(css, /@font-face[\s\S]*Newsreader/);
  assert.match(css, /@font-face[\s\S]*Plus Jakarta Sans/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /:focus-visible/);
});
```

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `node --test --test-name-pattern="app shell" test/journal.test.js`

Expected: FAIL until the final font and accessibility CSS are present.

- [ ] **Step 3: Download and self-host the two variable fonts and licenses**

Use the official Google Fonts repository:

```powershell
New-Item -ItemType Directory -Force -Path public\fonts
Invoke-WebRequest 'https://raw.githubusercontent.com/google/fonts/main/ofl/newsreader/Newsreader%5Bopsz%2Cwght%5D.ttf' -OutFile 'public\fonts\Newsreader-Variable.ttf'
Invoke-WebRequest 'https://raw.githubusercontent.com/google/fonts/main/ofl/newsreader/OFL.txt' -OutFile 'public\fonts\OFL-Newsreader.txt'
Invoke-WebRequest 'https://raw.githubusercontent.com/google/fonts/main/ofl/plusjakartasans/PlusJakartaSans%5Bwght%5D.ttf' -OutFile 'public\fonts\PlusJakartaSans-Variable.ttf'
Invoke-WebRequest 'https://raw.githubusercontent.com/google/fonts/main/ofl/plusjakartasans/OFL.txt' -OutFile 'public\fonts\OFL-Plus-Jakarta-Sans.txt'
```

Verify all four files are non-empty and no stylesheet references `fonts.googleapis.com` or any other remote URL.

- [ ] **Step 4: Implement the approved design tokens and typography**

Start `public/styles.css` with:

```css
@font-face {
  font-family: "Newsreader";
  src: url("/fonts/Newsreader-Variable.ttf") format("truetype");
  font-weight: 400 600;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Plus Jakarta Sans";
  src: url("/fonts/PlusJakartaSans-Variable.ttf") format("truetype");
  font-weight: 400 700;
  font-style: normal;
  font-display: swap;
}
:root {
  --paper: #f7f3eb;
  --surface: #fffdf8;
  --ink: #203029;
  --accent: #315c4a;
  --muted: #66716b;
  --border: #d7d0c5;
  --save-ok: #4f795f;
  --danger: #9b3f3f;
  --reading: "Newsreader", Georgia, serif;
  --ui: "Plus Jakarta Sans", "Segoe UI", sans-serif;
}
```

Apply the approved layout: floating bordered navigation, restrained paper shadow, desktop date rail, dominant writing surface, consistent SVG icons, 44 px touch targets, 150–200 ms color/border transitions, and no layout-shifting hover transforms. Use the exact friendly copy from the spec.

- [ ] **Step 5: Complete semantic navigation and responsive behavior**

Ensure:

- The skip link targets `#app` and becomes visible on focus.
- Active hash navigation sets `aria-current="page"`.
- Dialogs have headings, descriptions, initial focus, Escape close, and focus return.
- The autosave status updates the existing polite live region without moving the editor.
- Destructive errors use text plus the danger color.
- At `max-width: 760px`, date rails stack above content, navigation becomes a labeled menu button, dialogs fit the viewport, and no element creates horizontal scrolling.
- `@media (prefers-reduced-motion: reduce)` removes transitions and smooth scrolling.

- [ ] **Step 6: Run the complete automated suite**

Run: `npm.cmd test`

Expected: every database, HTTP, restore, and static-shell test passes with no warnings or open handles.

- [ ] **Step 7: Run final manual acceptance on the real local database**

Run: `start.cmd`

Verify at browser widths 375, 768, 1024, and 1440 px:

1. Journal autosave, failure recovery, calendar markers, previous/next dates, and streak.
2. Thoughts create/edit/autosave/search/filter/type deletion.
3. Wishlist preset/custom dates, completion, derived state, edit, and delete.
4. Backup download, preview, restore, rejection, and safety database copy.
5. Keyboard-only navigation, visible focus, skip link, dialog focus return, and live save feedback.
6. Browser developer tools show no requests to non-local origins and no console errors.
7. Another device on the LAN cannot connect to port `4317`.

- [ ] **Step 8: Commit the approved experience**

```bash
git add public test/journal.test.js
git commit -m "feat: polish accessible Paper Journal interface"
```

## Final Verification Gate

Run all of the following before claiming completion:

```powershell
npm.cmd test
git diff --check
git status --short
```

Expected: tests pass, `git diff --check` has no output, and `git status --short` is empty after the final commit.
