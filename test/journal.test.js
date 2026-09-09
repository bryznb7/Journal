import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { openJournalDb, wishlistState } from '../journal-db.js';
import { importDiscordMessages } from '../import-discord.js';
import { createClerkAuthenticator, loadAuthConfig } from '../auth.js';
import { createServer } from '../server.js';
import { applySettings, backupPreview, calendarMonthDays, createAutosaver, createThoughtSaver, lifeWeeks, localDateString, setupGlobalSearch, thoughtLabel } from '../public/app.js';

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

test('shared shell includes accessible sidebar search and theme hooks', async () => {
  const html = await readFile(path.join(process.cwd(), 'public/index.html'), 'utf8');
  const app = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  const css = await readFile(path.join(process.cwd(), 'public/styles.css'), 'utf8');
  assert.match(html, /class="app-sidebar"/);
  assert.match(html, /id="global-search"/);
  assert.match(html, /aria-label="Primary navigation"/);
  assert.match(html, /data-route="dashboard"/);
  assert.match(html, /id="current-date"/);
  assert.match(html, /class="nav-icon"/);
  assert.match(app, /function applySettings/);
  assert.match(app, /AbortController/);
  assert.match(css, /\[data-theme="dark"\]/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /#app \{ width: min\(100%, 100rem\);/);
  assert.match(css, /@media \(max-width: 1100px\)/);
  assert.match(css, /grid-template-columns: repeat\(100, minmax\(0, 1fr\)\)/);
  assert.match(css, /--life-week-size: clamp\(4px, .36vw, 6px\)/);
  assert.match(css, /life-weeks-hero/);
});

test('settings UI includes appearance modes and fixed accents', async () => {
  const source = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  assert.match(source, /Appearance/);
  for (const value of ['light', 'dark', 'system', 'green', 'blue', 'plum', 'terracotta', 'gold']) assert.match(source, new RegExp(value));
  assert.match(source, /\/api\/settings/);
});

test('settings UI preserves pending choices and rolls back to the last successful save', async () => {
  const journal = openJournalDb({ filePath: ':memory:', beforeRestorePath: '' });
  const previous = Object.fromEntries(['document', 'fetch', 'location', 'window'].map((key) => [key, globalThis[key]]));
  class Node {
    constructor(name = '') { this.name = name; this.children = []; this.events = {}; this.attributes = {}; this.dataset = {}; }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    addEventListener(type, handler) { (this.events[type] ??= []).push(handler); }
    find(predicate) { return predicate(this) ? this : this.children.map((node) => node.find(predicate)).find(Boolean); }
    get isConnected() { return this === document.body || Boolean(this.parent?.isConnected); }
    focus() { document.activeElement = this; }
  }
  const body = new Node('body');
  const app = new Node('main'); app.setAttribute('id', 'app');
  const status = new Node('p'); status.setAttribute('id', 'status');
  body.append(app, status);
  globalThis.document = { body, documentElement: new Node('html'), createElement: (name) => new Node(name), querySelector: (selector) => selector === '#app' ? app : selector === '#status' ? status : undefined };
  globalThis.location = { hash: '#/settings' };
  const pending = [];
  globalThis.fetch = (url, options = {}) => {
    if (url === '/api/settings' && !options.method) return Promise.resolve({ ok: true, status: 200, json: async () => journal.getSettings() });
    if (url === '/api/thought-types') return Promise.resolve({ ok: true, status: 200, json: async () => [] });
    if (url === '/api/settings') return new Promise((resolve, reject) => pending.push({ options, resolve: () => resolve({ ok: true, status: 200, json: async () => journal.updateSettings(JSON.parse(options.body)) }), reject }));
    throw new Error(`Unexpected request: ${url}`);
  };
  try {
    const { renderSettings } = await import('../public/app.js?settings-race-test');
    await renderSettings();
    const option = (value) => app.find((node) => node.attributes.value === value);
    option('dark').events.change[0]();
    option('gold').events.change[0]();
    await new Promise(setImmediate);
    assert.equal(pending.length, 1);
    pending[0].resolve();
    await new Promise(setImmediate);
    assert.deepEqual(document.documentElement.dataset, { theme: 'dark', accent: 'gold' });
    assert.equal(pending.length, 2);
    pending[1].reject(new Error('Latest save failed.'));
    await new Promise(setImmediate);
    assert.deepEqual(document.documentElement.dataset, { theme: 'dark', accent: 'green' });
    assert.deepEqual(journal.getSettings(), { appearanceMode: 'dark', accentColor: 'green', birthDate: null });
    assert.equal(option('dark').checked, true);
    assert.equal(option('green').checked, true);
    assert.equal(option('gold').checked, false);
    option('light').events.change[0]();
    option('blue').events.change[0]();
    await new Promise(setImmediate);
    assert.equal(pending.length, 3);
    pending[2].reject(new Error('Older save failed.'));
    await new Promise(setImmediate);
    assert.deepEqual(document.documentElement.dataset, { theme: 'light', accent: 'blue' });
    assert.equal(pending.length, 4);
    pending[3].resolve();
    await new Promise(setImmediate);
    assert.deepEqual(document.documentElement.dataset, { theme: 'light', accent: 'blue' });
    assert.deepEqual(journal.getSettings(), { appearanceMode: 'light', accentColor: 'blue', birthDate: null });
  } finally {
    journal.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('shared shell search debounces, discards stale results, renders safe links, and dismisses', async (t) => {
  const previous = Object.fromEntries(['document', 'window', 'location', 'fetch'].map((key) => [key, globalThis[key]]));
  class Node {
    constructor(name = '') { this.name = name; this.children = []; this.events = {}; this.attributes = {}; this.dataset = {}; this.value = ''; this.hidden = true; }
    setAttribute(key, value) { this.attributes[key] = value; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    addEventListener(type, handler) { (this.events[type] ??= []).push(handler); }
    emit(type, event = {}) { for (const handler of this.events[type] ?? []) handler(event); }
    querySelector(name) { return this.children.find((node) => node.name === name) ?? this.children.map((node) => node.querySelector(name)).find(Boolean); }
    contains(target) { return this === target || this.children.some((node) => node.contains(target)); }
    focus() { document.activeElement = this; }
  }
  const search = new Node('input');
  const results = new Node('div');
  const requests = [];
  globalThis.document = Object.assign(new Node(), { documentElement: new Node(), createElement: (name) => new Node(name), querySelector: (id) => id === '#global-search' ? search : results });
  globalThis.window = new Node();
  globalThis.location = { hash: '' };
  globalThis.fetch = (url, { signal }) => new Promise((resolve) => requests.push({ url, signal, resolve: (body) => resolve({ ok: true, status: 200, json: async () => body }) }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const input = (value) => { search.value = value; search.emit('input'); };
  try {
    applySettings({ appearanceMode: 'dark', accentColor: 'blue' });
    assert.deepEqual(document.documentElement.dataset, { theme: 'dark', accent: 'blue' });
    setupGlobalSearch();
    input('   ');
    t.mock.timers.tick(250);
    assert.equal(requests.length, 0);
    input('old');
    t.mock.timers.tick(249);
    assert.equal(requests.length, 0);
    t.mock.timers.tick(1);
    input('%_<script>');
    assert.equal(requests[0].signal.aborted, true);
    t.mock.timers.tick(250);
    requests[1].resolve({ journal: [{ date: '2026-09-07', content: '<script>journal</script>' }], thoughts: [{ id: 7, title: '<img>', content: 'thought' }], wishlist: [{ id: 9, title: 'Wish', notes: 'notes' }] });
    await new Promise(setImmediate);
    assert.equal(requests[1].url, '/api/search?q=%25_%3Cscript%3E');
    assert.equal(results.hidden, false);
    assert.equal(search.attributes['aria-expanded'], 'true');
    const links = results.children.map((section) => section.querySelector('a'));
    assert.deepEqual(links.map((link) => link.attributes.href), ['#/journal/2026-09-07', '#/thoughts/7', '#/wishlist?item=9']);
    assert.equal(links[0].children[1].textContent, '<script>journal</script>');
    assert.equal(links[1].children[0].textContent, '<img>');
    requests[0].resolve({ journal: [], thoughts: [], wishlist: [] });
    await new Promise(setImmediate);
    assert.equal(results.children.length, 3);
    search.emit('keydown', { key: 'ArrowDown', preventDefault() {} });
    assert.equal(document.activeElement, links[0]);
    links[2].emit('click', { preventDefault() {} });
    assert.equal(location.hash, '#/wishlist?item=9');
    assert.equal(results.hidden, true);
    input('pending');
    search.focus();
    document.emit('keydown', { key: 'Escape' });
    t.mock.timers.tick(250);
    assert.equal(requests.length, 2);
    assert.equal(search.attributes['aria-expanded'], 'false');
    input('new');
    t.mock.timers.tick(250);
    input('');
    requests[2].resolve({ journal: [], thoughts: [], wishlist: [] });
    await new Promise(setImmediate);
    assert.equal(results.hidden, true);
    assert.equal(results.children.length, 0);
  } finally {
    t.mock.timers.reset();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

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

test('Discord import converts UTC timestamps to Taipei dates and preserves existing entries', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    try {
      journal.saveDailyEntry('2025-11-03', 'Already here', new Date('2025-11-03T12:00:00Z'));
      const result = importDiscordMessages(journal, [
        { ID: 2, Timestamp: '2025-11-01 16:00:00', Contents: 'Second' },
        { ID: 1, Timestamp: '2025-11-01 15:00:00', Contents: 'First' },
        { ID: 3, Timestamp: '2025-11-02 16:01:00', Contents: 'Do not overwrite' },
        { ID: 4, Timestamp: '2025-11-03 08:00:00', Contents: '' }
      ], new Date('2026-09-02T12:00:00Z'));
      assert.deepEqual(result, { imported: 2, skipped: 1 });
      assert.equal(journal.getDailyEntry('2025-11-01').content, 'First');
      assert.equal(journal.getDailyEntry('2025-11-02').content, 'Second');
      assert.equal(journal.getDailyEntry('2025-11-03').content, 'Already here');
    } finally {
      journal.close();
    }
  });
});

test('wishlist state is derived in priority order', () => {
  assert.equal(wishlistState({ startsOn: '2026-09-03', endsOn: '2026-09-05', completedAt: null }, '2026-09-02'), 'upcoming');
  assert.equal(wishlistState({ startsOn: '2026-09-02', endsOn: '2026-09-05', completedAt: null }, '2026-09-02'), 'active');
  assert.equal(wishlistState({ startsOn: '2026-08-30', endsOn: '2026-09-01', completedAt: null }, '2026-09-02'), 'overdue');
  assert.equal(wishlistState({ startsOn: '2026-08-30', endsOn: '2026-09-01', completedAt: '2026-09-01T10:00:00Z' }, '2026-09-02'), 'complete');
});

test('settings validate and persist birth dates after reopen', async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, 'journal.db');
    let journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db') });
    assert.deepEqual(journal.getSettings(), { appearanceMode: 'system', accentColor: 'green', birthDate: null });
    assert.deepEqual(journal.updateSettings({ appearanceMode: 'dark', accentColor: 'plum', birthDate: '2000-02-29' }), { appearanceMode: 'dark', accentColor: 'plum', birthDate: '2000-02-29' });
    assert.throws(() => journal.updateSettings({ appearanceMode: 'night', accentColor: 'plum' }), /appearance/i);
    assert.throws(() => journal.updateSettings({ appearanceMode: 'dark', accentColor: 'plum', birthDate: '3000-01-01' }), /birth date/i);
    journal.close();
    journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db') });
    try { assert.deepEqual(journal.getSettings(), { appearanceMode: 'dark', accentColor: 'plum', birthDate: '2000-02-29' }); }
    finally { journal.close(); }
  });
});

test('version 1 backup restores with current defaults', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      const legacy = { schemaVersion: 1, exportedAt: '2026-09-07T00:00:00.000Z', dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: [] };
      legacy.wishlistItems = [
        { id: 4, title: 'Unfinished wish', notes: 'Keep my notes', timeframe: 'week', startsOn: '2026-09-01', endsOn: '2026-09-07', completedAt: null, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-02T00:00:00.000Z' },
        { id: 9, title: 'Completed wish', notes: 'Already done', timeframe: 'day', startsOn: '2026-09-03', endsOn: '2026-09-03', completedAt: '2026-09-03T12:00:00.000Z', createdAt: '2026-09-03T00:00:00.000Z', updatedAt: '2026-09-03T12:00:00.000Z' }
      ];
      journal.updateSettings({ appearanceMode: 'dark', accentColor: 'gold' });
      assert.deepEqual(await journal.restoreBackup(legacy), { dailyEntries: 0, thoughtTypes: 0, thoughts: 0, wishlistItems: 2 });
      const exported = journal.exportBackup(new Date('2026-09-07T01:00:00.000Z'));
      assert.equal(exported.schemaVersion, 3);
      assert.deepEqual(exported.settings, { appearanceMode: 'system', accentColor: 'green', birthDate: null });
      assert.deepEqual(exported.wishlistItems, [
        { ...legacy.wishlistItems[0], timeframe: 'custom', category: 'Uncategorized', progress: 0, droppedAt: null },
        { ...legacy.wishlistItems[1], timeframe: 'custom', category: 'Uncategorized', progress: 100, droppedAt: null }
      ]);
    } finally { journal.close(); }
  });
});

