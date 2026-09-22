import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import Database from 'better-sqlite3';
import { exportSQLiteMigration } from '../scripts/export-sqlite-migration.mjs';

test('SQLite migration export preserves two tenants from a consistent snapshot', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'daybook-export-'));
  try {
    const sourcePath = join(directory, 'journal.db');
    const outputPath = join(directory, 'migration.json');
    createMigrationFixture(sourcePath);
    const before = await stat(sourcePath);

    const document = await exportSQLiteMigration({
      sourcePath,
      outputPath,
      now: new Date('2026-09-22T01:02:03.004Z')
    });

    assert.equal(document.formatVersion, 1);
    assert.equal(document.sqliteSchemaVersion, 5);
    assert.equal(document.exportedAt, '2026-09-22T01:02:03.004Z');
    assert.deepEqual(document.tables.users.map(({ id }) => id), [2, 9]);
    assert.deepEqual(document.tables.dailyEntries.map(({ userId, date }) => [userId, date]), [
      [2, '2026-01-02'], [9, '2026-01-01']
    ]);
    assert.deepEqual(document.tables, {
      users: [
        { id: 2, clerkUserId: 'user_beta', createdAt: '2026-01-02T00:00:00.000Z' },
        { id: 9, clerkUserId: 'user_alpha', createdAt: '2026-01-01T00:00:00.000Z' }
      ],
      appSettings: [
        { userId: 2, appearanceMode: 'dark', accentColor: 'plum', birthDate: null },
        { userId: 9, appearanceMode: 'light', accentColor: 'green', birthDate: '1990-02-03' }
      ],
      dailyEntries: [
        { userId: 2, date: '2026-01-02', content: '', createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:01.000Z' },
        { userId: 9, date: '2026-01-01', content: '你好 🌍', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:01.000Z' }
      ],
      thoughtTypes: [
        { id: 5, userId: 2, name: 'Ideas' },
        { id: 17, userId: 9, name: 'Réflexions' }
      ],
      thoughts: [
        { id: 4, userId: 2, typeId: null, title: null, content: '空でも考える', createdAt: '2026-01-02T02:00:00.000Z', updatedAt: '2026-01-02T02:00:01.000Z' },
        { id: 21, userId: 9, typeId: 17, title: 'A thought', content: '', createdAt: '2026-01-01T02:00:00.000Z', updatedAt: '2026-01-01T02:00:01.000Z' }
      ],
      wishlistItems: [
        { id: 3, userId: 2, title: '読書', notes: '', timeframe: 'custom', startsOn: '2026-01-02', endsOn: '2026-01-03', completedAt: null, category: 'Learning', progress: 0, droppedAt: '2026-01-04T00:00:00.000Z', createdAt: '2026-01-02T03:00:00.000Z', updatedAt: '2026-01-02T03:00:01.000Z' },
        { id: 31, userId: 9, title: 'Trip', notes: '🏛️', timeframe: 'custom', startsOn: '2026-01-01', endsOn: '2026-01-10', completedAt: '2026-01-11T00:00:00.000Z', category: 'Travel', progress: 100, droppedAt: null, createdAt: '2026-01-01T03:00:00.000Z', updatedAt: '2026-01-01T03:00:01.000Z' }
      ]
    });
    assert.deepEqual(JSON.parse(await readFile(outputPath, 'utf8')), document);
    assert.equal((await stat(sourcePath)).size, before.size);
    if (process.platform !== 'win32') assert.equal((await stat(outputPath)).mode & 0o777, 0o600);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('SQLite migration export rejects an unsupported source version without artifacts', async () => {
  await assertInvalidFixture((database) => database.pragma('user_version = 4'), /schema version/i);
});

test('SQLite migration export rejects a failed integrity check without artifacts', async () => {
  await assertInvalidFixture(undefined, /database disk image is malformed/, (sourcePath) => truncate(sourcePath, 100));
});

test('SQLite migration export rejects foreign-key violations without artifacts', async () => {
  await assertInvalidFixture((database) => {
    database.pragma('foreign_keys = OFF');
    database.prepare("UPDATE thoughts SET type_id = 999 WHERE id = 4").run();
    database.pragma('foreign_keys = ON');
  }, /foreign key/i);
});

test('SQLite migration export rejects unsafe integer IDs without artifacts', async () => {
  await assertInvalidFixture((database) => {
    database.prepare("INSERT INTO users (id, clerk_user_id, created_at) VALUES (9007199254740992, 'unsafe', '2026-01-03T00:00:00.000Z')").run();
  }, /Invalid users\.id\./);
});

test('SQLite migration export never overwrites an existing output', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'daybook-export-'));
  try {
    const sourcePath = join(directory, 'journal.db');
    const outputPath = join(directory, 'migration.json');
    createMigrationFixture(sourcePath);
    await writeFile(outputPath, 'keep these bytes');

    await assert.rejects(exportSQLiteMigration({ sourcePath, outputPath }), /output path/i);
    assert.equal(await readFile(outputPath, 'utf8'), 'keep these bytes');
    await assertNoExporterArtifacts(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('SQLite migration export removes partial artifacts after publication fails', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'daybook-export-'));
  try {
    const sourcePath = join(directory, 'journal.db');
    const outputPath = join(directory, 'migration.json');
    createMigrationFixture(sourcePath);
    await assert.rejects(exportSQLiteMigration({
      sourcePath,
      outputPath,
      linkFile: async () => { throw new Error('deterministic publication failure'); }
    }), /deterministic publication failure/);
    await assertNoExporterArtifacts(directory);
    await assert.rejects(stat(outputPath), { code: 'ENOENT' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

async function assertInvalidFixture(mutate, expected, afterFixture) {
  const directory = await mkdtemp(join(tmpdir(), 'daybook-export-'));
  try {
    const sourcePath = join(directory, 'journal.db');
    createMigrationFixture(sourcePath, mutate);
    await afterFixture?.(sourcePath);
    await assert.rejects(exportSQLiteMigration({ sourcePath, outputPath: join(directory, 'migration.json') }), expected);
    await assertNoExporterArtifacts(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function assertNoExporterArtifacts(directory) {
  assert.deepEqual((await readdir(directory)).filter((name) => name.includes('.daybook-migration-')), []);
}

function createMigrationFixture(sourcePath, mutate) {
  const database = new Database(sourcePath);
  try {
    database.pragma('foreign_keys = ON');
    database.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, clerk_user_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
      CREATE TABLE app_settings (user_id INTEGER PRIMARY KEY REFERENCES users(id), appearance_mode TEXT NOT NULL CHECK(appearance_mode IN ('light', 'dark', 'system')), accent_color TEXT NOT NULL, birth_date TEXT);
      CREATE TABLE daily_entries (user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, date));
      CREATE TABLE thought_types (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL);
      CREATE TABLE thoughts (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), type_id INTEGER REFERENCES thought_types(id), title TEXT, content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE wishlist_items (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL, notes TEXT NOT NULL, timeframe TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL, completed_at TEXT, category TEXT NOT NULL, progress INTEGER NOT NULL, dropped_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      PRAGMA user_version = 5;
    `);
    database.exec(`
      INSERT INTO users VALUES (9, 'user_alpha', '2026-01-01T00:00:00.000Z'), (2, 'user_beta', '2026-01-02T00:00:00.000Z');
      INSERT INTO app_settings VALUES (9, 'light', 'green', '1990-02-03'), (2, 'dark', 'plum', NULL);
      INSERT INTO daily_entries VALUES (9, '2026-01-01', '你好 🌍', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:01.000Z'), (2, '2026-01-02', '', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:01.000Z');
      INSERT INTO thought_types VALUES (17, 9, 'Réflexions'), (5, 2, 'Ideas');
      INSERT INTO thoughts VALUES (21, 9, 17, 'A thought', '', '2026-01-01T02:00:00.000Z', '2026-01-01T02:00:01.000Z'), (4, 2, NULL, NULL, '空でも考える', '2026-01-02T02:00:00.000Z', '2026-01-02T02:00:01.000Z');
      INSERT INTO wishlist_items VALUES (31, 9, 'Trip', '🏛️', 'custom', '2026-01-01', '2026-01-10', '2026-01-11T00:00:00.000Z', 'Travel', 100, NULL, '2026-01-01T03:00:00.000Z', '2026-01-01T03:00:01.000Z'), (3, 2, '読書', '', 'custom', '2026-01-02', '2026-01-03', NULL, 'Learning', 0, '2026-01-04T00:00:00.000Z', '2026-01-02T03:00:00.000Z', '2026-01-02T03:00:01.000Z');
    `);
    mutate?.(database);
  } finally {
    database.close();
  }
}
