# Daybook Full Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the approved responsive Daybook redesign with preserved existing data, richer wishlist records, dashboard/search features, persisted appearance settings, tests, and a pull request from `feature/daybook-redesign`.

**Architecture:** Extend the existing `journal-db.js` deep module, `server.js` HTTP adapter, and vanilla `public/app.js` SPA without adding a framework or dependency. SQLite migration and strict backup compatibility land before the UI consumes the new settings, search, dashboard, and wishlist fields.

**Tech Stack:** Node.js 22+, `node:http`, `node:test`, `better-sqlite3` 13.0.3, SQLite, native HTML/CSS/JavaScript modules.

**Spec:** `docs/superpowers/specs/2026-09-07-daybook-redesign-design.md`

## Global Constraints

- Keep the app private, offline, single-user, and bound only to `127.0.0.1`.
- Add no frontend framework, CSS framework, chart library, search index, or runtime dependency.
- Preserve current hash routes, autosave, draft recovery, backup safety copy, CSP, body limits, prepared statements, and structured error envelope.
- Store local dates as `YYYY-MM-DD`, timestamps as canonical UTC ISO 8601 strings, wishlist progress as an integer from 0 through 100, and appearance choices from fixed allowlists.
- Render stored text through DOM `textContent`; never interpolate user content as HTML.
- Keep all changes on `feature/daybook-redesign`; never push implementation commits to `main`.

---

### Task 1: Version-2 SQLite migration and wishlist domain

**Files:**
- Modify: `journal-db.js`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: `openJournalDb({ filePath, beforeRestorePath })` and current wishlist CRUD.
- Produces: version-2 migration; `wishlistState(item, today)` with `complete | dropped | upcoming | active | overdue`; wishlist objects containing `category`, `progress`, and `droppedAt`.

- [ ] **Step 1: Write failing migration and wishlist tests**

Append tests that first create a version-1 database directly, seed one wishlist record, close it, and reopen through `openJournalDb`:

```js
test('version 1 database migrates wishlist data to version 2 without loss', async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, 'journal.db');
    const legacy = new Database(filePath);
    legacy.exec(`
      PRAGMA user_version = 1;
      CREATE TABLE daily_entries (date TEXT PRIMARY KEY, content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE thought_types (id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE);
      CREATE TABLE thoughts (id INTEGER PRIMARY KEY, type_id INTEGER REFERENCES thought_types(id) ON DELETE SET NULL, title TEXT, content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE wishlist_items (id INTEGER PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', timeframe TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL, completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO wishlist_items VALUES (7, 'Keep me', 'Existing notes', 'custom', '2026-09-01', '2026-10-01', NULL, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z');
    `);
    legacy.close();
    const journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db') });
    try {
      assert.equal(journal.schemaVersion(), 2);
      assert.deepEqual(journal.getWishlistItem(7, '2026-09-07'), {
        id: 7, title: 'Keep me', notes: 'Existing notes', category: 'Uncategorized', progress: 0,
        startsOn: '2026-09-01', endsOn: '2026-10-01', completedAt: null, droppedAt: null,
        createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', state: 'active'
      });
    } finally { journal.close(); }
  });
});

test('wishlist validates progress and mutually exclusive terminal states', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      const item = journal.createWishlistItem({
        title: 'Ship redesign', notes: '', category: 'Work', progress: 35,
        startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null,
        now: new Date('2026-09-07T10:00:00.000Z')
      });
      assert.equal(item.category, 'Work');
      assert.equal(item.progress, 35);
      assert.throws(() => journal.updateWishlistItem(item.id, { ...item, progress: 101, now: new Date() }), /progress/i);
      assert.throws(() => journal.updateWishlistItem(item.id, { ...item, completedAt: '2026-09-07T10:00:00.000Z', droppedAt: '2026-09-07T10:00:00.000Z', now: new Date() }), /status/i);
      assert.equal(wishlistState({ ...item, droppedAt: '2026-09-07T10:00:00.000Z' }, '2026-09-07'), 'dropped');
    } finally { journal.close(); }
  });
});
```

- [ ] **Step 2: Run tests and confirm the new assertions fail**

Run: `node --test --test-name-pattern="version 1 database|wishlist validates" test/journal.test.js`

Expected: FAIL because version 2, new columns, `schemaVersion()`, and dropped-state behavior do not exist.

- [ ] **Step 3: Implement the transactional migration and domain validation**

In `openJournalDb`, read `sqlite.pragma('user_version', { simple: true })`; reject values above 2; run version changes in one `sqlite.transaction`. For version 1, execute:

```sql
ALTER TABLE wishlist_items ADD COLUMN category TEXT NOT NULL DEFAULT 'Uncategorized';
ALTER TABLE wishlist_items ADD COLUMN progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100);
ALTER TABLE wishlist_items ADD COLUMN dropped_at TEXT;
CREATE TABLE app_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  appearance_mode TEXT NOT NULL CHECK(appearance_mode IN ('light', 'dark', 'system')),
  accent_color TEXT NOT NULL CHECK(accent_color IN ('green', 'blue', 'plum', 'terracotta', 'gold'))
);
INSERT INTO app_settings (id, appearance_mode, accent_color) VALUES (1, 'system', 'green');
PRAGMA user_version = 2;
```

For a new database, create the final version-2 schema directly. Add `schemaVersion: () => 2` for the migration assertion. Extend wishlist input with these exact rules:

```js
const category = input.category.trim();
if (!category || category.length > 50) throw invalid('Invalid wishlist category.');
if (!Number.isInteger(input.progress) || input.progress < 0 || input.progress > 100) throw invalid('Invalid wishlist progress.');
if (input.completedAt !== null && input.droppedAt !== null) throw invalid('Invalid wishlist status.');
```

Validate each non-null terminal timestamp with `isCanonicalTimestamp`. Add the fields to every wishlist SELECT, INSERT, UPDATE, mapper, and returned object. Make `wishlistState` check `completedAt`, then `droppedAt`, then dates.

- [ ] **Step 4: Run the focused tests and the complete suite**

Run: `node --test --test-name-pattern="version 1 database|wishlist validates" test/journal.test.js`

Expected: PASS.

Run: `npm test`

Expected: all existing and new tests PASS.

- [ ] **Step 5: Commit the migration**

```bash
git add journal-db.js test/journal.test.js
git commit -m "feat: migrate wishlist data model"
```

### Task 2: Appearance persistence and backup compatibility

**Files:**
- Modify: `journal-db.js`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: version-2 `app_settings`, wishlist mapper, and existing atomic restore transaction.
- Produces: `getSettings()`, `updateSettings({ appearanceMode, accentColor })`, version-2 exports, and version-1 restore upgrades.

- [ ] **Step 1: Write failing settings and backup tests**

```js
test('appearance settings validate and persist after reopen', async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, 'journal.db');
    let journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db') });
    assert.deepEqual(journal.getSettings(), { appearanceMode: 'system', accentColor: 'green' });
    assert.deepEqual(journal.updateSettings({ appearanceMode: 'dark', accentColor: 'plum' }), { appearanceMode: 'dark', accentColor: 'plum' });
    assert.throws(() => journal.updateSettings({ appearanceMode: 'night', accentColor: 'plum' }), /appearance/i);
    journal.close();
    journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db') });
    try { assert.deepEqual(journal.getSettings(), { appearanceMode: 'dark', accentColor: 'plum' }); }
    finally { journal.close(); }
  });
});

test('version 1 backup restores with version 2 defaults', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      const legacy = { schemaVersion: 1, exportedAt: '2026-09-07T00:00:00.000Z', dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: [] };
      await journal.restoreBackup(legacy);
      const exported = journal.exportBackup(new Date('2026-09-07T01:00:00.000Z'));
      assert.equal(exported.schemaVersion, 2);
      assert.deepEqual(exported.settings, { appearanceMode: 'system', accentColor: 'green' });
    } finally { journal.close(); }
  });
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `node --test --test-name-pattern="appearance settings|version 1 backup" test/journal.test.js`

Expected: FAIL because settings methods and backup schema 2 are absent.

- [ ] **Step 3: Implement settings and strict dual-version backup validation**

Prepare one SELECT and one UPDATE for row id 1. Validate the two allowlists before the UPDATE and map snake_case columns to `{ appearanceMode, accentColor }`.

Split backup parsing by schema version. Keep the existing exact-key rules for version 1. Version 2 requires `settings` and the three new wishlist keys. Normalize version 1 records in memory:

```js
const upgradedWishlist = item => ({ ...item, category: 'Uncategorized', progress: item.completedAt ? 100 : 0, droppedAt: null });
const defaultSettings = { appearanceMode: 'system', accentColor: 'green' };
```

Export version 2 only. Include settings in `replaceAll` and update restore prepared statements for the new wishlist columns. Preserve validation-before-copy and transaction behavior.

- [ ] **Step 4: Run focused and full tests**

Run: `node --test --test-name-pattern="appearance settings|version 1 backup|backup" test/journal.test.js`

Expected: all matching tests PASS.

Run: `npm test`

Expected: full suite PASS after updating existing backup fixtures and count assertions to schema 2 without weakening strict validation.

- [ ] **Step 5: Commit persistence changes**

```bash
git add journal-db.js test/journal.test.js
git commit -m "feat: persist appearance and upgrade backups"
```

### Task 3: Dashboard and grouped global search database APIs

**Files:**
- Modify: `journal-db.js`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: current daily entries, thoughts, wishlist records, `validDate`, `wishlistState`, and literal LIKE escaping.
- Produces: `getDashboard({ month, today })` and `searchAll(query, today)`.

- [ ] **Step 1: Write failing aggregate and literal-search tests**

```js
test('dashboard derives monthly writing and wishlist summaries', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      journal.saveDailyEntry('2026-09-01', 'one two', new Date('2026-09-01T10:00:00.000Z'));
      journal.saveDailyEntry('2026-09-03', 'three', new Date('2026-09-03T10:00:00.000Z'));
      const type = journal.createThoughtType('Work');
      journal.createThought({ typeId: type.id, title: 'Recent', content: 'Latest note', now: new Date('2026-09-07T11:00:00.000Z') });
      journal.createWishlistItem({ title: 'Goal', notes: '', category: 'Work', progress: 50, startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null, now: new Date('2026-09-07T12:00:00.000Z') });
      const result = journal.getDashboard({ month: '2026-09', today: '2026-09-07' });
      assert.deepEqual(result.month, { daysWritten: 2, wordsWritten: 3, elapsedDays: 7, completionPercent: 29 });
      assert.equal(result.recentThoughts[0].title, 'Recent');
      assert.deepEqual(result.wishlist, { active: 1, completed: 0, dropped: 0, averageProgress: 50 });
    } finally { journal.close(); }
  });
});