test('version 1 database migrates wishlist data to version 3 without loss', async () => {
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
      assert.equal(journal.schemaVersion(), 3);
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
      assert.throws(() => journal.createWishlistItem({
        title: 'Bad category', notes: '', category: 42, progress: 0,
        startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null, now: new Date()
      }), (error) => error.code === 'invalid_input' && /category/i.test(error.message));
      assert.throws(() => journal.updateWishlistItem(item.id, { ...item, progress: 101, now: new Date() }), /progress/i);
      assert.throws(() => journal.updateWishlistItem(item.id, { ...item, completedAt: '2026-09-07T10:00:00.000Z', droppedAt: '2026-09-07T10:00:00.000Z', now: new Date() }), /status/i);
      assert.equal(wishlistState({ ...item, droppedAt: '2026-09-07T10:00:00.000Z' }, '2026-09-07'), 'dropped');
    } finally { journal.close(); }
  });
});

test('wishlist database uses custom date ranges and converts legacy timeframes', async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, 'journal.db');
    const legacy = new Database(filePath);
    legacy.exec(`
      CREATE TABLE wishlist_items (
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL,
        timeframe TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL,
        completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      )
    `);
    legacy.prepare('INSERT INTO wishlist_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      1, 'Legacy day', '', 'day', '2026-09-02', '2026-09-02', null,
      '2026-09-01T10:00:00.000Z', '2026-09-01T10:00:00.000Z'
    );
    legacy.close();
    const journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    try {
      const custom = journal.createWishlistItem({ title: 'Trip', notes: 'Pack light', startsOn: '2026-09-03', endsOn: '2026-09-05', completedAt: null, now: new Date('2026-09-02T10:00:00Z') });
      assert.equal(custom.state, 'upcoming');
      assert.equal(Object.hasOwn(custom, 'timeframe'), false);
      assert.deepEqual(journal.listWishlistItems({ today: '2026-09-02' }).map(({ id }) => id), [1, custom.id]);
      assert.equal(journal.exportBackup(new Date('2026-09-02T11:00:00Z')).wishlistItems[0].timeframe, 'custom');
      const complete = journal.updateWishlistItem(custom.id, { title: custom.title, notes: '', startsOn: custom.startsOn, endsOn: custom.endsOn, completedAt: '2026-09-02T12:00:00.000Z', now: new Date('2026-09-02T12:00:00Z') });
      assert.equal(complete.state, 'complete');
      assert.throws(() => journal.createWishlistItem({ title: 'Bad', notes: '', startsOn: '2026-09-05', endsOn: '2026-09-03', completedAt: null, now: new Date() }), /range/i);
      assert.throws(() => journal.createWishlistItem({ title: 'x'.repeat(201), notes: '', startsOn: '2026-09-02', endsOn: '2026-09-02', completedAt: null, now: new Date() }), /title/i);
    } finally {
      journal.close();
    }
  });
});

