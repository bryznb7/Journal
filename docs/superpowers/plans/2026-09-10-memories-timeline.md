# Memories Timeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a tenant-safe Memories timeline that combines journal entries and thoughts in original-date order with stable pagination.

**Architecture:** Extend the existing SQLite repository with one `listMemories` method that keyset-pages journal and thought streams independently, derives thought dates in the browser's IANA time zone, and merges twenty summaries. Expose it through one authenticated HTTP route and render it through the existing hash router and vanilla DOM helpers.

**Tech Stack:** Node.js 22, better-sqlite3, built-in `Intl` and `Buffer`, vanilla JavaScript/HTML/CSS, Node test runner.

**Spec:** `docs/superpowers/specs/2026-09-10-memories-timeline-design.md`

## Global Constraints

- Use no new runtime dependency and no new content table.
- Page size is fixed at 20; source queries fetch at most 21 rows each.
- Excerpts are whitespace-normalized plain text capped at 320 characters; the endpoint never returns full bodies.
- Journal ordering uses `date`; thought ordering uses immutable `created_at` and `id`, never `updated_at`.
- Both source queries must require the authenticated internal `userId`.
- The browser supplies a valid IANA time zone of at most 100 characters, and every cursor is bound to it.
- Keep Wishlist, filters, AI, moods, tags, analytics, and On This Day outside this change.
- Preserve backup schema version 4 while migrating the database schema to version 5.
- Preserve visible focus, text error states, 44-pixel controls, both themes, and mobile layouts without horizontal scrolling.

---

### Task 1: Tenant-scoped Memories storage and schema index

**Files:**
- Modify: `journal-db.js:263-535`
- Test: `test/journal.test.js:349-470`
- Test: `test/journal.test.js:1117-1232`

**Interfaces:**
- Consumes: existing `invalid(message)`, `validDate(value)`, `isCanonicalTimestamp(value)`, `exactKeys(value, keys)`, daily entries, thoughts, and thought types.
- Produces: `journal.listMemories(userId, { timeZone: string, cursor: string | null }): { items: MemoryItem[], nextCursor: string | null }`.
- Produces journal item: `{ kind: 'journal', date, occurredOn, excerpt, wordCount }`.
- Produces thought item: `{ kind: 'thought', id, occurredOn, createdAt, title, typeName, excerpt }`.

- [ ] **Step 1: Write failing migration and repository tests**

Add focused tests that establish database version 5 without changing the exported backup version, and exercise ordering, time zones, blank exclusion, pagination, excerpts, edits, and tenant isolation:

