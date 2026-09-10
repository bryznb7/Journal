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
import { api, applySettings, backupPreview, calendarMonthDays, createAutosaver, createThoughtSaver, dailyPrompt, journalOnboardingKey, lifeWeeks, localDateString, nextAppearanceMode, redirectToSignIn, setupGlobalSearch, thoughtLabel } from '../public/app.js';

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
  const headers = new Headers();
  headers.append('set-cookie', '__session=one; Path=/; HttpOnly');
  headers.append('set-cookie', '__refresh=two; Path=/; HttpOnly');
  const states = [
    { status: 'signed-in', isAuthenticated: true, toAuth: () => ({ userId: 'user_alice' }), headers },
    { status: 'signed-out', isAuthenticated: false, toAuth: () => ({ userId: null }), headers },
    { status: 'handshake', isAuthenticated: false, toAuth: () => ({ userId: null }), headers: new Headers({ location: 'https://clerk.daybook.test/handshake' }) }
  ];
  const clerkClient = { authenticateRequest: async () => states.shift() };
  const authenticate = createClerkAuthenticator(loadAuthConfig(authEnvironment), clerkClient);
  const request = new Request('https://daybook.test/api/settings');

  assert.deepEqual(await authenticate(request), { kind: 'signed-in', clerkUserId: 'user_alice', headers });
  assert.deepEqual(await authenticate(request), { kind: 'signed-out', headers });
  const handshake = await authenticate(request);
  assert.equal(handshake.kind, 'handshake');
  assert.equal(handshake.headers.get('location'), 'https://clerk.daybook.test/handshake');
});

test('browser authentication preserves the route and exposes account controls', async () => {
  const { initializeAuthentication } = await import('../public/app.js?authentication-controls-test');
  const previous = Object.fromEntries(['location', 'sessionStorage'].map((key) => [key, globalThis[key]]));
  const values = new Map();
  globalThis.sessionStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  globalThis.location = { href: 'http://127.0.0.1:4317/#/thoughts/7', hash: '#/thoughts/7', assign: (url) => values.set('redirect', url) };
  const config = { signInUrl: 'https://accounts.daybook.test/sign-in', userProfileUrl: 'https://accounts.daybook.test/user' };
  try {
    redirectToSignIn(config);
    assert.equal(values.get('daybook:return-hash'), '#/thoughts/7');
    assert.equal(
      new URL(values.get('redirect')).searchParams.get('redirect_url'),
      'http://127.0.0.1:4317/#/thoughts/7'
    );

    const accountLink = { hidden: true, href: '', setAttribute(name, value) { this[name] = value; } };
    const accountMenuButton = { hidden: true };
    const accountName = { textContent: '' };
    const accountEmail = { textContent: '' };
    const accountAvatarImage = { hidden: true, src: '' };
    const accountAvatarInitial = { hidden: false, textContent: '' };
    const signOut = { hidden: true, addEventListener(type, handler) { this.handler = handler; } };
    const clerk = { isSignedIn: true, user: { id: 'user_alice', firstName: 'Alice', primaryEmailAddress: { emailAddress: 'alice@example.com' }, imageUrl: 'https://images.daybook.test/alice.png' }, load: async () => {}, addListener: () => () => {}, signOut: async () => values.set('signedOut', true) };
    await initializeAuthentication(config, clerk, { accountLink, accountMenuButton, accountName, accountEmail, accountAvatarImages: [accountAvatarImage], accountAvatarInitials: [accountAvatarInitial], signOut });
    assert.equal(accountLink.href, '#/account');
    assert.equal(accountLink['aria-label'], 'Account for Alice');
    assert.equal(accountLink.hidden, false);
    assert.equal(accountMenuButton.hidden, false);
    assert.equal(accountName.textContent, 'Alice');
    assert.equal(accountEmail.textContent, 'alice@example.com');
    assert.equal(accountAvatarImage.src, 'https://images.daybook.test/alice.png');
    assert.equal(accountAvatarImage.hidden, false);
    assert.equal(accountAvatarInitial.hidden, true);
    assert.equal(signOut.hidden, false);
    await signOut.handler();
    assert.equal(values.get('signedOut'), true);
    assert.equal(
      new URL(values.get('redirect')).searchParams.get('redirect_url'),
      'http://127.0.0.1:4317/#/thoughts/7'
    );
  } finally {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete globalThis[key] : globalThis[key] = value;
  }
});

test('appearance toggle chooses the opposite visible mode', () => {
  assert.equal(nextAppearanceMode('light'), 'dark');
  assert.equal(nextAppearanceMode('dark'), 'light');
  assert.equal(nextAppearanceMode('system', false), 'dark');
  assert.equal(nextAppearanceMode('system', true), 'light');
});

test('API reauthentication keeps browser drafts', async () => {
  const previous = Object.fromEntries(['daybookAuthConfig', 'fetch', 'location', 'sessionStorage'].map((key) => [key, globalThis[key]]));
  const values = new Map([['daybook:user_alice:journal:2026-09-09', 'Keep this draft']]);
  globalThis.daybookAuthConfig = { signInUrl: 'https://accounts.daybook.test/sign-in' };
  globalThis.fetch = async () => ({ status: 401, json: async () => ({}) });
  globalThis.location = { href: 'http://127.0.0.1:4317/#/journal/2026-09-09', hash: '#/journal/2026-09-09', assign: (url) => values.set('redirect', url) };
  globalThis.sessionStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  try {
    await assert.rejects(api('/api/journal/2026-09-09'), /draft is still saved/i);
    assert.equal(values.get('daybook:user_alice:journal:2026-09-09'), 'Keep this draft');
    assert.equal(values.get('daybook:return-hash'), '#/journal/2026-09-09');
    assert.equal(
      new URL(values.get('redirect')).searchParams.get('redirect_url'),
      'http://127.0.0.1:4317/#/journal/2026-09-09'
    );
  } finally {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete globalThis[key] : globalThis[key] = value;
  }
});