test('wishlist HTTP routes use custom dates and refresh the achieved date when reticked', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    try {
      await withServer(journal, async (origin) => {
        const created = await fetch(`${origin}/api/wishlist`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Today task', notes: '', startsOn: '2026-09-02', endsOn: '2026-09-04' })
        });
        assert.equal(created.status, 201);
        const item = await created.json();
        assert.equal(item.endsOn, '2026-09-04');
        assert.equal(Object.hasOwn(item, 'timeframe'), false);
        assert.deepEqual((await fetch(`${origin}/api/wishlist`).then((response) => response.json())).map(({ id }) => id), [item.id]);
        const payload = { title: item.title, notes: item.notes, startsOn: item.startsOn, endsOn: item.endsOn };
        const firstAchievedAt = '2026-09-02T12:00:00.000Z';
        const completed = await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, completedAt: firstAchievedAt })
        });
        assert.equal(completed.status, 200);
        assert.equal((await completed.json()).completedAt, firstAchievedAt);
        await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...payload, completedAt: null })
        });
        const secondAchievedAt = '2026-09-03T09:30:00.000Z';
        const reticked = await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...payload, completedAt: secondAchievedAt })
        }).then((response) => response.json());
        assert.equal(reticked.completedAt, secondAchievedAt);
        const badRange = await fetch(`${origin}/api/wishlist`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Impossible', notes: '', startsOn: '2026-09-05', endsOn: '2026-09-03' })
        });
        assert.equal(badRange.status, 400);
        assert.equal((await badRange.json()).error.code, 'invalid_date_range');
        assert.equal((await fetch(`${origin}/api/wishlist/${item.id}`, { method: 'DELETE' })).status, 204);
        assert.deepEqual(await fetch(`${origin}/api/wishlist`).then((response) => response.json()), []);
      });
    } finally {
      journal.close();
    }
  });
});

test('wishlist API rejects noncanonical completion timestamps and exports restorable writes', async () => {
  await withTempDir(async (dir) => {
    const source = openJournalDb({ filePath: path.join(dir, 'source.db'), beforeRestorePath: path.join(dir, 'source-before-restore.db') });
    const target = openJournalDb({ filePath: path.join(dir, 'target.db'), beforeRestorePath: path.join(dir, 'target-before-restore.db') });
    try {
      await withServer(source, async (origin) => {
        const item = await fetch(`${origin}/api/wishlist`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Finish safely', notes: '', startsOn: '2026-09-02', endsOn: '2026-09-03' })
        }).then((response) => response.json());
        const payload = { title: item.title, notes: item.notes, startsOn: item.startsOn, endsOn: item.endsOn };
        const noncanonical = await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, completedAt: '2026-09-02T12:00:00Z' })
        });
        assert.equal(noncanonical.status, 400);
        const completedAt = '2026-09-02T12:00:00.000Z';
        const completed = await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, completedAt })
        });
        assert.equal(completed.status, 200);
        const backup = await fetch(`${origin}/api/backup`).then((response) => response.json());
        await target.restoreBackup(backup);
        assert.equal(target.exportBackup(new Date('2026-09-03T00:00:00.000Z')).wishlistItems[0].completedAt, completedAt);
      });
    } finally {
      source.close();
      target.close();
    }
  });
});

test('foundation creates a database and serves health plus the app shell', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({
      filePath: path.join(dir, 'journal.db'),
      beforeRestorePath: path.join(dir, 'journal-before-restore.db')
    });
    try {
      await withServer(journal, async (origin) => {
        const health = await fetch(`${origin}/api/health`);
        assert.equal(health.status, 200);
        assert.deepEqual(await health.json(), { ok: true });
        const page = await fetch(origin);
        assert.equal(page.status, 200);
        assert.match(await page.text(), /Daybook/);
        const blocked = await fetch(`${origin}/..%2Fpackage.json`);
        assert.equal(blocked.status, 404);
        assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
      });
    } finally {
      journal.close();
    }
    assert.ok(await readFile(path.join(dir, 'journal.db')));
  });
});