```js
test('version 4 database adds the memories index without changing backup schema', async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, 'journal.db');
    let journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db') });
    journal.close();
    const old = new Database(filePath);
    old.exec('DROP INDEX IF EXISTS thoughts_user_created; PRAGMA user_version = 4;');
    old.close();

    journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db') });
    try {
      const check = new Database(filePath, { readonly: true });
      assert.equal(check.pragma('user_version', { simple: true }), 5);
      assert.ok(check.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'thoughts_user_created'").get());
      check.close();
      assert.equal(journal.schemaVersion(), 4);
    } finally { journal.close(); }
  });
});

test('memories merge original journal and thought dates with stable tenant pagination', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const alice = journal.resolveUser('user_alice', new Date('2026-09-01T00:00:00.000Z'));
    const bob = journal.resolveUser('user_bob', new Date('2026-09-01T00:00:00.000Z'));
    try {
      journal.saveDailyEntry(alice, '2026-09-11', '  A journal\nentry with   spacing  ', new Date('2026-09-11T10:00:00.000Z'));
      journal.saveDailyEntry(alice, '2026-09-09', '   ', new Date('2026-09-09T10:00:00.000Z'));
      journal.saveDailyEntry(bob, '2026-09-12', 'Bob only', new Date('2026-09-12T10:00:00.000Z'));
      const type = journal.createThoughtType(alice, 'Ideas');
      const edited = journal.createThought(alice, { typeId: type.id, title: 'Midnight idea', content: 'A thought', now: new Date('2026-09-10T16:30:00.000Z') });
      journal.updateThought(alice, edited.id, { typeId: type.id, title: edited.title, content: 'Edited much later', now: new Date('2026-09-20T00:00:00.000Z') });
      journal.createThought(alice, { typeId: null, title: 'Title only', content: '', now: new Date('2026-09-10T15:30:00.000Z') });
      journal.createThought(alice, { typeId: null, title: ' ', content: ' \n ', now: new Date('2026-09-10T14:30:00.000Z') });
      for (let index = 0; index < 20; index += 1) {
        journal.createThought(alice, { typeId: null, title: `Older ${index}`, content: 'x'.repeat(400), now: new Date(`2026-08-${String(index + 1).padStart(2, '0')}T01:00:00.000Z`) });
      }

      const first = journal.listMemories(alice, { timeZone: 'Asia/Taipei', cursor: null });
      assert.equal(first.items.length, 20);
      assert.ok(first.nextCursor);
      assert.equal(first.items[0].kind, 'journal');
      assert.equal(first.items[1].occurredOn, '2026-09-11');
      assert.equal(first.items[1].createdAt, edited.createdAt);
      assert.ok(first.items.every(({ excerpt }) => excerpt.length <= 320 && !/\s{2}/u.test(excerpt)));
      assert.ok(first.items.every((item) => item.excerpt !== 'Bob only'));

      const second = journal.listMemories(alice, { timeZone: 'Asia/Taipei', cursor: first.nextCursor });
      assert.equal(new Set([...first.items, ...second.items].map((item) => `${item.kind}:${item.date ?? item.id}`)).size, first.items.length + second.items.length);
      assert.equal(second.nextCursor, null);
      assert.deepEqual(journal.listMemories(bob, { timeZone: 'Asia/Taipei', cursor: first.nextCursor }).items, []);
      assert.throws(() => journal.listMemories(alice, { timeZone: 'UTC', cursor: first.nextCursor }), /cursor/i);
      assert.throws(() => journal.listMemories(alice, { timeZone: 'Not\/AZone', cursor: null }), /time zone/i);
    } finally { journal.close(); }
  });
});
```

- [ ] **Step 2: Run the focused tests and verify they fail**

Run:

```powershell
node --test --test-name-pattern="memories|version 4 database adds" test/journal.test.js
```

Expected: FAIL because the database remains version 4, the index is absent, and `journal.listMemories` does not exist.

- [ ] **Step 3: Add strict time-zone, excerpt, and cursor helpers**

Add these module-level helpers near the existing validation functions in `journal-db.js`:

```js
const memoriesPageSize = 20;

function memoryTimeZone(value) {
  if (typeof value !== 'string' || !value || value.length > 100) throw invalid('Invalid time zone.');
  try { new Intl.DateTimeFormat('en', { timeZone: value }).format(); }
  catch { throw invalid('Invalid time zone.'); }
  return value;
}

function memoryDate(timestamp, formatter) {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function memoryExcerpt(value) {
  const text = value.trim().replace(/\s+/gu, ' ');
  return text.length > 320 ? `${text.slice(0, 319).trimEnd()}…` : text;
}

function decodeMemoryCursor(value, timeZone) {
  if (value === null || value === '') return { journalBefore: null, thoughtBefore: null };
  if (typeof value !== 'string' || value.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw invalid('Invalid memories cursor.');
  let cursor;
  try { cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); }
  catch { throw invalid('Invalid memories cursor.'); }
  if (!exactKeys(cursor, ['v', 'timeZone', 'journalBefore', 'thoughtBefore']) || cursor.v !== 1 || cursor.timeZone !== timeZone) throw invalid('Invalid memories cursor.');
  if (cursor.journalBefore !== null) validDate(cursor.journalBefore);
  if (cursor.thoughtBefore !== null && (!exactKeys(cursor.thoughtBefore, ['createdAt', 'id']) || !isCanonicalTimestamp(cursor.thoughtBefore.createdAt) || !Number.isSafeInteger(cursor.thoughtBefore.id) || cursor.thoughtBefore.id < 1)) throw invalid('Invalid memories cursor.');
  return { journalBefore: cursor.journalBefore, thoughtBefore: cursor.thoughtBefore };
}

function encodeMemoryCursor(timeZone, positions) {
  return Buffer.from(JSON.stringify({ v: 1, timeZone, ...positions })).toString('base64url');
}
```