test('shared shell includes accessible sidebar search and theme hooks', async () => {
  const html = await readFile(path.join(process.cwd(), 'public/index.html'), 'utf8');
  const app = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  const css = await readFile(path.join(process.cwd(), 'public/styles.css'), 'utf8');
  assert.match(html, /class="app-sidebar"/);
  assert.match(html, /id="global-search"/);
  assert.match(html, /aria-label="Primary navigation"/);
  assert.match(html, /data-route="dashboard"/);
  assert.match(html, /href="#\/memories" data-route="memories"/);
  assert.match(html, /id="current-date"/);
  assert.match(html, /<script src="\/auth\/config\.js"><\/script>[\s\S]*<script type="module" src="\/app\.js"><\/script>/);
  assert.match(html, /id="account-link"/);
  assert.match(html, /id="sign-out"/);
  assert.match(html, /id="current-date"[\s\S]*id="account-menu-button"[^>]*popovertarget="account-menu"[\s\S]*id="account-menu"[^>]*popover[\s\S]*id="account-link"[\s\S]*id="sign-out"/);
  assert.match(html, /<button id="topbar-theme" class="topbar-theme" type="button"[^>]*>/);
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
  assert.match(css, /\.account-menu-button/);
  assert.match(css, /\.account-actions \{ display: flex;/);
});

test('settings UI includes appearance modes and fixed accents', async () => {
  const source = await readFile(path.join(process.cwd(), 'public/app.js'), 'utf8');
  assert.match(source, /Appearance/);
  for (const value of ['light', 'dark', 'system', 'green', 'blue', 'plum', 'terracotta', 'gold']) assert.match(source, new RegExp(value));
  assert.match(source, /\/api\/settings/);
});

test('settings UI preserves pending choices and rolls back to the last successful save', async () => {
  const journal = openJournalDb({ filePath: ':memory:', beforeRestorePath: '' });
  const userId = journal.resolveUser('user_test', new Date());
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
    if (url === '/api/settings' && !options.method) return Promise.resolve({ ok: true, status: 200, json: async () => journal.getSettings(userId) });
    if (url === '/api/thought-types') return Promise.resolve({ ok: true, status: 200, json: async () => [] });
    if (url === '/api/settings') return new Promise((resolve, reject) => pending.push({ options, resolve: () => resolve({ ok: true, status: 200, json: async () => journal.updateSettings(userId, JSON.parse(options.body)) }), reject }));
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
    assert.deepEqual(journal.getSettings(userId), { appearanceMode: 'dark', accentColor: 'green', birthDate: null });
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
    assert.deepEqual(journal.getSettings(userId), { appearanceMode: 'light', accentColor: 'blue', birthDate: null });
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

async function withServer(journal, run, options = {}) {
  const publicDir = path.resolve('public');
  const authenticate = options.authenticate ?? (async () => ({ kind: 'signed-in', clerkUserId: 'user_test' }));
  const origin = 'https://daybook.test';
  const authPublic = {
    publishableKey: authEnvironment.CLERK_PUBLISHABLE_KEY,
    frontendApiUrl: authEnvironment.CLERK_FRONTEND_API_URL,
    signInUrl: authEnvironment.CLERK_SIGN_IN_URL,
    userProfileUrl: authEnvironment.CLERK_USER_PROFILE_URL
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

test('version 3 migration requires an owner before changing legacy content or settings', async () => {
  await withTempDir(async (dir) => {
    for (const settingsOnly of [false, true]) {
      const filePath = path.join(dir, `legacy-${settingsOnly}.db`);
      createVersion3Database(filePath, { populated: !settingsOnly });
      const legacy = new Database(filePath);
      if (settingsOnly) {
        legacy.exec("UPDATE app_settings SET birth_date = '2000-01-01'");
      } else {
        legacy.exec(`
          INSERT INTO thought_types VALUES (9, 'Legacy type');
          INSERT INTO thoughts VALUES (11, 9, 'Legacy thought', 'Keep this', '2026-09-09T01:00:00.000Z', '2026-09-09T02:00:00.000Z');
          INSERT INTO wishlist_items VALUES (13, 'Legacy wish', 'Keep notes', 'custom', '2026-09-09', '2026-09-10', NULL, 'Work', 30, NULL, '2026-09-09T01:00:00.000Z', '2026-09-09T02:00:00.000Z');
        `);
      }
      legacy.close();
      const before = await readFile(filePath);
      assert.throws(() => openJournalDb({ filePath, beforeRestorePath: '', legacyClerkUserId: ' ' }).close(), /DAYBOOK_LEGACY_CLERK_USER_ID/);
      assert.deepEqual(await readFile(filePath), before);
      const journal = openJournalDb({ filePath, beforeRestorePath: '', legacyClerkUserId: 'user_legacy' });
      try {
        const owner = journal.resolveUser('user_legacy', new Date('2026-09-09T02:00:00.000Z'));
        assert.equal(journal.schemaVersion(), 4);
        assert.equal(journal.getDailyEntry(owner, '2026-09-09').content, settingsOnly ? '' : 'Legacy entry');
        assert.equal(journal.getSettings(owner).birthDate, settingsOnly ? '2000-01-01' : null);
        const other = journal.resolveUser('user_other', new Date());
        assert.equal(journal.getDailyEntry(other, '2026-09-09').content, '');
        if (!settingsOnly) {
          assert.deepEqual(journal.getThought(owner, 11), { id: 11, typeId: 9, typeName: 'Legacy type', title: 'Legacy thought', content: 'Keep this', createdAt: '2026-09-09T01:00:00.000Z', updatedAt: '2026-09-09T02:00:00.000Z' });
          assert.equal(journal.getWishlistItem(owner, 13, '2026-09-09').progress, 30);
          assert.equal(journal.getThought(other, 11), null);
          journal.deleteThoughtType(owner, 9);
          assert.equal(journal.getThought(owner, 11).typeId, null);
        }
      } finally { journal.close(); }
    }
  });
});

test('version 3 migration leaves an empty database without a user', async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, 'empty.db');
    createVersion3Database(filePath, { populated: false });
    const journal = openJournalDb({ filePath, beforeRestorePath: '' });
    const version = journal.schemaVersion();
    journal.close();
    assert.equal(version, 4);
    const sqlite = new Database(filePath);
    try {
      assert.equal(sqlite.prepare('SELECT count(*) AS count FROM users').get().count, 0);
      assert.deepEqual(sqlite.pragma('foreign_key_check'), []);
    } finally { sqlite.close(); }
  });
});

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
      assert.throws(() => journal.listMemories(alice, { timeZone: 'Not/AZone', cursor: null }), /time zone/i);
    } finally { journal.close(); }
  });
});

test('memories exclude tab and newline-only records', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const userId = journal.resolveUser('user_test', new Date('2026-09-01T00:00:00.000Z'));
    try {
      journal.saveDailyEntry(userId, '2026-09-12', '\t\r\n', new Date('2026-09-12T10:00:00.000Z'));
      journal.createThought(userId, { typeId: null, title: '\t\n', content: '\r\n', now: new Date('2026-09-12T10:00:00.000Z') });
      journal.createThought(userId, { typeId: null, title: 'Visible', content: '', now: new Date('2026-09-11T10:00:00.000Z') });

      assert.deepEqual(journal.listMemories(userId, { timeZone: 'UTC' }).items.map(({ kind, title }) => ({ kind, title })), [{ kind: 'thought', title: 'Visible' }]);
    } finally { journal.close(); }
  });
});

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