test('app shell exposes navigation, skip target, status, and self-hosted fonts', async () => {
  const html = await readFile(path.resolve('public/index.html'), 'utf8');
  const css = await readFile(path.resolve('public/styles.css'), 'utf8');
  const appSource = await readFile(path.resolve('public/app.js'), 'utf8');
  assert.match(html, /class="skip-link"/);
  assert.match(html, /id="primary-nav"/);
  assert.match(html, /id="app"[^>]*tabindex="-1"/);
  assert.match(html, /id="status"[^>]*aria-live="polite"/);
  assert.match(css, /@font-face[\s\S]*Newsreader/);
  assert.match(css, /@font-face[\s\S]*Plus Jakarta Sans/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /:focus-visible/);
  assert.doesNotMatch(css, /#status:empty\s*\{[^}]*display:\s*none/i);
  assert.doesNotMatch(appSource, /wishlist-timeframe|Wishlist timeframe/);
  assert.match(appSource, /Achieved on/);
});

test('wishlist UI renders filters and dropped controls without category or progress controls', async () => {
  const source = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  for (const name of ['wishlistFilter', 'wishlist-state', 'droppedAt', 'Dropped']) assert.ok(source.includes(name), `Missing ${name}`);
});

test('wishlist UI filters and quick actions, journal dashboard saves, and thought card deletion work', async () => {
  const previous = Object.fromEntries(['document', 'location', 'history', 'fetch', 'sessionStorage'].map((key) => [key, globalThis[key]]));
  class Node {
    constructor(name) { this.name = name; this.children = []; this.events = {}; this.attributes = {}; this.dataset = {}; this.value = ''; }
    setAttribute(key, value) { this.attributes[key] = String(value); if (key === 'value') this.value = String(value); }
    append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
    replaceChildren(...nodes) { for (const node of this.children) node.parent = null; this.children = []; this.append(...nodes); }
    addEventListener(type, handler) { (this.events[type] ??= []).push(handler); }
    async emit(type, event = {}) { for (const handler of this.events[type] ?? []) await handler({ preventDefault() {}, ...event }); }
    find(predicate) { return predicate(this) ? this : this.children.map((node) => node.find(predicate)).find(Boolean); }
    querySelector(selector) {
      if (selector.includes('[')) throw new SyntaxError('Invalid selector');
      return this.find((node) => selector.startsWith('#') ? node.attributes.id === selector.slice(1) : node.name === selector);
    }
    get isConnected() { return this === document.body || Boolean(this.parent?.isConnected); }
    focus() { document.activeElement = this; }
    remove() { this.parent.children = this.parent.children.filter((node) => node !== this); this.parent = null; }
    showModal() {}
    click() { return this.emit('click'); }
    close() { return this.emit('close'); }
  }
  const body = new Node('body');
  const app = new Node('main'); app.setAttribute('id', 'app');
  const status = new Node('p'); status.setAttribute('id', 'status');
  body.append(app, status);
  globalThis.document = { body, createElement: (name) => new Node(name), querySelector: (selector) => body.querySelector(selector) };
  globalThis.location = { hash: '#/wishlist' };
  globalThis.history = { replaceState: (_state, _title, hash) => { location.hash = hash; } };
  const items = ['active', 'upcoming', 'overdue', 'complete', 'dropped'].map((state, index) => ({ id: index + 1, title: `Wish ${index + 1}`, notes: '<b>Keep literal</b>', category: 'Travel', progress: state === 'complete' ? 100 : 25, startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: state === 'complete' ? '2026-09-07T00:00:00.000Z' : null, droppedAt: state === 'dropped' ? '2026-09-07T00:00:00.000Z' : null, state }));
  const writes = [];
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === 'PUT') {
      const payload = JSON.parse(options.body);
      writes.push(payload);
      const item = items.find((entry) => url.endsWith(`/${entry.id}`));
      Object.assign(item, payload, { state: payload.completedAt ? 'complete' : payload.droppedAt ? 'dropped' : 'active' });
    }
    return { ok: true, status: 200, json: async () => items };
  };
  const findText = (text) => app.find((node) => node.textContent === text);
  try {
    const { renderWishlist, openWishlistDialog } = await import('../public/app.js?wishlist-ui-test');
    await renderWishlist();
    assert.ok(findText('All (5)'));
    assert.ok(findText('Active (3)'));
    assert.ok(findText('Completed (1)'));
    assert.ok(findText('Dropped (1)'));
    assert.ok(findText('<b>Keep literal</b>'));
    assert.equal(app.querySelector('progress'), undefined);
    await findText('All (5)').emit('keydown', { key: 'ArrowRight' });
    await new Promise(setImmediate);
    assert.equal(document.activeElement.attributes.id, 'wishlist-filter-active');
    assert.equal(document.activeElement.attributes['aria-selected'], 'true');
    assert.ok(findText('Wish 2'));
    assert.ok(findText('Wish 3'));
    assert.equal(findText('Wish 5'), undefined);
    location.hash = '#/wishlist?item=5';
    await renderWishlist();
    assert.equal(document.activeElement.attributes.id, 'wishlist-item-5');
    assert.equal(location.hash, '#/wishlist');
    await findText('Restore').emit('click');
    assert.equal(writes.at(-1).droppedAt, null);
    assert.equal(writes.at(-1).category, 'Travel');
    assert.equal(writes.at(-1).progress, 25);
    const checkbox = app.querySelector('input');
    checkbox.checked = true;
    await checkbox.emit('change');
    assert.equal(writes.at(-1).progress, 25);
    assert.equal(writes.at(-1).droppedAt, null);
    assert.ok(writes.at(-1).completedAt);
    openWishlistDialog(items[0]);
    const dialog = body.querySelector('dialog');
    assert.equal(dialog.querySelector('#wishlist-category'), undefined);
    assert.equal(dialog.querySelector('#wishlist-progress'), undefined);
    dialog.querySelector('#wishlist-status').value = 'dropped';
    await dialog.querySelector('form').emit('submit');
    assert.equal(writes.at(-1).completedAt, null);
    assert.ok(writes.at(-1).droppedAt);
    assert.equal(writes.at(-1).notes, '<b>Keep literal</b>');
    location.hash = '#/wishlist?item=%5B';
    await renderWishlist();
    assert.ok(findText('Wish 1'));
    assert.equal(location.hash, '#/wishlist');
    location.hash = '#/wishlist?new=1';
    await renderWishlist();
    const newDialog = body.querySelector('dialog');
    assert.ok(newDialog);
    assert.equal(document.activeElement.attributes.id, 'wishlist-title');
    assert.equal(location.hash, '#/wishlist');
    await newDialog.close();
    await renderWishlist();
    assert.equal(body.querySelector('dialog'), undefined);

    const drafts = new Map();
    globalThis.sessionStorage = { getItem: (key) => drafts.get(key) ?? null, setItem: (key, value) => drafts.set(key, value), removeItem: (key) => drafts.delete(key) };
    const requests = [];
    const thought = { id: 7, title: '<b>Literal title</b>', content: 'First line\nSecond line', typeName: 'Work', updatedAt: '2026-09-07T00:00:00.000Z' };
    const mapStart = new Date(`${localDateString()}T00:00:00Z`);
    mapStart.setUTCDate(mapStart.getUTCDate() - 53 * 7);
    const dashboard = { month: { daysWritten: 2, wordsWritten: 3, completionPercent: 29 }, streak: { count: 2 }, recentThoughts: [thought], wishlist: { active: 1, completed: 2, dropped: 1 }, birthDate: mapStart.toISOString().slice(0, 10) };
    globalThis.fetch = async (url, options = {}) => {
      requests.push({ url, options });
      const result = url.startsWith('/api/dashboard') ? dashboard : url.startsWith('/api/journal/month') ? ['2026-09-07'] : url.startsWith('/api/journal/') ? { content: 'Saved entry' } : url === '/api/thought-types' ? [{ id: 1, name: 'Work' }] : [thought];
      return { ok: true, status: 200, json: async () => result };
    };
    const { renderDashboard, renderJournal, renderThoughtList } = await import('../public/app.js?wishlist-ui-test');
    await renderJournal('2026-09-07');
    assert.deepEqual(requests.slice(0, 2).map(({ url }) => url).sort(), ['/api/journal/2026-09-07', '/api/journal/month/2026-09']);
    assert.ok(app.find((node) => node.className === 'journal-page-heading'));
    assert.ok(app.find((node) => node.className === 'journal-calendar-card'));
    assert.ok(app.find((node) => node.className?.includes('journal-editor-toolbar')));
    assert.equal(app.find((node) => node.className?.includes('dashboard-quick-actions')), undefined);
    assert.equal(findText('Save entry').attributes.type, 'button');
    assert.equal(app.querySelector('#journal-content').value, 'Saved entry');
    assert.equal(app.find((node) => node.attributes['aria-current'] === 'date').textContent, 7);
    assert.equal(document.activeElement.name, 'h2');
    const content = app.querySelector('#journal-content');
    content.value = 'New written words';
    await content.emit('input');
    await findText('Retry save').emit('click');
    assert.equal(JSON.parse(requests.find(({ options }) => options.method === 'PUT').options.body).content, 'New written words');
    assert.ok(findText('3 words'));
    assert.equal(requests.filter(({ url }) => url.startsWith('/api/dashboard')).length, 0);
    app.querySelector('#journal-month').value = '2026-08';
    await app.querySelector('#journal-month').emit('change');
    assert.ok(requests.some(({ url }) => url === '/api/journal/month/2026-08'));
    await renderDashboard();
    const lifeGrid = app.find((node) => node.className === 'life-weeks-grid');
    assert.ok(findText('Life in weeks'));
    assert.ok(findText('Each dot represents one week.'));
    assert.equal(lifeGrid.children.length, 100 * 52);
    assert.equal(lifeWeeks(dashboard.birthDate), 53);
    assert.match(lifeGrid.children[1].className, /is-lived/);
    assert.equal(lifeGrid.children[2].className, 'life-week');
    assert.match(lifeGrid.children[1].className, /is-current/);
    assert.ok(app.find((node) => node.className?.includes('dashboard-quick-actions')));
    assert.ok(app.find((node) => node.className === 'journal-month-card'));
    assert.ok(findText('29%'));
    assert.ok(findText('2 days'));
    assert.equal(findText('Add thought').parent.attributes.href, '#/thoughts/new');
    assert.equal(findText('Add to wishlist').parent.attributes.href, '#/wishlist?new=1');
    assert.equal(findText('<b>Literal title</b>').parent.attributes.href, '#/thoughts/7');
    assert.ok(app.find((node) => node.className === 'dashboard-wishlist-summary'));
    assert.equal(app.find((node) => node.className === 'journal-progress-ring'), undefined);
    await renderThoughtList({ query: 'literal', typeId: '1' });
    assert.ok(requests.some(({ url }) => url === '/api/thoughts?q=literal&typeId=1'));
    assert.ok(app.find((node) => node.className === 'thought-card'));
    assert.ok(findText('First line\nSecond line'));
    await findText('Delete').emit('click');
    const confirmation = body.querySelector('dialog');
    assert.ok(confirmation);
    assert.equal(requests.some(({ options }) => options.method === 'DELETE'), false);
    confirmation.returnValue = 'confirm';
    await confirmation.close();
    assert.ok(requests.some(({ url, options }) => url === '/api/thoughts/7' && options.method === 'DELETE'));
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('journal dashboard and thought cards expose redesign landmarks', async () => {
  const source = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  assert.match(source, /journal-month-card/);
  assert.match(source, /journal-editor-toolbar/);
  assert.match(source, /Quick actions/);
  assert.match(source, /Recent thoughts/);
  assert.match(source, /wishlist-progress/);
  assert.match(source, /thought-card/);
});

test('calendar month model includes every dated day with its weekday', () => {
  const days = calendarMonthDays('2024-02');
  assert.deepEqual(days[0], { date: '2024-02-01', day: 1, weekday: 4 });
  assert.deepEqual(days.at(-1), { date: '2024-02-29', day: 29, weekday: 4 });
  assert.throws(() => calendarMonthDays('2026-13'), /month/i);
});

test('life weeks counts leap days as elapsed time', () => {
  assert.equal(lifeWeeks('2024-02-29', '2024-03-07'), 1);
  assert.equal(lifeWeeks('2024-02-29', '2024-03-14'), 2);
});

test('thought labels ignore whitespace-only titles', () => {
  assert.equal(thoughtLabel({ title: '   ', content: '\n  First written line\nSecond' }), 'First written line');
});

test('daily journal stores valid entries and derives month activity and streaks', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({
      filePath: path.join(dir, 'journal.db'),
      beforeRestorePath: path.join(dir, 'journal-before-restore.db')
    });
    try {
      const first = journal.saveDailyEntry('2026-09-01', 'First day', new Date('2026-09-01T10:00:00Z'));
      assert.equal(first.content, 'First day');
      assert.equal(journal.getDailyEntry('2026-09-01').content, 'First day');
      journal.saveDailyEntry('2026-09-01', 'Edited day', new Date('2026-09-01T11:00:00Z'));
      assert.equal(journal.getDailyEntry('2026-09-01').content, 'Edited day');
      journal.saveDailyEntry('2026-09-02', 'Second day', new Date('2026-09-02T10:00:00Z'));
      journal.saveDailyEntry('2026-09-03', '   ', new Date('2026-09-03T10:00:00Z'));
      assert.deepEqual(journal.listJournalMonth('2026-09'), ['2026-09-01', '2026-09-02']);
      assert.deepEqual(journal.getStreak('2026-09-02'), { count: 2, endsOn: '2026-09-02' });
      assert.deepEqual(journal.getStreak('2026-09-03'), { count: 2, endsOn: '2026-09-02' });
      assert.deepEqual(journal.getStreak('2026-09-04'), { count: 0, endsOn: null });
      journal.saveDailyEntry('2026-09-10', 'A future note', new Date('2026-09-10T10:00:00Z'));
      assert.deepEqual(journal.getStreak('2026-09-02'), { count: 2, endsOn: '2026-09-02' });
      assert.throws(() => journal.getDailyEntry('2026-02-30'), /date/i);
    } finally {
      journal.close();
    }
  });
});