- [ ] **Step 4: Migrate the database index without changing backup version**

Update database version handling to accept version 5, add `CREATE INDEX thoughts_user_created ON thoughts(user_id, created_at DESC, id DESC)` to fresh schemas, migrate version 4 in place, and leave `schemaVersion: () => 4` unchanged:

```js
if (version > 5) {
  sqlite.close();
  throw new Error('Unsupported database schema version.');
}
// inside the migration transaction, before legacy migration logic
if (version === 5) return;
if (version === 4) {
  sqlite.exec('CREATE INDEX thoughts_user_created ON thoughts(user_id, created_at DESC, id DESC)');
  sqlite.pragma('user_version = 5');
  return;
}
```

Add the index to `createVersion4Schema` immediately after the existing thought index:

```sql
CREATE INDEX thoughts_user_type_updated ON thoughts(user_id, type_id, updated_at DESC);
CREATE INDEX thoughts_user_created ON thoughts(user_id, created_at DESC, id DESC);
```

Change both current-schema completion points from version 4 to version 5:

```js
if (version === 0 && !hasTables) {
  createVersion4Schema();
  sqlite.pragma('user_version = 5');
  return;
}
// after the legacy tables have been migrated, validated, and dropped
sqlite.pragma('user_version = 5');
```

- [ ] **Step 5: Add keyset source queries and the merge implementation**

Prepare tenant-scoped first-page and continuation queries beside the existing journal/thought statements:

```js
const firstMemoryEntries = sqlite.prepare("SELECT date, content FROM daily_entries WHERE user_id = ? AND trim(content) <> '' ORDER BY date DESC LIMIT ?");
const nextMemoryEntries = sqlite.prepare("SELECT date, content FROM daily_entries WHERE user_id = ? AND trim(content) <> '' AND date < ? ORDER BY date DESC LIMIT ?");
const firstMemoryThoughts = sqlite.prepare(`
  SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at, coalesce(thought_types.name, 'Uncategorized') AS type_name
  FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
  WHERE thoughts.user_id = ? AND (trim(coalesce(thoughts.title, '')) <> '' OR trim(thoughts.content) <> '')
  ORDER BY thoughts.created_at DESC, thoughts.id DESC LIMIT ?
`);
const nextMemoryThoughts = sqlite.prepare(`
  SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at, coalesce(thought_types.name, 'Uncategorized') AS type_name
  FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
  WHERE thoughts.user_id = ? AND (trim(coalesce(thoughts.title, '')) <> '' OR trim(thoughts.content) <> '')
    AND (thoughts.created_at < ? OR (thoughts.created_at = ? AND thoughts.id < ?))
  ORDER BY thoughts.created_at DESC, thoughts.id DESC LIMIT ?
`);
```

Add `listMemories` to the returned repository object:

```js
listMemories(userId, { timeZone, cursor = null } = {}) {
  timeZone = memoryTimeZone(timeZone);
  const positions = decodeMemoryCursor(cursor, timeZone);
  const formatter = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const limit = memoriesPageSize + 1;
  const entries = (positions.journalBefore === null
    ? firstMemoryEntries.all(userId, limit)
    : nextMemoryEntries.all(userId, positions.journalBefore, limit))
    .map(({ date, content }) => ({ kind: 'journal', date, occurredOn: date, excerpt: memoryExcerpt(content), wordCount: content.trim().split(/\s+/u).length }));
  const thoughts = (positions.thoughtBefore === null
    ? firstMemoryThoughts.all(userId, limit)
    : nextMemoryThoughts.all(userId, positions.thoughtBefore.createdAt, positions.thoughtBefore.createdAt, positions.thoughtBefore.id, limit))
    .map((row) => ({ kind: 'thought', id: row.id, occurredOn: memoryDate(row.created_at, formatter), createdAt: row.created_at, title: row.title, typeName: row.type_name, excerpt: memoryExcerpt(row.content) }));
  const candidates = [...entries, ...thoughts].sort((left, right) =>
    right.occurredOn.localeCompare(left.occurredOn) ||
    (left.kind === right.kind ? (left.kind === 'thought' ? right.createdAt.localeCompare(left.createdAt) || right.id - left.id : 0) : left.kind === 'journal' ? -1 : 1));
  const items = candidates.slice(0, memoriesPageSize);
  const nextPositions = { ...positions };
  for (const item of items) {
    if (item.kind === 'journal') nextPositions.journalBefore = item.date;
    else nextPositions.thoughtBefore = { createdAt: item.createdAt, id: item.id };
  }
  return { items, nextCursor: candidates.length > items.length ? encodeMemoryCursor(timeZone, nextPositions) : null };
},
```

- [ ] **Step 6: Run the focused tests and full suite**

Run:

```powershell
node --test --test-name-pattern="memories|version 4 database adds" test/journal.test.js
npm test
```

Expected: focused tests PASS, then all tests PASS.

- [ ] **Step 7: Commit the storage slice**

```powershell
git add journal-db.js test/journal.test.js
git commit -m "feat: add tenant-safe memories storage"
```

---

### Task 2: Authenticated Memories HTTP endpoint

**Files:**
- Modify: `server.js:91-210`
- Test: `test/journal.test.js:304-345`
- Test: `test/journal.test.js:1234-1263`

**Interfaces:**
- Consumes: `journal.listMemories(userId, { timeZone, cursor })` from Task 1 and the existing Clerk-to-internal-user resolution.
- Produces: `GET /api/memories?timeZone=<iana>&cursor=<opaque>` returning `{ items, nextCursor }` with the existing no-store JSON headers.

- [ ] **Step 1: Write failing HTTP contract tests**

Add a server test that proves authentication-derived tenancy, successful query forwarding, and invalid input handling:

```js
test('memories HTTP route is tenant scoped and validates time zone and cursor', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const alice = journal.resolveUser('user_alice', new Date());
    const bob = journal.resolveUser('user_bob', new Date());
    journal.saveDailyEntry(alice, '2026-09-10', 'Alice memory', new Date());
    journal.saveDailyEntry(bob, '2026-09-11', 'Bob memory', new Date());
    try {
      await withServer(journal, async (origin) => {
        const aliceResponse = await fetch(`${origin}/api/memories?timeZone=Asia%2FTaipei`, { headers: { 'x-test-user': 'user_alice' } });
        assert.equal(aliceResponse.status, 200);
        const alicePage = await aliceResponse.json();
        assert.deepEqual(alicePage.items.map(({ excerpt }) => excerpt), ['Alice memory']);
        const invalidZone = await fetch(`${origin}/api/memories?timeZone=Not%2FAZone`, { headers: { 'x-test-user': 'user_alice' } });
        assert.equal(invalidZone.status, 400);
        assert.equal((await invalidZone.json()).error.code, 'invalid_input');
        const invalidCursor = await fetch(`${origin}/api/memories?timeZone=UTC&cursor=%25`, { headers: { 'x-test-user': 'user_alice' } });
        assert.equal(invalidCursor.status, 400);
      }, { authenticate: async (request) => ({ kind: 'signed-in', clerkUserId: request.headers.get('x-test-user') }) });
    } finally { journal.close(); }
  });
});
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```powershell
node --test --test-name-pattern="memories HTTP" test/journal.test.js
```

Expected: FAIL with HTTP 404 because `/api/memories` is not routed.

- [ ] **Step 3: Route the authenticated request and map validation errors**

Add the route after `/api/dashboard`:

```js
if (request.method === 'GET' && url.pathname === '/api/memories') {
  return sendJson(response, 200, journal.listMemories(userId, {
    timeZone: url.searchParams.get('timeZone'),
    cursor: url.searchParams.get('cursor')
  }));
}
```

Include `/api/memories` in the exact-path invalid-input error mapping:

```js
if (['/api/settings', '/api/dashboard', '/api/search', '/api/memories'].includes(url.pathname) && error.code === 'invalid_input') {
  return badRequest(response, 'invalid_input', error.message);
}
```

- [ ] **Step 4: Run the focused test and full suite**

Run:

```powershell
node --test --test-name-pattern="memories HTTP" test/journal.test.js
npm test
```

Expected: focused test PASS, then all tests PASS.

- [ ] **Step 5: Commit the HTTP slice**

```powershell
git add server.js test/journal.test.js
git commit -m "feat: expose memories timeline API"
```

---

### Task 3: Memories navigation and accessible timeline UI

**Files:**
- Modify: `public/index.html:20-29`
- Modify: `public/app.js:305-1039`
- Modify: `public/styles.css:253-400`
- Test: `test/journal.test.js:129-145`
- Test: `test/journal.test.js:859-1005`

**Interfaces:**
- Consumes: `GET /api/memories?timeZone=<iana>&cursor=<opaque>` from Task 2 and existing `api`, `element`, `setStatus`, `thoughtLabel`, hash routing, and theme tokens.
- Produces: exported `renderMemories()` and the `#/memories` route.

- [ ] **Step 1: Write failing shell and renderer tests**

Extend the shell test with the new route landmark:

```js
assert.match(html, /href="#\/memories" data-route="memories"/);
```

Within the existing lightweight DOM renderer test, add a two-page response, import `renderMemories`, and assert grouping, safe text, links, loading, and paging:

```js
const memoryPages = {
  first: {
    items: [
      { kind: 'journal', date: '2026-09-10', occurredOn: '2026-09-10', excerpt: '<b>Literal journal</b>', wordCount: 2 },
      { kind: 'thought', id: 8, occurredOn: '2026-09-10', createdAt: '2026-09-10T02:00:00.000Z', title: 'Morning idea', typeName: 'Ideas', excerpt: 'Think about it' }
    ],
    nextCursor: 'next-page'
  },
  second: {
    items: [{ kind: 'journal', date: '2026-09-09', occurredOn: '2026-09-09', excerpt: 'Yesterday', wordCount: 1 }],
    nextCursor: null
  }
};
```

Update the mock fetch branch and module import:

```js
if (url.startsWith('/api/memories')) {
  const page = url.includes('cursor=next-page') ? memoryPages.second : memoryPages.first;
  return { ok: true, status: 200, json: async () => page };
}
const { renderDashboard, renderJournal, renderThoughtList, renderMemories } = await import('../public/app.js?wishlist-ui-test');
```

Add assertions after the existing dashboard assertions:

```js
await renderMemories();
assert.ok(requests.some(({ url }) => url.startsWith('/api/memories?timeZone=')));
assert.ok(findText('<b>Literal journal</b>'));
assert.equal(findText('<b>Literal journal</b>').parent.attributes.href, '#/journal/2026-09-10');
assert.equal(findText('Morning idea').parent.attributes.href, '#/thoughts/8');
const timeline = app.find((node) => node.className === 'memories-timeline');
assert.equal(timeline.attributes['aria-busy'], 'false');
await findText('Load older memories').emit('click');
assert.ok(findText('Yesterday'));
assert.equal(findText('Load older memories'), undefined);
```

- [ ] **Step 2: Run the UI-focused tests and verify they fail**

Run:

```powershell
node --test --test-name-pattern="shared shell|wishlist UI filters and quick actions" test/journal.test.js
```

