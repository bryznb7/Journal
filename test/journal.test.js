import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openJournalDb, presetEndDate, wishlistState } from '../journal-db.js';
import { createServer } from '../server.js';
import { createThoughtSaver } from '../public/app.js';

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

test('wishlist presets use UTC dates and state is derived in priority order', () => {
  assert.equal(presetEndDate('day', '2026-09-02'), '2026-09-02');
  assert.equal(presetEndDate('week', '2026-09-02'), '2026-09-08');
  assert.equal(presetEndDate('year', '2024-02-29'), '2025-02-28');
  assert.equal(wishlistState({ startsOn: '2026-09-03', endsOn: '2026-09-05', completedAt: null }, '2026-09-02'), 'upcoming');
  assert.equal(wishlistState({ startsOn: '2026-09-02', endsOn: '2026-09-05', completedAt: null }, '2026-09-02'), 'active');
  assert.equal(wishlistState({ startsOn: '2026-08-30', endsOn: '2026-09-01', completedAt: null }, '2026-09-02'), 'overdue');
  assert.equal(wishlistState({ startsOn: '2026-08-30', endsOn: '2026-09-01', completedAt: '2026-09-01T10:00:00Z' }, '2026-09-02'), 'complete');
});

test('wishlist database derives presets, validates custom ranges, and filters by timeframe', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    try {
      const day = journal.createWishlistItem({ title: 'Call Mum', notes: '', timeframe: 'day', startsOn: '2026-09-02', endsOn: '2099-01-01', completedAt: null, now: new Date('2026-09-02T10:00:00Z') });
      const custom = journal.createWishlistItem({ title: 'Trip', notes: 'Pack light', timeframe: 'custom', startsOn: '2026-09-03', endsOn: '2026-09-05', completedAt: null, now: new Date('2026-09-02T10:00:00Z') });
      assert.equal(day.endsOn, '2026-09-02');
      assert.equal(day.state, 'active');
      assert.equal(custom.state, 'upcoming');
      assert.deepEqual(journal.listWishlistItems({ timeframe: 'day', today: '2026-09-02' }).map(({ id }) => id), [day.id]);
      const complete = journal.updateWishlistItem(day.id, { title: day.title, notes: '', timeframe: 'day', startsOn: day.startsOn, endsOn: null, completedAt: '2026-09-02T12:00:00.000Z', now: new Date('2026-09-02T12:00:00Z') });
      assert.equal(complete.state, 'complete');
      assert.throws(() => journal.createWishlistItem({ title: 'Bad', notes: '', timeframe: 'custom', startsOn: '2026-09-05', endsOn: '2026-09-03', completedAt: null, now: new Date() }), /range/i);
      assert.throws(() => journal.createWishlistItem({ title: 'x'.repeat(201), notes: '', timeframe: 'day', startsOn: '2026-09-02', endsOn: null, completedAt: null, now: new Date() }), /title/i);
    } finally {
      journal.close();
    }
  });
});

test('wishlist HTTP routes create, filter, complete, reject reversed custom ranges, and delete', async () => {
  await withTempDir(async (dir) => {
    const journal = openJournalDb({ filePath: path.join(dir, 'journal.db'), beforeRestorePath: path.join(dir, 'journal-before-restore.db') });
    try {
      await withServer(journal, async (origin) => {
        const created = await fetch(`${origin}/api/wishlist`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Today task', notes: '', timeframe: 'day', startsOn: '2026-09-02' })
        });
        assert.equal(created.status, 201);
        const item = await created.json();
        assert.equal(item.endsOn, item.startsOn);
        assert.deepEqual((await fetch(`${origin}/api/wishlist?timeframe=day`).then((response) => response.json())).map(({ id }) => id), [item.id]);
        const completed = await fetch(`${origin}/api/wishlist/${item.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: item.title, notes: item.notes, timeframe: item.timeframe, startsOn: item.startsOn, completedAt: '2026-09-02T12:00:00.000Z' })
        });
        assert.equal(completed.status, 200);
        assert.equal((await completed.json()).state, 'complete');
        const badRange = await fetch(`${origin}/api/wishlist`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Impossible', notes: '', timeframe: 'custom', startsOn: '2026-09-05', endsOn: '2026-09-03' })
        });
        assert.equal(badRange.status, 400);
        assert.equal((await badRange.json()).error.code, 'invalid_date_range');
        assert.equal((await fetch(`${origin}/api/wishlist/${item.id}`, { method: 'DELETE' })).status, 204);
        assert.deepEqual(await fetch(`${origin}/api/wishlist?timeframe=day`).then((response) => response.json()), []);
      });
    } finally {
      journal.close();
    }
  });
});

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