test('dashboard derives monthly writing and wishlist summaries', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      journal.saveDailyEntry('2026-09-01', 'one two', new Date('2026-09-01T10:00:00.000Z'));
      journal.saveDailyEntry('2026-09-03', 'three', new Date('2026-09-03T10:00:00.000Z'));
      const type = journal.createThoughtType('Work');
      journal.createThought({ typeId: type.id, title: 'Recent', content: 'Latest note', now: new Date('2026-09-07T11:00:00.000Z') });
      journal.createWishlistItem({ title: 'Goal', notes: '', category: 'Work', progress: 50, startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null, now: new Date('2026-09-07T12:00:00.000Z') });
      for (const item of [
        { title: 'Upcoming', startsOn: '2026-10-01', endsOn: '2026-10-31' },
        { title: 'Overdue', startsOn: '2026-08-01', endsOn: '2026-08-31' },
        { title: 'Completed', startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: '2026-09-07T12:00:00.000Z' },
        { title: 'Dropped', startsOn: '2026-09-01', endsOn: '2026-09-30', droppedAt: '2026-09-07T12:00:00.000Z' }
      ]) journal.createWishlistItem({ ...item, notes: '', progress: 50, now: new Date('2026-09-07T12:00:00.000Z') });
      const result = journal.getDashboard({ month: '2026-09', today: '2026-09-07' });
      assert.deepEqual(result.month, { daysWritten: 2, wordsWritten: 3, elapsedDays: 7, completionPercent: 29 });
      assert.equal(result.recentThoughts[0].title, 'Recent');
      assert.deepEqual(result.wishlist, { active: 3, completed: 1, dropped: 1 });
      assert.equal(result.birthDate, null);
    } finally { journal.close(); }
  });
});