test('storage, search, backup, and restore isolate two users', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    try {
      const now = new Date('2026-09-09T08:00:00.000Z');
      const alice = journal.resolveUser('user_alice', now);
      const bob = journal.resolveUser('user_bob', now);
      assert.equal(journal.resolveUser('user_alice', now), alice);
      assert.notEqual(alice, bob);
      assert.throws(() => journal.resolveUser(' ', now), /user/i);
      journal.saveDailyEntry(alice, '2026-09-09', 'Alice private', now);
      journal.saveDailyEntry(bob, '2026-09-09', 'Bob private', now);
      journal.saveDailyEntry(alice, '2026-09-08', 'Alice yesterday', now);
      journal.updateSettings(alice, { appearanceMode: 'dark', accentColor: 'blue', birthDate: '2000-01-01' });
      assert.deepEqual(journal.getSettings(bob), { appearanceMode: 'system', accentColor: 'green', birthDate: null });
      assert.deepEqual(journal.listJournalMonth(bob, '2026-09'), ['2026-09-09']);
      assert.deepEqual(journal.getStreak(bob, '2026-09-09'), { count: 1, endsOn: '2026-09-09' });
      const aliceType = journal.createThoughtType(alice, 'Private');
      const bobType = journal.createThoughtType(bob, 'Private');
      const aliceThought = journal.createThought(alice, { typeId: aliceType.id, title: 'Alice', content: 'Secret', now });
      const bobThought = journal.createThought(bob, { typeId: bobType.id, title: 'Bob survives', content: 'Private', now });
      assert.equal(journal.getThought(bob, aliceThought.id), null);
      assert.throws(() => journal.createThought(bob, { typeId: aliceType.id, title: 'Cross tenant', content: 'No', now }), /thought type/i);
      assert.throws(() => journal.updateThought(bob, bobThought.id, { ...bobThought, typeId: aliceType.id, now }), /thought type/i);
      assert.throws(() => journal.updateThought(bob, aliceThought.id, { typeId: null, content: 'No', now }), /not found/i);
      assert.throws(() => journal.deleteThought(bob, aliceThought.id), /not found/i);
      assert.throws(() => journal.renameThoughtType(bob, aliceType.id, 'No'), /not found/i);
      assert.throws(() => journal.deleteThoughtType(bob, aliceType.id), /not found/i);
      assert.throws(() => journal.searchThoughts(bob, { typeId: aliceType.id }), /thought type/i);
      assert.deepEqual(journal.listThoughtTypes(bob), [bobType]);
      const wish = journal.createWishlistItem(alice, { title: 'Alice wish', notes: 'Secret', startsOn: '2026-09-09', endsOn: '2026-09-10', now });
      assert.equal(journal.getWishlistItem(bob, wish.id, '2026-09-09'), null);
      assert.throws(() => journal.updateWishlistItem(bob, wish.id, { ...wish, now }), /not found/i);
      assert.throws(() => journal.deleteWishlistItem(bob, wish.id), /not found/i);
      assert.deepEqual(journal.listWishlistItems(bob, { today: '2026-09-09' }), []);
      assert.deepEqual(journal.searchAll(bob, 'Alice', '2026-09-09'), { journal: [], thoughts: [], wishlist: [] });
      const dashboard = journal.getDashboard(bob, { month: '2026-09', today: '2026-09-09' });
      assert.equal(dashboard.month.daysWritten, 1);
      assert.deepEqual(dashboard.recentThoughts.map(({ id }) => id), [bobThought.id]);
      assert.deepEqual(dashboard.wishlist, { active: 0, completed: 0, dropped: 0 });
      assert.equal(dashboard.birthDate, null);
      const aliceBackup = journal.exportBackup(alice, now);
      assert.equal(aliceBackup.schemaVersion, 4);
      assert.doesNotMatch(JSON.stringify(aliceBackup), /Bob|user_id|userId|clerk/i);
      const bobBefore = journal.exportBackup(bob, now);
      await journal.restoreBackup(alice, aliceBackup);
      assert.deepEqual(journal.exportBackup(bob, now), bobBefore);
      const legacy = {
        schemaVersion: 3, exportedAt: now.toISOString(),
        settings: { appearanceMode: 'dark', accentColor: 'blue', birthDate: null },
        dailyEntries: [], thoughtTypes: [{ id: bobType.id, name: 'Alice type' }],
        thoughts: [{ id: bobThought.id, typeId: bobType.id, title: 'Alice restored', content: 'Mapped', createdAt: now.toISOString(), updatedAt: now.toISOString() }],
        wishlistItems: []
      };
      await journal.restoreBackup(alice, legacy);
      assert.equal(journal.searchThoughts(alice, { query: 'Mapped' })[0].typeName, 'Alice type');
      assert.notEqual(journal.searchThoughts(alice)[0].typeId, bobType.id);
      assert.deepEqual(journal.exportBackup(bob, now), bobBefore);
      const safety = openJournalDb({ filePath: path.join(dir, 'before.db'), beforeRestorePath: '' });
      try {
        assert.deepEqual(safety.exportBackup(bob, now), bobBefore);
        assert.equal(safety.getDailyEntry(alice, '2026-09-09').content, 'Alice private');
      } finally { safety.close(); }
    } finally { journal.close(); }
  });
});

test('HTTP API requires identity, forwards handshakes, and rejects foreign mutations', async () => {
  const journal = openJournalDb({ filePath: ':memory:', beforeRestorePath: '' });
  try {
    await withServer(journal, async (origin) => {
      assert.equal((await fetch(`${origin}/api/settings`)).status, 401);
      assert.equal((await fetch(`${origin}/api/unknown`)).status, 401);
      assert.equal((await fetch(`${origin}/api/health`)).status, 200);
      const config = await fetch(`${origin}/auth/config.js`);
      assert.equal(config.status, 200);
      const script = await config.text();
      assert.match(script, /globalThis.daybookAuthConfig=/);
      assert.match(script, /pk_test_daybook/);
      assert.doesNotMatch(script, /secretKey|sk_test/);
      assert.equal(config.headers.get('x-content-type-options'), 'nosniff');
      const page = await fetch(origin);
      assert.equal(page.headers.get('x-frame-options'), 'DENY');
      assert.equal(page.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.match(page.headers.get('content-security-policy'), /script-src 'self' https:\/\/clerk.daybook.test;/);
    }, { authenticate: async () => ({ kind: 'signed-out' }) });
    const headers = new Headers({ location: 'https://clerk.daybook.test/handshake' });
    headers.append('set-cookie', '__session=one; Path=/; HttpOnly');
    headers.append('set-cookie', '__refresh=two; Path=/; HttpOnly');
    await withServer(journal, async (origin) => {
      const response = await fetch(`${origin}/api/settings`, { redirect: 'manual' });
      assert.equal(response.status, 307);
      assert.equal(response.headers.get('location'), 'https://clerk.daybook.test/handshake');
      assert.deepEqual(response.headers.getSetCookie(), headers.getSetCookie());
    }, { authenticate: async () => ({ kind: 'handshake', headers }) });
    await withServer(journal, async (origin) => {
      for (const method of ['POST', 'PUT', 'DELETE']) for (const suppliedOrigin of [null, 'https://evil.test']) {
        const response = await fetch(`${origin}/api/settings`, {
          method, headers: suppliedOrigin ? { origin: suppliedOrigin } : {}, body: '{invalid json'
        });
        assert.equal(response.status, 403);
      }
    });
  } finally { journal.close(); }
});

test('HTTP API preserves Clerk headers for signed-in and signed-out responses before routing', async () => {
  const journal = openJournalDb({ filePath: ':memory:', beforeRestorePath: '' });
  const headers = new Headers({ 'x-clerk-auth-message': 'session-completed' });
  headers.append('set-cookie', '__session=one; Path=/; HttpOnly');
  headers.append('set-cookie', '__refresh=two; Path=/; HttpOnly');
  try {
    for (const kind of ['signed-in', 'signed-out']) {
      const authenticate = async () => ({ kind, clerkUserId: 'user_alice', headers });
      await withServer(journal, async (origin) => {
        const response = await fetch(`${origin}/api/settings`, { redirect: 'manual' });
        assert.equal(response.status, kind === 'signed-in' ? 200 : 401);
        assert.deepEqual(response.headers.getSetCookie(), headers.getSetCookie());
        assert.equal(response.headers.get('x-clerk-auth-message'), 'session-completed');
        if (kind === 'signed-in') assert.equal((await response.json()).appearanceMode, 'system');
      }, { authenticate });
    }
    headers.set('location', 'https://clerk.daybook.test/handshake');
    for (const kind of ['signed-in', 'signed-out']) {
      await withServer(journal, async (origin) => {
        const response = await fetch(`${origin}/api/settings`, { method: 'PUT', body: '{invalid', redirect: 'manual' });
        assert.equal(response.status, 307);
        assert.equal(response.headers.get('location'), headers.get('location'));
        assert.equal(response.headers.get('x-clerk-auth-message'), 'session-completed');
        assert.deepEqual(response.headers.getSetCookie(), headers.getSetCookie());
        assert.equal(await response.text(), '');
      }, { authenticate: async () => ({ kind, clerkUserId: 'user_alice', headers }) });
    }
  } finally { journal.close(); }
});

test('HTTP tenant isolation protects foreign records and tenant restores', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const authenticate = async (request) => {
      assert.equal(request.url.startsWith('https://daybook.test/'), true);
      return { kind: 'signed-in', clerkUserId: request.headers.get('x-test-user') };
    };
    const headers = (user, json = false) => ({ 'x-test-user': user, origin: 'https://daybook.test', ...(json ? { 'content-type': 'application/json' } : {}) });
    try {
      await withServer(journal, async (origin) => {
        const thoughts = [];
        for (const user of ['Alice', 'Bob']) {
          const response = await fetch(`${origin}/api/thoughts`, { method: 'POST', headers: headers(user, true), body: JSON.stringify({ title: user, content: `${user} private` }) });
          assert.equal(response.status, 201);
          thoughts.push(await response.json());
        }
        for (const method of ['GET', 'PUT', 'DELETE']) {
          const response = await fetch(`${origin}/api/thoughts/${thoughts[0].id}`, {
            method, headers: headers('Bob', method === 'PUT'), ...(method === 'PUT' ? { body: JSON.stringify({ content: 'No' }) } : {})
          });
          assert.equal(response.status, 404);
        }
        assert.deepEqual(await fetch(`${origin}/api/search?q=Alice`, { headers: headers('Bob') }).then((r) => r.json()), { journal: [], thoughts: [], wishlist: [] });
        const backup = await fetch(`${origin}/api/backup`, { headers: headers('Alice') }).then((r) => r.json());
        assert.doesNotMatch(JSON.stringify(backup), /Bob/);
        const restore = await fetch(`${origin}/api/restore`, { method: 'POST', headers: headers('Alice', true), body: JSON.stringify(backup) });
        assert.equal(restore.status, 200);
        const bob = await fetch(`${origin}/api/thoughts/${thoughts[1].id}`, { headers: headers('Bob') }).then((r) => r.json());
        assert.equal(bob.content, 'Bob private');
      }, { authenticate });
    } finally { journal.close(); }
  });
});

