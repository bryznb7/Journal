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
      const blocked = await fetch(`${origin}/..%2Fpackage.json`);
      assert.equal(blocked.status, 404);
      assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    });
    journal.close();
    assert.ok(await readFile(path.join(dir, 'journal.db')));
  });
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

test('daily journal HTTP routes save, load, list, and validate entries', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({
      filePath: path.join(dir, 'journal.db'),
      beforeRestorePath: path.join(dir, 'journal-before-restore.db')
    });
    try {
      await withServer(journal, async (origin) => {
        const saved = await fetch(`${origin}/api/journal/2026-09-02`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ content: 'A local day' })
        });
        assert.equal(saved.status, 200);
        assert.equal((await saved.json()).content, 'A local day');
        assert.equal((await fetch(`${origin}/api/journal/2026-09-02`).then((response) => response.json())).content, 'A local day');
        assert.deepEqual(await fetch(`${origin}/api/journal/month/2026-09`).then((response) => response.json()), ['2026-09-02']);
        assert.deepEqual(await fetch(`${origin}/api/journal/streak`).then((response) => response.json()), { count: 1, endsOn: '2026-09-02' });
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