test('dashboard ignores whitespace-only writing', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      journal.saveDailyEntry('2026-09-01', '\n\t', new Date('2026-09-01T10:00:00.000Z'));
      journal.saveDailyEntry('2026-09-02', ' \r\n\t\u00a0\u2003 ', new Date('2026-09-02T10:00:00.000Z'));
      assert.deepEqual(journal.getDashboard({ month: '2026-09', today: '2026-09-07' }).month,
        { daysWritten: 0, wordsWritten: 0, elapsedDays: 7, completionPercent: 0 });
    } finally { journal.close(); }
  });
});

test('dashboard completion counts only written dates within elapsed days', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      for (const date of ['2026-09-01', '2026-09-03', '2026-09-04']) journal.saveDailyEntry(date, 'Written', new Date('2026-09-01T10:00:00.000Z'));
      for (const [today, elapsedDays, completionPercent] of [
        ['2026-09-01', 1, 100], ['2026-09-02', 2, 50], ['2026-09-04', 4, 75],
        ['2026-10-01', 30, 10], ['2026-08-31', 0, 0]
      ]) assert.deepEqual(journal.getDashboard({ month: '2026-09', today }).month,
        { daysWritten: 3, wordsWritten: 3, elapsedDays, completionPercent });
    } finally { journal.close(); }
  });
});

test('dashboard recent thoughts are capped at three and ordered by update time then id', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      const thoughts = Array.from({ length: 5 }, (_, index) => journal.createThought({ typeId: null, title: `Thought ${index}`, content: '', now: new Date('2026-09-01T10:00:00.000Z') }));
      journal.updateThought(thoughts[0].id, { ...thoughts[0], now: new Date('2026-09-07T10:00:00.000Z') });
      const result = journal.getDashboard({ month: '2026-09', today: '2026-09-07' });
      assert.deepEqual(result.recentThoughts.map(({ id }) => id), [thoughts[0].id, thoughts[4].id, thoughts[3].id]);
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
      for (let day = 1; day <= 12; day += 1) {
        const date = `2026-09-${String(day).padStart(2, '0')}`;
        const now = new Date(`${date}T10:00:00.000Z`);
        journal.saveDailyEntry(date, 'Matching entry', now);
        journal.createThought({ typeId: null, title: 'Matching thought', content: '', now });
        journal.createWishlistItem({ title: 'Matching wish', notes: '', startsOn: date, endsOn: date, now });
      }
      const capped = journal.searchAll('Matching', '2026-09-07');
      for (const group of Object.values(capped)) assert.equal(group.length, 10);
      assert.deepEqual(capped.journal.map(({ date }) => date), Array.from({ length: 10 }, (_, index) => `2026-09-${String(12 - index).padStart(2, '0')}`));
      for (const group of [capped.thoughts, capped.wishlist]) assert.deepEqual(group.map(({ id }) => id), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    } finally { journal.close(); }
  });
});

test('redesign HTTP routes expose settings dashboard search and wishlist fields', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      await withServer(journal, async (origin) => {
        assert.deepEqual(await fetch(`${origin}/api/settings`).then((response) => response.json()), { appearanceMode: 'system', accentColor: 'green', birthDate: null });
        const settings = await fetch(`${origin}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appearanceMode: 'dark', accentColor: 'blue' }) });
        assert.equal(settings.status, 200);
        assert.deepEqual(await settings.json(), { appearanceMode: 'dark', accentColor: 'blue', birthDate: null });
        const wishlist = await fetch(`${origin}/api/wishlist`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Goal', notes: '', category: 'Work', progress: 25, startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null }) });
        assert.equal((await wishlist.json()).progress, 25);
        assert.equal((await fetch(`${origin}/api/dashboard?month=2026-09`)).status, 200);
        assert.equal((await fetch(`${origin}/api/search?q=Goal`)).status, 200);
        const invalidSettings = await fetch(`${origin}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appearanceMode: 'night', accentColor: 'green' }) });
        assert.equal(invalidSettings.status, 400);
        assert.deepEqual(await invalidSettings.json(), { error: { code: 'invalid_input', message: 'Invalid appearance mode.' } });
        const invalidMonth = await fetch(`${origin}/api/dashboard?month=2026-13`);
        assert.equal(invalidMonth.status, 400);
        assert.deepEqual(await invalidMonth.json(), { error: { code: 'invalid_input', message: 'Invalid date' } });
        for (const query of ['', 'x'.repeat(201)]) {
          const invalidSearch = await fetch(`${origin}/api/search?q=${query}`);
          assert.equal(invalidSearch.status, 400);
          assert.deepEqual(await invalidSearch.json(), { error: { code: 'invalid_input', message: 'Invalid search.' } });
        }
      });
    } finally { journal.close(); }
  });
});