test('Discord import converts UTC timestamps to Taipei dates and preserves existing entries', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      const otherUserId = journal.resolveUser('user_other', new Date());
      journal.saveDailyEntry(otherUserId, '2025-11-01', 'Other owner', new Date());
      journal.saveDailyEntry(userId, '2025-11-03', 'Already here', new Date('2025-11-03T12:00:00Z'));
      const result = importDiscordMessages(journal, userId, [
        { ID: 2, Timestamp: '2025-11-01 16:00:00', Contents: 'Second' },
        { ID: 1, Timestamp: '2025-11-01 15:00:00', Contents: 'First' },
        { ID: 3, Timestamp: '2025-11-02 16:01:00', Contents: 'Do not overwrite' },
        { ID: 4, Timestamp: '2025-11-03 08:00:00', Contents: '' }
      ], new Date('2026-09-02T12:00:00Z'));
      assert.deepEqual(result, { imported: 2, skipped: 1 });
      assert.equal(journal.getDailyEntry(userId, '2025-11-01').content, 'First');
      assert.equal(journal.getDailyEntry(userId, '2025-11-02').content, 'Second');
      assert.equal(journal.getDailyEntry(userId, '2025-11-03').content, 'Already here');
      assert.equal(journal.getDailyEntry(otherUserId, '2025-11-01').content, 'Other owner');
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
    const userId = journal.resolveUser('user_test', new Date());
    assert.deepEqual(journal.getSettings(userId), { appearanceMode: 'system', accentColor: 'green', birthDate: null });
    assert.deepEqual(journal.updateSettings(userId, { appearanceMode: 'dark', accentColor: 'plum', birthDate: '2000-02-29' }), { appearanceMode: 'dark', accentColor: 'plum', birthDate: '2000-02-29' });
    assert.throws(() => journal.updateSettings(userId, { appearanceMode: 'night', accentColor: 'plum' }), /appearance/i);
    assert.throws(() => journal.updateSettings(userId, { appearanceMode: 'dark', accentColor: 'plum', birthDate: '3000-01-01' }), /birth date/i);
    journal.close();
    journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db') });
    try { assert.deepEqual(journal.getSettings(userId), { appearanceMode: 'dark', accentColor: 'plum', birthDate: '2000-02-29' }); }
    finally { journal.close(); }
  });
});

test('version 1 backup restores with current defaults', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      const legacy = { schemaVersion: 1, exportedAt: '2026-09-07T00:00:00.000Z', dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: [] };
      legacy.wishlistItems = [
        { id: 4, title: 'Unfinished wish', notes: 'Keep my notes', timeframe: 'week', startsOn: '2026-09-01', endsOn: '2026-09-07', completedAt: null, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-02T00:00:00.000Z' },
        { id: 9, title: 'Completed wish', notes: 'Already done', timeframe: 'day', startsOn: '2026-09-03', endsOn: '2026-09-03', completedAt: '2026-09-03T12:00:00.000Z', createdAt: '2026-09-03T00:00:00.000Z', updatedAt: '2026-09-03T12:00:00.000Z' }
      ];
      journal.updateSettings(userId, { appearanceMode: 'dark', accentColor: 'gold' });
      assert.deepEqual(await journal.restoreBackup(userId, legacy), { dailyEntries: 0, thoughtTypes: 0, thoughts: 0, wishlistItems: 2 });
      const exported = journal.exportBackup(userId, new Date('2026-09-07T01:00:00.000Z'));
      assert.equal(exported.schemaVersion, 4);
      assert.deepEqual(exported.settings, { appearanceMode: 'system', accentColor: 'green', birthDate: null });
      assert.deepEqual(exported.wishlistItems, [
        { ...legacy.wishlistItems[0], id: 1, timeframe: 'custom', category: 'Uncategorized', progress: 0, droppedAt: null },
        { ...legacy.wishlistItems[1], id: 2, timeframe: 'custom', category: 'Uncategorized', progress: 100, droppedAt: null }
      ]);
    } finally { journal.close(); }
  });
});

test('version 1 database migrates wishlist data to version 4 without loss', async () => {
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
    const before = await readFile(filePath);
    assert.throws(() => openJournalDb({ filePath, beforeRestorePath: '' }).close(), /DAYBOOK_LEGACY_CLERK_USER_ID/);
    assert.deepEqual(await readFile(filePath), before);
    const journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'before.db'), legacyClerkUserId: 'user_test' });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      assert.equal(journal.schemaVersion(), 4);
      assert.deepEqual(journal.getWishlistItem(userId, 7, '2026-09-07'), {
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
    const userId = journal.resolveUser('user_test', new Date());
    try {
      const item = journal.createWishlistItem(userId, {
        title: 'Ship redesign', notes: '', category: 'Work', progress: 35,
        startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null,
        now: new Date('2026-09-07T10:00:00.000Z')
      });
      assert.equal(item.category, 'Work');
      assert.equal(item.progress, 35);
      assert.throws(() => journal.createWishlistItem(userId, {
        title: 'Bad category', notes: '', category: 42, progress: 0,
        startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null, now: new Date()
      }), (error) => error.code === 'invalid_input' && /category/i.test(error.message));
      assert.throws(() => journal.updateWishlistItem(userId, item.id, { ...item, progress: 101, now: new Date() }), /progress/i);
      assert.throws(() => journal.updateWishlistItem(userId, item.id, { ...item, completedAt: '2026-09-07T10:00:00.000Z', droppedAt: '2026-09-07T10:00:00.000Z', now: new Date() }), /status/i);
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
    const journal = openJournalDb({ filePath, beforeRestorePath: path.join(dir, 'journal-before-restore.db'), legacyClerkUserId: 'user_test' });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      const custom = journal.createWishlistItem(userId, { title: 'Trip', notes: 'Pack light', startsOn: '2026-09-03', endsOn: '2026-09-05', completedAt: null, now: new Date('2026-09-02T10:00:00Z') });
      assert.equal(custom.state, 'upcoming');
      assert.equal(Object.hasOwn(custom, 'timeframe'), false);
      assert.deepEqual(journal.listWishlistItems(userId, { today: '2026-09-02' }).map(({ id }) => id), [1, custom.id]);
      assert.equal(journal.exportBackup(userId, new Date('2026-09-02T11:00:00Z')).wishlistItems[0].timeframe, 'custom');
      const complete = journal.updateWishlistItem(userId, custom.id, { title: custom.title, notes: '', startsOn: custom.startsOn, endsOn: custom.endsOn, completedAt: '2026-09-02T12:00:00.000Z', now: new Date('2026-09-02T12:00:00Z') });
      assert.equal(complete.state, 'complete');
      assert.throws(() => journal.createWishlistItem(userId, { title: 'Bad', notes: '', startsOn: '2026-09-05', endsOn: '2026-09-03', completedAt: null, now: new Date() }), /range/i);
      assert.throws(() => journal.createWishlistItem(userId, { title: 'x'.repeat(201), notes: '', startsOn: '2026-09-02', endsOn: '2026-09-02', completedAt: null, now: new Date() }), /title/i);
    } finally {
      journal.close();
    }
  });
});