Expected: FAIL because the navigation item and `renderMemories` export do not exist.

- [ ] **Step 3: Add the navigation item and route**

Insert an inline SVG navigation link between Journal and Thoughts in `public/index.html`:

```html
<a href="#/memories" data-route="memories"><svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v14H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 6.5v14M8 8h8M8 12h6"/></svg><span>Memories</span></a>
```

Add this route before the thought routes in `renderRoute`:

```js
if (location.hash === '#/memories') return renderMemories();
```

- [ ] **Step 4: Implement the timeline renderer with append and Retry behavior**

Add `renderMemories` near the other page renderers. Use `Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'`, encode every query parameter with `URLSearchParams`, and keep a map of existing date sections so a page boundary can append into the final visible group.

```js
export async function renderMemories() {
  const heading = element('h2', { text: 'Memories', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'Your days and thoughts, kept together.' });
  const timeline = element('div', { className: 'memories-timeline', attributes: { 'aria-busy': 'false' } });
  const controls = element('div', { className: 'memories-controls' });
  const loadButton = element('button', { text: 'Load older memories', attributes: { type: 'button' } });
  const error = element('p', { className: 'memories-error', attributes: { role: 'alert' } });
  const groups = new Map();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let cursor = null;

  function group(item) {
    let value = groups.get(item.occurredOn);
    if (value) return value;
    const section = element('section', { className: 'memory-day', attributes: { 'aria-labelledby': `memory-day-${item.occurredOn}` } });
    const label = new Date(`${item.occurredOn}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const title = element('h3', { text: label, attributes: { id: `memory-day-${item.occurredOn}`, tabindex: '-1' } });
    section.append(title);
    timeline.append(section);
    value = { section, title };
    groups.set(item.occurredOn, value);
    return value;
  }

  function appendItem(item) {
    const link = element('a', { className: `memory-card memory-${item.kind}`, attributes: { href: item.kind === 'journal' ? `#/journal/${item.date}` : `#/thoughts/${item.id}` } });
    link.append(
      element('span', { text: item.kind === 'journal' ? 'Journal' : item.typeName, className: 'memory-kind' }),
      element('strong', { text: item.kind === 'journal' ? `${item.wordCount} ${item.wordCount === 1 ? 'word' : 'words'}` : thoughtLabel(item) }),
      element('p', { text: item.excerpt })
    );
    if (item.kind === 'thought') link.append(element('time', { text: new Date(item.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), attributes: { datetime: item.createdAt } }));
    const destination = group(item);
    destination.section.append(link);
    return { title: destination.title, link };
  }

  async function load() {
    timeline.setAttribute('aria-busy', 'true');
    loadButton.disabled = true;
    error.textContent = '';
    try {
      const query = new URLSearchParams({ timeZone });
      if (cursor) query.set('cursor', cursor);
      const page = await api(`/api/memories?${query}`);
      let firstNewFocus = null;
      for (const item of page.items) {
        const existingGroup = groups.has(item.occurredOn);
        const appended = appendItem(item);
        firstNewFocus ??= existingGroup ? appended.link : appended.title;
      }
      cursor = page.nextCursor;
      if (cursor) loadButton.textContent = 'Load older memories';
      else {
        const returnFocus = document.activeElement === loadButton;
        loadButton.remove();
        if (!page.items.length && !groups.size) {
          const empty = element('section', { className: 'memories-empty' });
          empty.append(element('h3', { text: 'Your memories will gather here.' }), element('p', { text: 'Write about today or capture a thought to begin.' }));
          const journalLink = element('a', { text: 'Write today', attributes: { href: `#/journal/${localDateString()}` } });
          const thoughtLink = element('a', { text: 'Capture a thought', attributes: { href: '#/thoughts/new' } });
          empty.append(journalLink, thoughtLink);
          timeline.append(empty);
        } else if (firstNewFocus && returnFocus) firstNewFocus.focus();
      }
    } catch (caught) {
      error.textContent = caught.message;
      loadButton.textContent = 'Retry';
      setStatus('Unable to load memories.', 'error');
    } finally {
      timeline.setAttribute('aria-busy', 'false');
      loadButton.disabled = false;
    }
  }

  loadButton.addEventListener('click', load);
  controls.append(error, loadButton);
  app.replaceChildren(heading, intro, timeline, controls);
  await load();
  if (heading.isConnected) heading.focus();
}
```

- [ ] **Step 5: Add minimal responsive styles**

Add styles using existing tokens only:

```css
.memories-timeline, .memory-day { display: grid; gap: 1rem; }
.memories-timeline { width: min(100%, 52rem); margin-top: 1.5rem; }
.memory-day { min-width: 0; }
.memory-day > h3 { margin: 1rem 0 0; color: var(--text-muted); font-size: .9rem; }
.memory-card { min-width: 0; padding: 1rem 1.1rem; display: grid; gap: .45rem; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: .75rem; box-shadow: 0 4px 12px var(--shadow); text-decoration: none; overflow-wrap: anywhere; }
.memory-card:hover { color: var(--text); border-color: var(--accent); }
.memory-kind, .memory-card time { color: var(--text-muted); font-size: .75rem; }
.memory-card p { margin: 0; }
.memories-controls { width: min(100%, 52rem); min-height: 3rem; margin-top: 1rem; display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
.memories-controls button { min-height: 44px; margin-left: auto; }
.memories-error { margin: 0; color: var(--danger); }
.memories-empty { padding: 2rem; text-align: center; background: var(--surface); border: 1px solid var(--border); border-radius: .75rem; }
.memories-empty a { display: inline-block; margin: .5rem; }
```

- [ ] **Step 6: Run the UI-focused tests and full suite**

Run:

```powershell
node --test --test-name-pattern="shared shell|wishlist UI filters and quick actions" test/journal.test.js
npm test
```

Expected: focused tests PASS, then all tests PASS.

- [ ] **Step 7: Perform manual responsive and keyboard verification**

Start the worktree app with the primary checkout's existing local `.env`, open `#/memories`, and verify:

```powershell
node --env-file-if-exists=../../.env server.js
```

Check widths 375, 768, 1024, and 1440 pixels in both themes. Tab through Memories, activate source links and **Load older memories**, force one failed request to confirm **Retry**, and confirm there is no horizontal scroll or hover layout shift.

- [ ] **Step 8: Commit the UI slice**

```powershell
git add public/index.html public/app.js public/styles.css test/journal.test.js
git commit -m "feat: add memories timeline interface"
```

---

### Task 4: Final verification and branch review

**Files:**
- Verify: `journal-db.js`
- Verify: `server.js`
- Verify: `public/index.html`
- Verify: `public/app.js`
- Verify: `public/styles.css`
- Verify: `test/journal.test.js`

**Interfaces:**
- Consumes: all Tasks 1-3 deliverables.
- Produces: a clean, reviewable `codex/memories-timeline` branch implementing the approved spec.

- [ ] **Step 1: Run whitespace, status, and full automated checks**

```powershell
git diff --check main...HEAD
npm test
git status --short
```

Expected: no whitespace errors, all tests PASS, and no uncommitted files.

- [ ] **Step 2: Inspect the complete feature diff**

```powershell
git diff --stat main...HEAD
git diff main...HEAD -- journal-db.js server.js public/index.html public/app.js public/styles.css test/journal.test.js
```

Confirm every query contains `user_id = ?`, the HTTP route only uses the authenticated `userId`, cursor values are validation and pagination inputs only, full content never reaches the response, and no excluded feature entered the diff.

- [ ] **Step 3: Request independent code review**

Ask the reviewer to compare `main...HEAD` against `docs/superpowers/specs/2026-09-10-memories-timeline-design.md`, with emphasis on tenant isolation, pagination gaps/duplicates, time-zone grouping, keyboard focus, and mobile overflow. Address only findings that violate the approved spec or introduce a concrete defect.