test('daily journal HTTP routes save, load, list, and validate entries', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({
      filePath: path.join(dir, 'journal.db'),
      beforeRestorePath: path.join(dir, 'journal-before-restore.db')
    });
    try {
      await withServer(journal, async (origin) => {
        const today = localDateString();
        const saved = await fetch(`${origin}/api/journal/${today}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: 'A local day' })
        });
        assert.equal(saved.status, 200);
        assert.equal((await saved.json()).content, 'A local day');
        assert.equal((await fetch(`${origin}/api/journal/${today}`).then((response) => response.json())).content, 'A local day');
        assert.deepEqual(await fetch(`${origin}/api/journal/month/${today.slice(0, 7)}`).then((response) => response.json()), [today]);
        assert.deepEqual(await fetch(`${origin}/api/journal/streak`).then((response) => response.json()), { count: 1, endsOn: today });
        assert.equal((await fetch(`${origin}/api/journal/2026-02-30`)).status, 400);
        const wrongType = await fetch(`${origin}/api/journal/2026-09-02`, { method: 'PUT', body: 'text' });
        assert.equal(wrongType.status, 400);
        assert.equal((await wrongType.json()).error.code, 'invalid_content_type');
        const invalidJson = await fetch(`${origin}/api/journal/2026-09-02`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: '{'
        });
        assert.equal(invalidJson.status, 400);
        assert.equal((await invalidJson.json()).error.code, 'invalid_json');
        const oversized = await fetch(`${origin}/api/journal/2026-09-02`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: 'x'.repeat(2 * 1024 * 1024) })
        });
        assert.equal(oversized.status, 413);
        assert.equal((await oversized.json()).error.code, 'request_too_large');
      });
    } finally {
      journal.close();
    }
  });
});

test('unexpected storage errors are logged locally and hidden from HTTP clients', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    const logged = [];
    const originalConsoleError = console.error;
    console.error = (...values) => logged.push(values);
    try {
      await withServer(journal, async (origin) => {
        journal.close();
        const response = await fetch(`${origin}/api/journal/2026-09-02`);
        assert.equal(response.status, 500);
        assert.deepEqual(await response.json(), { error: { code: 'storage_error', message: 'Unable to access local journal storage.' } });
      });
    } finally {
      console.error = originalConsoleError;
    }
    assert.equal(logged.length, 1);
    assert.match(String(logged[0][0]), /GET \/api\/journal\/2026-09-02/);
    assert.ok(logged[0][1] instanceof Error);
  });
});

test('thoughts persist, search literally, and survive type deletion', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({
      filePath: path.join(dir, 'journal.db'),
      beforeRestorePath: path.join(dir, 'journal-before-restore.db')
    });
    try {
      const love = journal.createThoughtType('Love');
      assert.throws(() => journal.createThoughtType('love'), /already exists/i);
      assert.throws(() => journal.createThoughtType('   '), /type/i);
      assert.throws(() => journal.createThoughtType('x'.repeat(51)), /type/i);
      const thought = journal.createThought({
        typeId: love.id,
        title: 'Letting go',
        content: 'I keep replaying this conversation.',
        now: new Date('2026-09-02T12:00:00Z')
      });
      assert.equal(journal.searchThoughts({ query: 'REPLAYING', typeId: love.id })[0].id, thought.id);
      assert.deepEqual(journal.searchThoughts({ query: '%', typeId: null }), []);
      const literal = journal.createThought({
        typeId: love.id,
        title: null,
        content: 'Literal %_\\ search.',
        now: new Date('2026-09-02T13:00:00Z')
      });
      assert.deepEqual(journal.searchThoughts({ query: '%_\\', typeId: love.id }).map(({ id }) => id), [literal.id]);
      assert.throws(() => journal.createThought({ typeId: 999, title: null, content: 'Missing type', now: new Date() }), /type/i);
      assert.throws(() => journal.createThought({ typeId: love.id, title: 'x'.repeat(201), content: 'Long title', now: new Date() }), /title/i);
      journal.deleteThoughtType(love.id);
      assert.equal(journal.getThought(thought.id).typeId, null);
      assert.equal(journal.getThought(thought.id).typeName, 'Uncategorized');
    } finally {
      journal.close();
    }
  });
});

test('thoughts HTTP routes create, filter, rename, uncategorize, and delete', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({
      filePath: path.join(dir, 'journal.db'),
      beforeRestorePath: path.join(dir, 'journal-before-restore.db')
    });
    try {
      await withServer(journal, async (origin) => {
        const typeResponse = await fetch(`${origin}/api/thought-types`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Work' })
        });
        assert.equal(typeResponse.status, 201);
        const type = await typeResponse.json();
        const thoughtResponse = await fetch(`${origin}/api/thoughts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ typeId: type.id, title: 'Planning', content: 'Case insensitive filter' })
        });
        assert.equal(thoughtResponse.status, 201);
        const thought = await thoughtResponse.json();
        const otherType = await fetch(`${origin}/api/thought-types`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Personal' })
        }).then((response) => response.json());
        await fetch(`${origin}/api/thoughts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ typeId: otherType.id, title: 'Other planning', content: 'Case insensitive filter' })
        });
        const results = await fetch(`${origin}/api/thoughts?q=INSENSITIVE&typeId=${type.id}`).then((response) => response.json());
        assert.deepEqual(results.map(({ id }) => id), [thought.id]);
        const renamed = await fetch(`${origin}/api/thought-types/${type.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Career' })
        });
        assert.equal((await renamed.json()).name, 'Career');
        assert.equal((await fetch(`${origin}/api/thought-types/${type.id}`, { method: 'DELETE' })).status, 204);
        assert.equal((await fetch(`${origin}/api/thoughts/${thought.id}`).then((response) => response.json())).typeName, 'Uncategorized');
        assert.equal((await fetch(`${origin}/api/thoughts/${thought.id}`, { method: 'DELETE' })).status, 204);
        assert.equal((await fetch(`${origin}/api/thoughts/${thought.id}`)).status, 404);
        const duplicate = await fetch(`${origin}/api/thought-types`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'work' })
        });
        assert.equal(duplicate.status, 201);
        const duplicateAgain = await fetch(`${origin}/api/thought-types`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Work' })
        });
        assert.equal(duplicateAgain.status, 409);
        assert.deepEqual(await duplicateAgain.json(), { error: { code: 'duplicate_type', message: 'A thought type with this name already exists.' } });
      });
    } finally {
      journal.close();
    }
  });
});

test('new thought follow-up save changes from POST to PUT after creation', async () => {
  const calls = [];
  const save = createThoughtSaver({
    request: async (path, options) => {
      calls.push({ path, method: options.method });
      return { id: 42 };
    }
  });
  await save('{"content":"first"}');
  await save('{"content":"second"}');
  assert.deepEqual(calls, [
    { path: '/api/thoughts', method: 'POST' },
    { path: '/api/thoughts/42', method: 'PUT' }
  ]);
});

test('autosaver serializes changes, retains failed drafts, and retries', async () => {
  const values = new Map();
  const previousStorage = globalThis.sessionStorage;
  globalThis.sessionStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key)
  };
  const saves = [];
  const statuses = [];
  try {
    const saver = createAutosaver({
      draftKey: 'test-draft',
      delay: 60_000,
      save(value) {
        return new Promise((resolve, reject) => saves.push({ value, resolve, reject }));
      },
      onStatus: (value) => statuses.push(value)
    });
    assert.equal(saver.hasPending(), false);
    saver.input('first');
    const firstFlush = saver.flush();
    saver.input('second');
    await saver.flush();
    assert.deepEqual(saves.map(({ value }) => value), ['first']);
    saves[0].resolve();
    await firstFlush;
    assert.deepEqual(saves.map(({ value }) => value), ['first', 'second']);
    saves[1].reject(new Error('offline'));
    await new Promise(setImmediate);
    assert.equal(saver.hasPending(), true);
    assert.equal(saver.restore(), 'second');
    assert.equal(statuses.at(-1), 'Save failed');
    const retry = saver.flush();
    assert.deepEqual(saves.map(({ value }) => value), ['first', 'second', 'second']);
    saves[2].resolve();
    await retry;
    assert.equal(saver.hasPending(), false);
    assert.equal(saver.restore(), null);
    assert.equal(statuses.at(-1), 'Saved locally');
  } finally {
    if (previousStorage === undefined) delete globalThis.sessionStorage;
    else globalThis.sessionStorage = previousStorage;
  }
});

test('backup preview reports only the four stored record counts', () => {
  assert.deepEqual(backupPreview({ dailyEntries: [{}], thoughtTypes: [{}, {}], thoughts: [], wishlistItems: [{}, {}, {}] }), {
    dailyEntries: 1, thoughtTypes: 2, thoughts: 0, wishlistItems: 3
  });
  assert.throws(() => backupPreview({ dailyEntries: [] }), /backup/i);
});