test('wishlist HTTP routes use custom dates and refresh the achieved date when reticked', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      await withServer(journal, async (origin) => {
        const created = await fetch(`${origin}/api/wishlist`, {
          method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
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
          method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, completedAt: firstAchievedAt })
        });
        assert.equal(completed.status, 200);
        assert.equal((await completed.json()).completedAt, firstAchievedAt);
        await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ ...payload, completedAt: null })
        });
        const secondAchievedAt = '2026-09-03T09:30:00.000Z';
        const reticked = await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ ...payload, completedAt: secondAchievedAt })
        }).then((response) => response.json());
        assert.equal(reticked.completedAt, secondAchievedAt);
        const badRange = await fetch(`${origin}/api/wishlist`, {
          method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Impossible', notes: '', startsOn: '2026-09-05', endsOn: '2026-09-03' })
        });
        assert.equal(badRange.status, 400);
        assert.equal((await badRange.json()).error.code, 'invalid_date_range');
        assert.equal((await fetch(`${origin}/api/wishlist/${item.id}`, { method: 'DELETE', headers: { origin: 'https://daybook.test' } })).status, 204);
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
    const sourceUserId = source.resolveUser('user_test', new Date());
    const target = openJournalDb({ filePath: path.join(dir, 'target.db'), beforeRestorePath: path.join(dir, 'target-before-restore.db') });
    const targetUserId = target.resolveUser('user_test', new Date());
    try {
      await withServer(source, async (origin) => {
        const item = await fetch(`${origin}/api/wishlist`, {
          method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Finish safely', notes: '', startsOn: '2026-09-02', endsOn: '2026-09-03' })
        }).then((response) => response.json());
        const payload = { title: item.title, notes: item.notes, startsOn: item.startsOn, endsOn: item.endsOn };
        const noncanonical = await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, completedAt: '2026-09-02T12:00:00Z' })
        });
        assert.equal(noncanonical.status, 400);
        const completedAt = '2026-09-02T12:00:00.000Z';
        const completed = await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, completedAt })
        });
        assert.equal(completed.status, 200);
        const backup = await fetch(`${origin}/api/backup`).then((response) => response.json());
        await target.restoreBackup(targetUserId, backup);
        assert.equal(target.exportBackup(targetUserId, new Date('2026-09-03T00:00:00.000Z')).wishlistItems[0].completedAt, completedAt);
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
    const userId = journal.resolveUser('user_test', new Date());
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