test('global search is literal, grouped, and limited', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      journal.saveDailyEntry('2026-09-01', 'Literal %_\\ marker', new Date('2026-09-01T10:00:00.000Z'));
      const result = journal.searchAll('%_\\', '2026-09-07');
      assert.deepEqual(result.journal.map(({ date }) => date), ['2026-09-01']);
      assert.deepEqual(Object.keys(result), ['journal', 'thoughts', 'wishlist']);
      assert.ok(result.journal.length <= 10 && result.thoughts.length <= 10 && result.wishlist.length <= 10);
    } finally { journal.close(); }
  });
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `node --test --test-name-pattern="dashboard derives|global search" test/journal.test.js`

Expected: FAIL with missing `getDashboard` and `searchAll`.

- [ ] **Step 3: Implement prepared aggregate and search statements**

Use SQLite `length(trim(content))` only to select non-empty entries, then count words in JavaScript with `content.trim().split(/\s+/u)` so behavior matches the editor. Completion percentage is `Math.round(daysWritten / elapsedDays * 100)`, with elapsed days capped to the month length and set to the month length for past months.

Return this exact shape:

```js
{
  month: { daysWritten, wordsWritten, elapsedDays, completionPercent },
  streak: { count, endsOn },
  recentThoughts: [thought, thought, thought],
  wishlist: { active, completed, dropped, averageProgress }
}
```