test('backup round-trips all stored data and leaves data intact when validation fails', async () => {
  await withTempDir(async (dir) => {
    const source = openJournalDb({ filePath: path.join(dir, 'source.db'), beforeRestorePath: path.join(dir, 'source-before-restore.db') });
    const target = openJournalDb({ filePath: path.join(dir, 'target.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    try {
      source.saveDailyEntry('2026-09-02', 'A day', new Date('2026-09-02T09:00:00Z'));
      const type = source.createThoughtType('Work');
      source.createThought({ typeId: type.id, title: 'Plan', content: 'Write the backup.', now: new Date('2026-09-02T10:00:00Z') });
      source.createWishlistItem({ title: 'Ship', notes: 'Safely', startsOn: '2026-09-02', endsOn: '2026-09-04', completedAt: null, now: new Date('2026-09-02T11:00:00Z') });

      const backup = source.exportBackup(new Date('2026-09-02T12:00:00Z'));
      assert.equal(backup.schemaVersion, 3);
      assert.equal(backup.exportedAt, '2026-09-02T12:00:00.000Z');
      assert.equal(backup.dailyEntries.length, 1);
      assert.equal(backup.thoughtTypes.length, 1);
      assert.equal(backup.thoughts.length, 1);
      assert.equal(backup.wishlistItems.length, 1);

      await target.restoreBackup(backup);
      const restored = target.exportBackup(new Date('2026-09-03T12:00:00Z'));
      const { exportedAt: ignoredSourceExportedAt, ...sourceData } = backup;
      const { exportedAt: ignoredTargetExportedAt, ...targetData } = restored;
      assert.deepEqual(targetData, sourceData);
      await assert.rejects(target.restoreBackup({ ...backup, thoughts: [{ ...backup.thoughts[0], typeId: 999 }] }), /backup/i);
      assert.deepEqual(target.exportBackup(new Date('2026-09-03T12:00:00Z')), restored);
      assert.ok(await readFile(path.join(dir, 'journal-before-restore.db')));
    } finally {
      source.close();
      target.close();
    }
  });
});

test('backup routes download, restore safely, enforce JSON, and limit request bodies', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    try {
      journal.saveDailyEntry('2026-09-02', 'Before export', new Date('2026-09-02T09:00:00Z'));
      const backup = journal.exportBackup(new Date('2026-09-02T12:00:00Z'));
      journal.saveDailyEntry('2026-09-03', 'Remove me', new Date('2026-09-03T09:00:00Z'));
      await withServer(journal, async (origin) => {
        const download = await fetch(`${origin}/api/backup`);
        assert.equal(download.status, 200);
        assert.equal(download.headers.get('content-disposition'), `attachment; filename="daybook-${localDateString()}.json"`);
        const downloadText = await download.text();
        assert.match(downloadText, /^\{\n  "schemaVersion"/);
        assert.equal(JSON.parse(downloadText).schemaVersion, 3);

        const restored = await fetch(`${origin}/api/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(backup) });
        assert.equal(restored.status, 200);
        assert.deepEqual(await restored.json(), { dailyEntries: 1, thoughtTypes: 0, thoughts: 0, wishlistItems: 0 });
        assert.equal(journal.getDailyEntry('2026-09-03').content, '');

        const beforeInvalid = journal.exportBackup(new Date('2026-09-02T13:00:00Z'));
        const invalid = await fetch(`${origin}/api/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...backup, schemaVersion: 4 }) });
        assert.equal(invalid.status, 400);
        assert.equal((await invalid.json()).error.code, 'invalid_backup');
        assert.deepEqual(journal.exportBackup(new Date('2026-09-02T13:00:00Z')), beforeInvalid);

        const wrongType = await fetch(`${origin}/api/restore`, { method: 'POST', body: JSON.stringify(backup) });
        assert.equal(wrongType.status, 400);
        assert.equal((await wrongType.json()).error.code, 'invalid_content_type');
        const ordinaryOversized = await fetch(`${origin}/api/journal/2026-09-04`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: 'x'.repeat(2 * 1024 * 1024) }) });
        assert.equal(ordinaryOversized.status, 413);
        const restoreOversized = await fetch(`${origin}/api/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: 'x'.repeat(50 * 1024 * 1024) }) });
        assert.equal(restoreOversized.status, 413);
      });
    } finally {
      journal.close();
    }
  });
});

test('backup validation rejects malformed shapes, duplicates, invalid dates, and stored field limits', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    try {
      const backup = {
        schemaVersion: 2, exportedAt: '2026-09-02T12:00:00.000Z', settings: { appearanceMode: 'system', accentColor: 'green' },
        dailyEntries: [{ date: '2026-09-02', content: 'Day', createdAt: '2026-09-02T09:00:00.000Z', updatedAt: '2026-09-02T09:00:00.000Z' }],
        thoughtTypes: [{ id: 1, name: 'Work' }],
        thoughts: [{ id: 1, typeId: 1, title: 'Plan', content: 'Write', createdAt: '2026-09-02T09:00:00.000Z', updatedAt: '2026-09-02T09:00:00.000Z' }],
        wishlistItems: [{ id: 1, title: 'Ship', notes: '', timeframe: 'custom', category: 'Work', progress: 10, startsOn: '2026-09-02', endsOn: '2026-09-03', completedAt: null, droppedAt: null, createdAt: '2026-09-02T09:00:00.000Z', updatedAt: '2026-09-02T09:00:00.000Z' }]
      };
      const malformed = [
        { ...backup, extra: true },
        { ...backup, dailyEntries: [...backup.dailyEntries, { ...backup.dailyEntries[0] }] },
        { ...backup, dailyEntries: [{ ...backup.dailyEntries[0], date: '2026-02-30' }] },
        { ...backup, thoughtTypes: [{ ...backup.thoughtTypes[0], name: 'x'.repeat(51) }] },
        { ...backup, settings: { appearanceMode: 'night', accentColor: 'green' } },
        { ...backup, wishlistItems: [{ ...backup.wishlistItems[0], completedAt: '2026-09-02T09:00:00.000Z', droppedAt: '2026-09-02T09:00:00.000Z' }] },
        { ...backup, thoughts: [{ ...backup.thoughts[0], typeId: 2 }] },
        { ...backup, wishlistItems: [{ ...backup.wishlistItems[0], timeframe: 'day', endsOn: '2026-09-03' }] },
        { ...backup, wishlistItems: [{ ...backup.wishlistItems[0], startsOn: '2026-09-04', endsOn: '2026-09-03' }] },
        { ...backup, thoughts: [{ ...backup.thoughts[0], updatedAt: 'not-a-date' }] },
        { ...backup, thoughts: [{ ...backup.thoughts[0], createdAt: '2026-02-30T09:00:00.000Z' }] },
        { ...backup, thoughts: [{ ...backup.thoughts[0], updatedAt: '2026-09-02' }] }
      ];
      const before = journal.exportBackup(new Date('2026-09-02T13:00:00Z'));
      for (const invalidBackup of malformed) {
        await assert.rejects(journal.restoreBackup(invalidBackup), /backup/i);
        assert.deepEqual(journal.exportBackup(new Date('2026-09-02T13:00:00Z')), before);
      }
    } finally {
      journal.close();
    }
  });
});

test('backup preserves thought types distinguished by SQLite non-ASCII case behavior', async () => {
  await withTempDir(async (dir) => {
    const source = openJournalDb({ filePath: path.join(dir, 'source.db'), beforeRestorePath: path.join(dir, 'source-before-restore.db') });
    const target = openJournalDb({ filePath: path.join(dir, 'target.db'), beforeRestorePath: path.join(dir, 'target-before-restore.db') });
    try {
      source.createThoughtType('É');
      source.createThoughtType('é');
      const backup = source.exportBackup(new Date('2026-09-02T12:00:00Z'));
      await target.restoreBackup(backup);
      assert.deepEqual(target.exportBackup(new Date('2026-09-02T12:00:00Z')), backup);
    } finally {
      source.close();
      target.close();
    }
  });
});