test('wishlist UI filters and quick actions, journal dashboard saves, and thought deletion work', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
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
    let memoryResponse = 'pages';
    let journalStatus = 'empty';
    let resolveOlderMemories;
    const mapStart = new Date(`${localDateString()}T00:00:00Z`);
    mapStart.setUTCDate(mapStart.getUTCDate() - 53 * 7);
    const dashboard = { month: { daysWritten: 2, wordsWritten: 3, completionPercent: 29 }, streak: { count: 2 }, recentThoughts: [thought], wishlist: { active: 1, completed: 2, dropped: 1 }, birthDate: mapStart.toISOString().slice(0, 10) };
    globalThis.fetch = async (url, options = {}) => {
      requests.push({ url, options });
      if (url.startsWith('/api/memories')) {
        if (memoryResponse === 'error') return { ok: false, status: 500, json: async () => ({ error: { message: 'Memory service unavailable.' } }) };
        if (memoryResponse === 'empty') return { ok: true, status: 200, json: async () => ({ items: [], nextCursor: null }) };
        if (url.includes('cursor=next-page')) return new Promise((resolve) => { resolveOlderMemories = () => resolve({ ok: true, status: 200, json: async () => memoryPages.second }); });
        return { ok: true, status: 200, json: async () => memoryPages.first };
      }
      if (url === '/api/journal/status') {
        if (journalStatus === 'error') return { ok: false, status: 500, json: async () => ({ error: { message: 'Status unavailable.' } }) };
        return { ok: true, status: 200, json: async () => ({ hasEntries: journalStatus === 'complete' }) };
      }
      if (options.method === 'PUT' && url.startsWith('/api/journal/')) journalStatus = 'complete';
      const result = url.startsWith('/api/dashboard') ? dashboard : url.startsWith('/api/journal/month') ? ['2026-09-07'] : url.startsWith('/api/journal/') ? { content: 'Saved entry' } : url === '/api/thought-types' ? [{ id: 1, name: 'Work' }] : [thought];
      return { ok: true, status: 200, json: async () => result };
    };
    const { renderDashboard, renderJournal, renderThoughtList, renderMemories } = await import('../public/app.js?wishlist-ui-test');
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

    journalStatus = 'empty';
    await renderJournal(localDateString());
    assert.ok(findText(dailyPrompt(localDateString())));
    assert.ok(findText('Welcome to Daybook'));
    assert.equal(app.querySelector('#journal-content').value, 'Saved entry');
    await findText('Start writing').emit('click');
    assert.equal(document.activeElement, app.querySelector('#journal-content'));
    assert.equal(app.querySelector('#journal-content').value, 'Saved entry');
    const nextMidnight = new Date();
    nextMidnight.setHours(24, 0, 0, 0);
    t.mock.timers.tick(nextMidnight - new Date() + 1000);
    assert.equal(findText(dailyPrompt(localDateString())), undefined);

    await renderJournal(localDateString());
    app.querySelector('#journal-content').value = 'My first entry';
    await app.querySelector('#journal-content').emit('input');
    await findText('Save entry').emit('click');
    assert.equal(findText('Welcome to Daybook'), undefined);

    journalStatus = 'empty';
    await renderJournal(localDateString());
    assert.ok(findText('Welcome to Daybook'));
    await findText('Not now').emit('click');
    assert.equal(findText('Welcome to Daybook'), undefined);
    await renderJournal(localDateString());
    assert.equal(findText('Welcome to Daybook'), undefined);

    drafts.clear();
    journalStatus = 'error';
    await renderJournal(localDateString());
    assert.ok(findText(dailyPrompt(localDateString())));
    assert.equal(findText('Welcome to Daybook'), undefined);
    await renderJournal('2026-09-07');
    assert.equal(findText(dailyPrompt(localDateString())), undefined);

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
    await renderMemories();
    assert.ok(requests.some(({ url }) => url.startsWith('/api/memories?timeZone=')));
    assert.ok(findText('<b>Literal journal</b>'));
    assert.equal(findText('<b>Literal journal</b>').parent.attributes.href, '#/journal/2026-09-10');
    assert.equal(findText('Morning idea').parent.attributes.href, '#/thoughts/8');
    assert.equal(app.find((node) => node.className === 'memory-day').name, 'section');
    const timeline = app.find((node) => node.className === 'memories-timeline');
    assert.equal(timeline.attributes['aria-busy'], 'false');
    const loadOlder = findText('Load older memories');
    loadOlder.focus();
    const loading = loadOlder.emit('click');
    assert.equal(timeline.attributes['aria-busy'], 'true');
    assert.equal(loadOlder.disabled, true);
    assert.equal(loadOlder.textContent, 'Loading older memories…');
    resolveOlderMemories();
    await loading;
    assert.ok(findText('Yesterday'));
    assert.equal(findText('Load older memories'), undefined);
    assert.equal(document.activeElement, findText('Yesterday').parent.parent.children[0]);

    memoryResponse = 'empty';
    await renderMemories();
    assert.ok(findText('Your memories will gather here.'));
    assert.equal(findText('Write today').attributes.href, `#/journal/${localDateString()}`);
    assert.equal(findText('Capture a thought').attributes.href, '#/thoughts/new');

    memoryResponse = 'error';
    await renderMemories();
    assert.equal(findText('Memory service unavailable.').attributes.role, 'alert');
    const retryMemories = findText('Retry');
    assert.ok(retryMemories);
    memoryResponse = 'empty';
    await retryMemories.emit('click');
    assert.ok(findText('Your memories will gather here.'));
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
    t.mock.timers.reset();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('account-scoped drafts survive same-user recovery and reject stale user callbacks', async () => {
  const previous = Object.fromEntries(['fetch', 'location', 'sessionStorage'].map((key) => [key, globalThis[key]]));
  const drafts = new Map();
  const writes = [];
  globalThis.sessionStorage = { getItem: (key) => drafts.get(key) ?? null, setItem: (key, value) => drafts.set(key, value), removeItem: (key) => drafts.delete(key) };
  globalThis.location = { hash: '#/journal/2026-09-09', assign() {}, reload() {} };
  try {
    const ui = await import('../public/app.js?account-scoped-drafts-test');
    const config = { signInUrl: 'https://accounts.daybook.test/sign-in', userProfileUrl: 'https://accounts.daybook.test/user' };
    const controls = { accountLink: {}, signOut: { addEventListener() {} } };
    let identityListener;
    const clerk = {
      isSignedIn: true,
      load: async () => {},
      addListener(handler) { identityListener = handler; return () => { identityListener = undefined; }; }
    };
    const signIn = async (userId) => {
      clerk.user = { id: userId };
      identityListener?.({ user: clerk.user });
      await ui.initializeAuthentication(config, clerk, controls);
    };
    for (const draftKey of ['journal:2026-09-09', 'thought:new']) {
      const aliceDraft = `Alice private ${draftKey}`;
      await signIn('user_alice');
      const aliceSaver = ui.createAutosaver({ draftKey, delay: 60_000, save: async (value) => writes.push({ user: clerk.user.id, value }), onStatus() {} });
      aliceSaver.input(aliceDraft);
      assert.equal(drafts.get(`daybook:user_alice:${draftKey}`), aliceDraft);

      const beforeSwitch = writes.length;
      await signIn('user_bob');
      const bobSaver = ui.createAutosaver({ draftKey, delay: 60_000, save: async (value) => writes.push({ user: clerk.user.id, value }), onStatus() {} });
      assert.equal(bobSaver.restore(), null);
      aliceSaver.input('Stale Alice input');
      await aliceSaver.flush();
      assert.equal(writes.length, beforeSwitch);
      assert.equal(drafts.get(`daybook:user_alice:${draftKey}`), aliceDraft);
      assert.equal(drafts.has(`daybook:user_bob:${draftKey}`), false);

      bobSaver.input(`Bob private ${draftKey}`);
      await bobSaver.flush();
      assert.deepEqual(writes.at(-1), { user: 'user_bob', value: `Bob private ${draftKey}` });

      await signIn('user_alice');
      const restoredSaver = ui.createAutosaver({ draftKey, delay: 60_000, save: async () => {}, onStatus() {} });
      assert.equal(restoredSaver.restore(), aliceDraft);
      await signIn('user_alice');
      const refreshedSaver = ui.createAutosaver({ draftKey, delay: 60_000, save: async () => {}, onStatus() {} });
      assert.equal(refreshedSaver.restore(), aliceDraft);
      refreshedSaver.cancel();
    }

    await signIn('user_alice');
    let resolveResponse;
    globalThis.fetch = () => new Promise((resolve) => { resolveResponse = resolve; });
    const staleRequest = ui.api('/api/journal/2026-09-09');
    await new Promise(setImmediate);
    await signIn('user_bob');
    resolveResponse({ ok: true, status: 200, json: async () => ({ content: 'Alice response' }) });
    await assert.rejects(staleRequest, /account changed/);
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

test('daily prompts stay stable for a local date and rotate the next day', () => {
  assert.equal(dailyPrompt('2026-09-10'), 'What gave you energy today?');
  assert.notEqual(dailyPrompt('2026-09-10'), dailyPrompt('2026-09-11'));
  assert.notEqual(journalOnboardingKey('user_alice'), journalOnboardingKey('user_bob'));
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
    const userId = journal.resolveUser('user_test', new Date());
    try {
      const first = journal.saveDailyEntry(userId, '2026-09-01', 'First day', new Date('2026-09-01T10:00:00Z'));
      assert.equal(first.content, 'First day');
      assert.equal(journal.getDailyEntry(userId, '2026-09-01').content, 'First day');
      journal.saveDailyEntry(userId, '2026-09-01', 'Edited day', new Date('2026-09-01T11:00:00Z'));
      assert.equal(journal.getDailyEntry(userId, '2026-09-01').content, 'Edited day');
      journal.saveDailyEntry(userId, '2026-09-02', 'Second day', new Date('2026-09-02T10:00:00Z'));
      journal.saveDailyEntry(userId, '2026-09-03', '   ', new Date('2026-09-03T10:00:00Z'));
      assert.deepEqual(journal.listJournalMonth(userId, '2026-09'), ['2026-09-01', '2026-09-02']);
      assert.deepEqual(journal.getStreak(userId, '2026-09-02'), { count: 2, endsOn: '2026-09-02' });
      assert.deepEqual(journal.getStreak(userId, '2026-09-03'), { count: 2, endsOn: '2026-09-02' });
      assert.deepEqual(journal.getStreak(userId, '2026-09-04'), { count: 0, endsOn: null });
      journal.saveDailyEntry(userId, '2026-09-10', 'A future note', new Date('2026-09-10T10:00:00Z'));
      assert.deepEqual(journal.getStreak(userId, '2026-09-02'), { count: 2, endsOn: '2026-09-02' });
      assert.throws(() => journal.getDailyEntry(userId, '2026-02-30'), /date/i);
    } finally {
      journal.close();
    }
  });
});

test('journal onboarding state is tenant scoped and ignores blank entries', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const firstUser = journal.resolveUser('user_first', new Date());
    const secondUser = journal.resolveUser('user_second', new Date());
    try {
      assert.equal(journal.hasJournalEntries(firstUser), false);
      journal.saveDailyEntry(firstUser, '2026-09-09', '\t\n', new Date('2026-09-09T10:00:00Z'));
      assert.equal(journal.hasJournalEntries(firstUser), false);
      journal.saveDailyEntry(firstUser, '2026-09-10', 'A real beginning', new Date('2026-09-10T10:00:00Z'));
      assert.equal(journal.hasJournalEntries(firstUser), true);
      assert.equal(journal.hasJournalEntries(secondUser), false);
    } finally {
      journal.close();
    }
  });
});

test('dashboard derives monthly writing and wishlist summaries', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      journal.saveDailyEntry(userId, '2026-09-01', 'one two', new Date('2026-09-01T10:00:00.000Z'));
      journal.saveDailyEntry(userId, '2026-09-03', 'three', new Date('2026-09-03T10:00:00.000Z'));
      const type = journal.createThoughtType(userId, 'Work');
      journal.createThought(userId, { typeId: type.id, title: 'Recent', content: 'Latest note', now: new Date('2026-09-07T11:00:00.000Z') });
      journal.createWishlistItem(userId, { title: 'Goal', notes: '', category: 'Work', progress: 50, startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null, now: new Date('2026-09-07T12:00:00.000Z') });
      for (const item of [
        { title: 'Upcoming', startsOn: '2026-10-01', endsOn: '2026-10-31' },
        { title: 'Overdue', startsOn: '2026-08-01', endsOn: '2026-08-31' },
        { title: 'Completed', startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: '2026-09-07T12:00:00.000Z' },
        { title: 'Dropped', startsOn: '2026-09-01', endsOn: '2026-09-30', droppedAt: '2026-09-07T12:00:00.000Z' }
      ]) journal.createWishlistItem(userId, { ...item, notes: '', progress: 50, now: new Date('2026-09-07T12:00:00.000Z') });
      const result = journal.getDashboard(userId, { month: '2026-09', today: '2026-09-07' });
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
    const userId = journal.resolveUser('user_test', new Date());
    try {
      journal.saveDailyEntry(userId, '2026-09-01', '\n\t', new Date('2026-09-01T10:00:00.000Z'));
      journal.saveDailyEntry(userId, '2026-09-02', ' \r\n\t\u00a0\u2003 ', new Date('2026-09-02T10:00:00.000Z'));
      assert.deepEqual(journal.getDashboard(userId, { month: '2026-09', today: '2026-09-07' }).month,
        { daysWritten: 0, wordsWritten: 0, elapsedDays: 7, completionPercent: 0 });
    } finally { journal.close(); }
  });
});