Reuse one `likePattern` helper for thought search and global search:

```js
function likePattern(query) {
  return `%${query.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
}
```

Validate trimmed search text as 1–200 characters and LIMIT each SQL statement to 10. Journal searches content; thoughts search title/content/type name; wishlist searches title/notes/category. Map result records through existing mappers.

- [ ] **Step 4: Run focused and full tests**

Run: `node --test --test-name-pattern="dashboard derives|global search|thoughts persist" test/journal.test.js`

Expected: matching tests PASS and existing literal thought search stays green.

Run: `npm test`

Expected: full suite PASS.

- [ ] **Step 5: Commit aggregate APIs**

```bash
git add journal-db.js test/journal.test.js
git commit -m "feat: add dashboard and global search data"
```

### Task 4: Expose wishlist, settings, dashboard, and search over HTTP

**Files:**
- Modify: `server.js`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: Task 1–3 database methods.
- Produces: compatible wishlist payload handling plus `GET/PUT /api/settings`, `GET /api/dashboard?month=`, and `GET /api/search?q=`.

- [ ] **Step 1: Write failing HTTP contract tests**

```js
test('redesign HTTP routes expose settings dashboard search and wishlist fields', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      await withServer(journal, async (origin) => {
        assert.deepEqual(await fetch(`${origin}/api/settings`).then(r => r.json()), { appearanceMode: 'system', accentColor: 'green' });
        const settings = await fetch(`${origin}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appearanceMode: 'dark', accentColor: 'blue' }) });
        assert.equal(settings.status, 200);
        assert.deepEqual(await settings.json(), { appearanceMode: 'dark', accentColor: 'blue' });
        const wishlist = await fetch(`${origin}/api/wishlist`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Goal', notes: '', category: 'Work', progress: 25, startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null }) });
        assert.equal((await wishlist.json()).progress, 25);
        assert.equal((await fetch(`${origin}/api/dashboard?month=2026-09`)).status, 200);
        assert.equal((await fetch(`${origin}/api/search?q=Goal`)).status, 200);
        assert.equal((await fetch(`${origin}/api/search?q=`)).status, 400);
      });
    } finally { journal.close(); }
  });
});
```

- [ ] **Step 2: Run test and confirm failure**

Run: `node --test --test-name-pattern="redesign HTTP routes" test/journal.test.js`

Expected: FAIL because the new paths return 404 and wishlist does not expose progress.

- [ ] **Step 3: Add the minimal route branches**

Follow existing `matchPath`, `readJson`, `sendJson`, `localDateString`, and error mapping patterns. Pass wishlist fields unchanged plus `now: new Date()`. Use URL search parameters exactly:

```js
if (method === 'GET' && pathname === '/api/settings') return sendJson(response, 200, journal.getSettings());
if (method === 'PUT' && pathname === '/api/settings') return sendJson(response, 200, journal.updateSettings(await readJson(request)));
if (method === 'GET' && pathname === '/api/dashboard') return sendJson(response, 200, journal.getDashboard({ month: url.searchParams.get('month'), today: localDateString() }));
if (method === 'GET' && pathname === '/api/search') return sendJson(response, 200, journal.searchAll(url.searchParams.get('q') ?? '', localDateString()));
```

- [ ] **Step 4: Run route and full tests**

Run: `node --test --test-name-pattern="redesign HTTP routes|wishlist HTTP|content type|storage errors" test/journal.test.js`

Expected: matching tests PASS.

Run: `npm test`

Expected: full suite PASS.

- [ ] **Step 5: Commit HTTP changes**

```bash
git add server.js test/journal.test.js
git commit -m "feat: expose redesign APIs"
```

### Task 5: Shared sidebar, topbar, themes, and global search UI

**Files:**
- Modify: `public/index.html`
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: `GET /api/settings`, `GET /api/search?q=`, existing hash router and DOM `element` helper.
- Produces: persistent shared shell; `applySettings(settings)`; `setupGlobalSearch()`; responsive sidebar controls.

- [ ] **Step 1: Add a failing static UI smoke test**

Read the three public files with `readFile` and assert durable landmarks rather than pixel details:

```js
test('shared shell includes accessible sidebar search and theme hooks', async () => {
  const html = await readFile(path.join(process.cwd(), 'public/index.html'), 'utf8');
  const app = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  const css = await readFile(path.join(process.cwd(), 'public/styles.css'), 'utf8');
  assert.match(html, /class="app-sidebar"/);
  assert.match(html, /id="global-search"/);
  assert.match(html, /aria-label="Primary navigation"/);
  assert.match(app, /function applySettings/);
  assert.match(app, /AbortController/);
  assert.match(css, /\[data-theme="dark"\]/);
  assert.match(css, /@media \(max-width: 760px\)/);
});
```

- [ ] **Step 2: Run the smoke test and verify failure**

Run: `node --test --test-name-pattern="shared shell" test/journal.test.js`

Expected: FAIL on missing shell, search, and theme hooks.

- [ ] **Step 3: Replace the header shell and add theme bootstrap**

Keep `#primary-nav`, `#nav-toggle`, `#app`, `#status`, and the skip link so existing logic remains addressable. Add `aside.app-sidebar`, `header.app-topbar`, labeled `input#global-search`, `div#search-results`, current-date text, quote, and user label.

Add:

```js
function applySettings({ appearanceMode, accentColor }) {
  document.documentElement.dataset.theme = appearanceMode;
  document.documentElement.dataset.accent = accentColor;
}
```

Load `/api/settings` before first render, defaulting to `{ appearanceMode: 'system', accentColor: 'green' }` on failure. For `system`, CSS uses normal light tokens plus a `prefers-color-scheme: dark` block scoped to `[data-theme="system"]`; explicit dark uses `[data-theme="dark"]`.

- [ ] **Step 4: Add debounced, abortable global search**

Use a 250 ms timeout and one current `AbortController`. Clear results on an empty trimmed query. Build group headings, links, and excerpts exclusively with `element(..., { text })`. On selection, assign the relevant hash and close results. Journal links use `#/journal/YYYY-MM-DD`; thoughts use `#/thoughts/ID`; wishlist links use `#/wishlist?item=ID`, with `renderRoute` treating the query suffix as Wishlist.

- [ ] **Step 5: Implement shared responsive CSS and run checks**

Replace physical color names with semantic variables; define five accent maps; use CSS Grid for `.app-shell`; preserve `:focus-visible`, `[hidden]`, status colors, dialogs, 44-pixel control minimums, and reduced motion. At 760 px, make the sidebar a fixed drawer controlled by the existing button and add a non-destructive backdrop.

Run: `node --test --test-name-pattern="shared shell" test/journal.test.js`

Expected: PASS.

Run: `npm test`

Expected: full suite PASS.

- [ ] **Step 6: Commit the shared shell**

```bash
git add public/index.html public/app.js public/styles.css test/journal.test.js
git commit -m "feat: add shared Daybook shell"
```

### Task 6: Wishlist redesign and interactions

**Files:**
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: enriched `/api/wishlist` records and existing dialog helper.
- Produces: `wishlistFilter`, All/Active/Completed/Dropped tabs, enriched create/edit form, state actions, and selected-item focus.

- [ ] **Step 1: Add a failing wishlist markup smoke test**

```js
test('wishlist UI renders filters category progress and dropped controls', async () => {
  const source = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  assert.match(source, /wishlistFilter/);
  assert.match(source, /category/);
  assert.match(source, /progress/);
  assert.match(source, /droppedAt/);
  assert.match(source, /Dropped/);
});
```

- [ ] **Step 2: Run the smoke test and verify failure**

Run: `node --test --test-name-pattern="wishlist UI" test/journal.test.js`

Expected: FAIL on new wishlist fields and filter state.

- [ ] **Step 3: Extend the native create/edit dialog**

Add a required category input (`maxlength=50`, `list=wishlist-category-suggestions`), numeric progress input (`type=number`, `min=0`, `max=100`, `step=1`), and status select with active/completed/dropped. Convert status to timestamps at submit time:

```js
const terminal = status.value;
const payload = {
  title: title.value, notes: notes.value, category: category.value, progress: Number(progress.value),
  startsOn: startsOn.value, endsOn: endsOn.value,
  completedAt: terminal === 'completed' ? item?.completedAt ?? new Date().toISOString() : null,
  droppedAt: terminal === 'dropped' ? item?.droppedAt ?? new Date().toISOString() : null
};
if (terminal === 'completed') payload.progress = 100;
```

- [ ] **Step 4: Render filter tabs and accessible cards**

Treat upcoming, active, and overdue as the Active tab; complete as Completed; dropped as Dropped. Render counts in tab labels. Each card includes title, category badge, notes, formatted date range, visible percentage, a native progress element, state label, Edit, and Delete. The checkbox remains the quick complete/reopen control; add Drop/Restore as a text button.

Parse `item` from the hash query after rendering; focus the matching card and remove the query suffix with `history.replaceState` so refresh remains stable.

- [ ] **Step 5: Style and verify**

Use the shared card/token system, responsive card actions, and `progress { accent-color: var(--accent); }`. Ensure state labels contain text, not color alone.

Run: `node --test --test-name-pattern="wishlist UI|wishlist" test/journal.test.js`

Expected: all matching tests PASS.

Run: `npm test`

Expected: full suite PASS.

- [ ] **Step 6: Commit Wishlist UI**

```bash
git add public/app.js public/styles.css test/journal.test.js
git commit -m "feat: redesign wishlist experience"
```

### Task 7: Journal dashboard and Thoughts redesign

**Files:**
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: existing journal/thought routes and autosaver plus `GET /api/dashboard?month=`.
- Produces: dashboard cards/widgets, quick actions, redesigned thought list/editor.

- [ ] **Step 1: Add failing source smoke assertions**

```js
test('journal dashboard and thought cards expose redesign landmarks', async () => {
  const source = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  assert.match(source, /dashboard-stats/);
  assert.match(source, /Quick actions/);
  assert.match(source, /Recent thoughts/);
  assert.match(source, /wishlist-progress/);
  assert.match(source, /thought-card/);
});
```

- [ ] **Step 2: Run and verify failure**

Run: `node --test --test-name-pattern="journal dashboard" test/journal.test.js`

Expected: FAIL on missing redesign landmarks.

- [ ] **Step 3: Integrate dashboard data without duplicating edit flows**

In `renderJournal`, request the selected entry, calendar month, and `/api/dashboard?month=${month}` with `Promise.all`. Preserve the current textarea, autosaver setup, calendar behavior, day navigation, word counter, and heading focus.

Render days written, words, month completion percentage, current streak, latest three thoughts, and wishlist average/counts. Quick actions are ordinary hash links to `#/thoughts/new`, `#/wishlist?new=1`, and today's journal. Teach Wishlist rendering to open its dialog once when `new=1` is present and then remove the suffix.

- [ ] **Step 4: Redesign Thoughts around existing CRUD**

Keep current search/type controls and editor routes. Render each list item as `.thought-card` with a heading link, type badge, excerpt limited in presentation with CSS line clamping, formatted updated date, and existing delete confirmation. Use an empty state that retains the New Thought action.

- [ ] **Step 5: Style and verify**

Create a three-region Journal grid at desktop, two regions at medium width, and one column at mobile. Keep the editor the visual primary surface and avoid fixed heights. Style thought cards with the shared surface tokens.

Run: `node --test --test-name-pattern="journal dashboard|autosaver|thought" test/journal.test.js`

Expected: all matching tests PASS.

Run: `npm test`

Expected: full suite PASS.

- [ ] **Step 6: Commit Journal and Thoughts UI**

```bash
git add public/app.js public/styles.css test/journal.test.js
git commit -m "feat: redesign journal and thoughts"
```

### Task 8: Settings redesign and appearance controls

**Files:**
- Modify: `public/app.js`
- Modify: `public/styles.css`
- Test: `test/journal.test.js`

**Interfaces:**
- Consumes: `GET/PUT /api/settings`, `applySettings`, backup/restore, and thought-type CRUD.
- Produces: Appearance card with native radio controls and fixed accent swatches.

- [ ] **Step 1: Add a failing settings smoke test**

```js
test('settings UI includes appearance modes and fixed accents', async () => {
  const source = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  assert.match(source, /Appearance/);
  for (const value of ['light', 'dark', 'system', 'green', 'blue', 'plum', 'terracotta', 'gold']) assert.match(source, new RegExp(value));
  assert.match(source, /\/api\/settings/);
});
```

- [ ] **Step 2: Run and verify failure**

Run: `node --test --test-name-pattern="settings UI" test/journal.test.js`

Expected: FAIL because appearance controls do not exist.

- [ ] **Step 3: Add native setting controls and immediate persistence**

Load current settings during `renderSettings`. Add one radio fieldset for Light/Dark/System and one for the five fixed accents. On change, optimistically call `applySettings(next)`, send PUT, and keep the returned value. On failure, reapply the previous value, re-check its controls, and call `setStatus(error.message, 'error')`.

Do not alter the existing restore confirmation, file preview, export link, type rename/delete behavior, or status announcements. Present Backup, Thought types, and Appearance as three shared cards.

- [ ] **Step 4: Style and verify**

Use real radio inputs with large labels; swatches include visible names for screen readers and selected borders for sighted users. Keep destructive restore/type deletion visually separate from appearance.

Run: `node --test --test-name-pattern="settings UI|appearance settings|backup|thought types" test/journal.test.js`

Expected: all matching tests PASS.

Run: `npm test`

Expected: full suite PASS.

- [ ] **Step 5: Commit Settings UI**

```bash
git add public/app.js public/styles.css test/journal.test.js
git commit -m "feat: redesign settings and appearance"
```

### Task 9: Full regression, responsive review, and pull request

**Files:**
- Modify only if verification reveals an in-scope defect: `journal-db.js`, `server.js`, `public/index.html`, `public/app.js`, `public/styles.css`, `test/journal.test.js`

**Interfaces:**
- Consumes: complete implementation from Tasks 1–8.
- Produces: passing automated suite, manual browser evidence, final commits, and PR targeting `main`.

- [ ] **Step 1: Run automated verification from a clean install**

Run: `npm ci`

Expected: dependencies install from the committed lockfile without changes.

Run: `npm test`

Expected: every test PASS with zero skipped or cancelled tests.

- [ ] **Step 2: Exercise a populated migration copy**

Copy a disposable version-1 test database, start the app against it, and verify the log reports no migration error. Confirm existing record IDs/content remain and that reopening leaves `user_version = 2` without rerunning ALTER statements. Never use the user's live `data/journal.db` for this check.

- [ ] **Step 3: Perform browser checks**

At 375, 768, 1024, and 1440 pixels, visit Journal, Thoughts, Wishlist, and Settings. Verify no horizontal scrolling; keyboard-only navigation and focus visibility; Escape closes sidebar/search/dialog; text remains readable in Light, Dark, and System; all five accents have visible focus; filters and progress text work; global search navigates all three groups; dialogs restore focus; reduced motion removes transitions; autosave failure retains the draft.

- [ ] **Step 4: Review the final diff and rerun tests after any correction**

Run: `git diff --check main...HEAD`

Expected: no whitespace errors.

Run: `git status --short`

Expected: no unintended files, database files, backups, or generated assets.

Run: `npm test`

Expected: every test PASS after the last code change.

- [ ] **Step 5: Commit only verified corrections, if present**

```bash
git add journal-db.js server.js public/index.html public/app.js public/styles.css test/journal.test.js
git commit -m "fix: complete Daybook redesign verification"
```

Skip this commit when verification required no correction.

- [ ] **Step 6: Push and open the pull request**

Run: `git push -u origin feature/daybook-redesign`

Create a PR targeting `main` titled `feat: redesign Daybook and add dashboard features`. Its body must summarize the shared shell and four screens, version-2 migration and version-1 backup compatibility, wishlist fields/statuses, dashboard/global search, appearance persistence, exact automated test result, and manual responsive/accessibility checks. Keep maintainer edits enabled and do not merge it.

