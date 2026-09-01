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