test('dashboard completion counts only written dates within elapsed days', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      for (const date of ['2026-09-01', '2026-09-03', '2026-09-04']) journal.saveDailyEntry(userId, date, 'Written', new Date('2026-09-01T10:00:00.000Z'));
      for (const [today, elapsedDays, completionPercent] of [
        ['2026-09-01', 1, 100], ['2026-09-02', 2, 50], ['2026-09-04', 4, 75],
        ['2026-10-01', 30, 10], ['2026-08-31', 0, 0]
      ]) assert.deepEqual(journal.getDashboard(userId, { month: '2026-09', today }).month,
        { daysWritten: 3, wordsWritten: 3, elapsedDays, completionPercent });
    } finally { journal.close(); }
  });
});

test('dashboard recent thoughts are capped at three and ordered by update time then id', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      const thoughts = Array.from({ length: 5 }, (_, index) => journal.createThought(userId, { typeId: null, title: `Thought ${index}`, content: '', now: new Date('2026-09-01T10:00:00.000Z') }));
      journal.updateThought(userId, thoughts[0].id, { ...thoughts[0], now: new Date('2026-09-07T10:00:00.000Z') });
      const result = journal.getDashboard(userId, { month: '2026-09', today: '2026-09-07' });
      assert.deepEqual(result.recentThoughts.map(({ id }) => id), [thoughts[0].id, thoughts[4].id, thoughts[3].id]);
    } finally { journal.close(); }
  });
});

test('global search is literal, grouped, and limited', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      journal.saveDailyEntry(userId, '2026-09-01', 'Literal %_\\ marker', new Date('2026-09-01T10:00:00.000Z'));
      const result = journal.searchAll(userId, '%_\\', '2026-09-07');
      assert.deepEqual(result.journal.map(({ date }) => date), ['2026-09-01']);
      assert.deepEqual(Object.keys(result), ['journal', 'thoughts', 'wishlist']);
      for (let day = 1; day <= 12; day += 1) {
        const date = `2026-09-${String(day).padStart(2, '0')}`;
        const now = new Date(`${date}T10:00:00.000Z`);
        journal.saveDailyEntry(userId, date, 'Matching entry', now);
        journal.createThought(userId, { typeId: null, title: 'Matching thought', content: '', now });
        journal.createWishlistItem(userId, { title: 'Matching wish', notes: '', startsOn: date, endsOn: date, now });
      }
      const capped = journal.searchAll(userId, 'Matching', '2026-09-07');
      for (const group of Object.values(capped)) assert.equal(group.length, 10);
      assert.deepEqual(capped.journal.map(({ date }) => date), Array.from({ length: 10 }, (_, index) => `2026-09-${String(12 - index).padStart(2, '0')}`));
      for (const group of [capped.thoughts, capped.wishlist]) assert.deepEqual(group.map(({ id }) => id), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    } finally { journal.close(); }
  });
});

test('redesign HTTP routes expose settings dashboard search and wishlist fields', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'before.db') });
    const userId = journal.resolveUser('user_test', new Date());
    try {
      await withServer(journal, async (origin) => {
        assert.deepEqual(await fetch(`${origin}/api/settings`).then((response) => response.json()), { appearanceMode: 'system', accentColor: 'green', birthDate: null });
        const settings = await fetch(`${origin}/api/settings`, { method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ appearanceMode: 'dark', accentColor: 'blue' }) });
        assert.equal(settings.status, 200);
        assert.deepEqual(await settings.json(), { appearanceMode: 'dark', accentColor: 'blue', birthDate: null });
        const wishlist = await fetch(`${origin}/api/wishlist`, { method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Goal', notes: '', category: 'Work', progress: 25, startsOn: '2026-09-01', endsOn: '2026-09-30', completedAt: null, droppedAt: null }) });
        assert.equal((await wishlist.json()).progress, 25);
        assert.equal((await fetch(`${origin}/api/dashboard?month=2026-09`)).status, 200);
        assert.equal((await fetch(`${origin}/api/search?q=Goal`)).status, 200);
        const invalidSettings = await fetch(`${origin}/api/settings`, { method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ appearanceMode: 'night', accentColor: 'green' }) });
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
    const userId = journal.resolveUser('user_test', new Date());
    try {
      await withServer(journal, async (origin) => {
        const today = localDateString();
        assert.deepEqual(await fetch(`${origin}/api/journal/status`).then((response) => response.json()), { hasEntries: false });
        const saved = await fetch(`${origin}/api/journal/${today}`, {
          method: 'PUT',
          headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: JSON.stringify({ content: 'A local day' })
        });
        assert.equal(saved.status, 200);
        assert.equal((await saved.json()).content, 'A local day');
        assert.deepEqual(await fetch(`${origin}/api/journal/status`).then((response) => response.json()), { hasEntries: true });
        assert.equal((await fetch(`${origin}/api/journal/${today}`).then((response) => response.json())).content, 'A local day');
        assert.deepEqual(await fetch(`${origin}/api/journal/month/${today.slice(0, 7)}`).then((response) => response.json()), [today]);
        assert.deepEqual(await fetch(`${origin}/api/journal/streak`).then((response) => response.json()), { count: 1, endsOn: today });
        assert.equal((await fetch(`${origin}/api/journal/2026-02-30`)).status, 400);
        const wrongType = await fetch(`${origin}/api/journal/2026-09-02`, { method: 'PUT', headers: { origin: 'https://daybook.test' }, body: 'text' });
        assert.equal(wrongType.status, 400);
        assert.equal((await wrongType.json()).error.code, 'invalid_content_type');
        const invalidJson = await fetch(`${origin}/api/journal/2026-09-02`, {
          method: 'PUT',
          headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: '{'
        });
        assert.equal(invalidJson.status, 400);
        assert.equal((await invalidJson.json()).error.code, 'invalid_json');
        const oversized = await fetch(`${origin}/api/journal/2026-09-02`, {
          method: 'PUT',
          headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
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
    const userId = journal.resolveUser('user_test', new Date());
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
    const userId = journal.resolveUser('user_test', new Date());
    try {
      const love = journal.createThoughtType(userId, 'Love');
      assert.throws(() => journal.createThoughtType(userId, 'love'), /already exists/i);
      assert.throws(() => journal.createThoughtType(userId, '   '), /type/i);
      assert.throws(() => journal.createThoughtType(userId, 'x'.repeat(51)), /type/i);
      const thought = journal.createThought(userId, {
        typeId: love.id,
        title: 'Letting go',
        content: 'I keep replaying this conversation.',
        now: new Date('2026-09-02T12:00:00Z')
      });
      assert.equal(journal.searchThoughts(userId, { query: 'REPLAYING', typeId: love.id })[0].id, thought.id);
      assert.deepEqual(journal.searchThoughts(userId, { query: '%', typeId: null }), []);
      const literal = journal.createThought(userId, {
        typeId: love.id,
        title: null,
        content: 'Literal %_\\ search.',
        now: new Date('2026-09-02T13:00:00Z')
      });
      assert.deepEqual(journal.searchThoughts(userId, { query: '%_\\', typeId: love.id }).map(({ id }) => id), [literal.id]);
      assert.throws(() => journal.createThought(userId, { typeId: 999, title: null, content: 'Missing type', now: new Date() }), /type/i);
      assert.throws(() => journal.createThought(userId, { typeId: love.id, title: 'x'.repeat(201), content: 'Long title', now: new Date() }), /title/i);
      journal.deleteThoughtType(userId, love.id);
      assert.equal(journal.getThought(userId, thought.id).typeId, null);
      assert.equal(journal.getThought(userId, thought.id).typeName, 'Uncategorized');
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
    const userId = journal.resolveUser('user_test', new Date());
    try {
      await withServer(journal, async (origin) => {
        const typeResponse = await fetch(`${origin}/api/thought-types`, {
          method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Work' })
        });
        assert.equal(typeResponse.status, 201);
        const type = await typeResponse.json();
        const thoughtResponse = await fetch(`${origin}/api/thoughts`, {
          method: 'POST',
          headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: JSON.stringify({ typeId: type.id, title: 'Planning', content: 'Case insensitive filter' })
        });
        assert.equal(thoughtResponse.status, 201);
        const thought = await thoughtResponse.json();
        const otherType = await fetch(`${origin}/api/thought-types`, {
          method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Personal' })
        }).then((response) => response.json());
        await fetch(`${origin}/api/thoughts`, {
          method: 'POST',
          headers: { origin: 'https://daybook.test', 'content-type': 'application/json' },
          body: JSON.stringify({ typeId: otherType.id, title: 'Other planning', content: 'Case insensitive filter' })
        });
        const results = await fetch(`${origin}/api/thoughts?q=INSENSITIVE&typeId=${type.id}`).then((response) => response.json());
        assert.deepEqual(results.map(({ id }) => id), [thought.id]);
        const renamed = await fetch(`${origin}/api/thought-types/${type.id}`, {
          method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Career' })
        });
        assert.equal((await renamed.json()).name, 'Career');
        assert.equal((await fetch(`${origin}/api/thought-types/${type.id}`, { method: 'DELETE', headers: { origin: 'https://daybook.test' } })).status, 204);
        assert.equal((await fetch(`${origin}/api/thoughts/${thought.id}`).then((response) => response.json())).typeName, 'Uncategorized');
        assert.equal((await fetch(`${origin}/api/thoughts/${thought.id}`, { method: 'DELETE', headers: { origin: 'https://daybook.test' } })).status, 204);
        assert.equal((await fetch(`${origin}/api/thoughts/${thought.id}`)).status, 404);
        const duplicate = await fetch(`${origin}/api/thought-types`, {
          method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'work' })
        });
        assert.equal(duplicate.status, 201);
        const duplicateAgain = await fetch(`${origin}/api/thought-types`, {
          method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Work' })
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
    assert.equal(statuses.at(-1), 'Saved securely');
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
    const sourceUserId = source.resolveUser('user_test', new Date());
    const target = openJournalDb({ filePath: path.join(dir, 'target.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    const targetUserId = target.resolveUser('user_test', new Date());
    try {
      source.saveDailyEntry(sourceUserId, '2026-09-02', 'A day', new Date('2026-09-02T09:00:00Z'));
      const type = source.createThoughtType(sourceUserId, 'Work');
      source.createThought(sourceUserId, { typeId: type.id, title: 'Plan', content: 'Write the backup.', now: new Date('2026-09-02T10:00:00Z') });
      source.createWishlistItem(sourceUserId, { title: 'Ship', notes: 'Safely', startsOn: '2026-09-02', endsOn: '2026-09-04', completedAt: null, now: new Date('2026-09-02T11:00:00Z') });

      const backup = source.exportBackup(sourceUserId, new Date('2026-09-02T12:00:00Z'));
      assert.equal(backup.schemaVersion, 4);
      assert.equal(backup.exportedAt, '2026-09-02T12:00:00.000Z');
      assert.equal(backup.dailyEntries.length, 1);
      assert.equal(backup.thoughtTypes.length, 1);
      assert.equal(backup.thoughts.length, 1);
      assert.equal(backup.wishlistItems.length, 1);

      await target.restoreBackup(targetUserId, backup);
      const restored = target.exportBackup(targetUserId, new Date('2026-09-03T12:00:00Z'));
      const { exportedAt: ignoredSourceExportedAt, ...sourceData } = backup;
      const { exportedAt: ignoredTargetExportedAt, ...targetData } = restored;
      assert.deepEqual(targetData, sourceData);
      await assert.rejects(target.restoreBackup(targetUserId, { ...backup, thoughts: [{ ...backup.thoughts[0], typeId: 999 }] }), /backup/i);
      assert.deepEqual(target.exportBackup(targetUserId, new Date('2026-09-03T12:00:00Z')), restored);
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
    const userId = journal.resolveUser('user_test', new Date());
    try {
      journal.saveDailyEntry(userId, '2026-09-02', 'Before export', new Date('2026-09-02T09:00:00Z'));
      const backup = journal.exportBackup(userId, new Date('2026-09-02T12:00:00Z'));
      journal.saveDailyEntry(userId, '2026-09-03', 'Remove me', new Date('2026-09-03T09:00:00Z'));
      await withServer(journal, async (origin) => {
        const download = await fetch(`${origin}/api/backup`);
        assert.equal(download.status, 200);
        assert.equal(download.headers.get('content-disposition'), `attachment; filename="daybook-${localDateString()}.json"`);
        const downloadText = await download.text();
        assert.match(downloadText, /^\{\n  "schemaVersion"/);
        assert.equal(JSON.parse(downloadText).schemaVersion, 4);

        const restored = await fetch(`${origin}/api/restore`, { method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify(backup) });
        assert.equal(restored.status, 200);
        assert.deepEqual(await restored.json(), { dailyEntries: 1, thoughtTypes: 0, thoughts: 0, wishlistItems: 0 });
        assert.equal(journal.getDailyEntry(userId, '2026-09-03').content, '');

        const beforeInvalid = journal.exportBackup(userId, new Date('2026-09-02T13:00:00Z'));
        const invalid = await fetch(`${origin}/api/restore`, { method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ ...backup, schemaVersion: 5 }) });
        assert.equal(invalid.status, 400);
        assert.equal((await invalid.json()).error.code, 'invalid_backup');
        assert.deepEqual(journal.exportBackup(userId, new Date('2026-09-02T13:00:00Z')), beforeInvalid);

        const wrongType = await fetch(`${origin}/api/restore`, { method: 'POST', headers: { origin: 'https://daybook.test' }, body: JSON.stringify(backup) });
        assert.equal(wrongType.status, 400);
        assert.equal((await wrongType.json()).error.code, 'invalid_content_type');
        const ordinaryOversized = await fetch(`${origin}/api/journal/2026-09-04`, { method: 'PUT', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ content: 'x'.repeat(2 * 1024 * 1024) }) });
        assert.equal(ordinaryOversized.status, 413);
        const restoreOversized = await fetch(`${origin}/api/restore`, { method: 'POST', headers: { origin: 'https://daybook.test', 'content-type': 'application/json' }, body: JSON.stringify({ content: 'x'.repeat(50 * 1024 * 1024) }) });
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
    const userId = journal.resolveUser('user_test', new Date());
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
      const before = journal.exportBackup(userId, new Date('2026-09-02T13:00:00Z'));
      for (const invalidBackup of malformed) {
        await assert.rejects(journal.restoreBackup(userId, invalidBackup), /backup/i);
        assert.deepEqual(journal.exportBackup(userId, new Date('2026-09-02T13:00:00Z')), before);
      }
    } finally {
      journal.close();
    }
  });
});

test('backup preserves thought types distinguished by SQLite non-ASCII case behavior', async () => {
  await withTempDir(async (dir) => {
    const source = openJournalDb({ filePath: path.join(dir, 'source.db'), beforeRestorePath: path.join(dir, 'source-before-restore.db') });
    const sourceUserId = source.resolveUser('user_test', new Date());
    const target = openJournalDb({ filePath: path.join(dir, 'target.db'), beforeRestorePath: path.join(dir, 'target-before-restore.db') });
    const targetUserId = target.resolveUser('user_test', new Date());
    try {
      source.createThoughtType(sourceUserId, 'É');
      source.createThoughtType(sourceUserId, 'é');
      const backup = source.exportBackup(sourceUserId, new Date('2026-09-02T12:00:00Z'));
      await target.restoreBackup(targetUserId, backup);
      assert.deepEqual(target.exportBackup(targetUserId, new Date('2026-09-02T12:00:00Z')), backup);
    } finally {
      source.close();
      target.close();
    }
  });
});
