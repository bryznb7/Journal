import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkCounts, checkUrl, problemsFor } from '../scripts/ops-check.mjs';

const root = join(import.meta.dirname, '..');
const script = join(root, 'scripts', 'ops-check.mjs');
const fixtures = join(import.meta.dirname, 'fixtures', 'ops-check');
const ca = readFileSync(join(fixtures, 'cert.pem'));

// A local HTTPS server with a self-signed localhost cert; `health` sets the answer.
async function serve(health) {
  const server = createServer({ key: readFileSync(join(fixtures, 'key.pem')), cert: ca }, (req, res) => {
    if (typeof health === 'function') return health(req, res);
    if (req.method === 'GET' && req.url === '/api/health') {
      res.writeHead(health.status, { 'content-type': 'application/json' });
      res.end(health.body);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `https://localhost:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

// Async so the in-process test server can answer while the CLI runs.
const cli = (args, env = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...env } });
  let stdout = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.on('close', (status) => resolve({ status, stdout }));
});

const healthy = { health: { status: 200, ok: true }, latencyMs: { min: 80, median: 95, max: 140 }, cert: { validTo: 'x', daysLeft: 90, issuer: 'x' } };

test('healthy server has no problems', async () => {
  const s = await serve({ status: 200, body: '{"ok":true}\n' });
  try {
    const r = await checkUrl(s.url, { ca });
    assert.deepEqual(r.health, { status: 200, ok: true });
    assert.ok(r.latencyMs.min <= r.latencyMs.median && r.latencyMs.median <= r.latencyMs.max);
    assert.ok(r.cert.daysLeft > 3000, `daysLeft ${r.cert.daysLeft}`);
    assert.match(r.cert.issuer, /localhost/);
    assert.deepEqual(r.problems, []);
  } finally { await s.close(); }
});

test('mailNearLimit is a problem', async () => {
  assert.match(problemsFor({ ...healthy, mailNearLimit: true }).join(), /mail/);
  const s = await serve({ status: 200, body: '{"ok":true,"mailNearLimit":true}' });
  try {
    const r = await checkUrl(s.url, { ca });
    assert.equal(r.health.ok, true);
    assert.equal(r.mailNearLimit, true);
    assert.equal(r.problems.length, 1);
  } finally { await s.close(); }
});

test('unhealthy body is a problem', async () => {
  const s = await serve({ status: 503, body: '{"ok":false}' });
  try {
    const r = await checkUrl(s.url, { ca });
    assert.equal(r.health.ok, false);
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0], /health/);
  } finally { await s.close(); }
});

test('slow median is a problem', () => {
  assert.match(problemsFor({ ...healthy, latencyMs: { min: 1600, median: 1600, max: 1700 } }).join(), /slow|latency/);
  assert.deepEqual(problemsFor({ ...healthy, latencyMs: { min: 1500, median: 1500, max: 1500 } }), []);
});

test('cert expiring soon is a problem', () => {
  const at = (daysLeft) => problemsFor({ ...healthy, cert: { ...healthy.cert, daysLeft } });
  assert.equal(at(13).length, 1);
  assert.match(at(13)[0], /cert/);
  assert.deepEqual(at(14), []);
  assert.equal(problemsFor({ ...healthy, cert: null }).length, 1);
});

test('unreachable host is a problem, not a crash', async () => {
  const r = await checkUrl('https://localhost:1', { timeoutMs: 2000 });
  assert.equal(r.health.status, null);
  assert.ok(r.problems.length > 0);
});

test('untrusted cert is a problem', async () => {
  const s = await serve({ status: 200, body: '{"ok":true}' });
  try {
    const r = await checkUrl(s.url, {});
    assert.equal(r.cert, null);
    assert.match(r.problems.join(), /cert/);
  } finally { await s.close(); }
});

test('bad usage exits 2', () => {
  for (const args of [[], ['http://localhost'], ['https://localhost/api'], ['https://localhost?x=1'], ['--counts']]) {
    assert.equal(spawnSync(process.execPath, [script, ...args]).status, 2, args.join(' '));
  }
});

test('CLI exit codes follow problems', async () => {
  const s = await serve({ status: 200, body: '{"ok":true}' });
  try {
    const run = await cli([s.url], { OPS_CHECK_CA: join(fixtures, 'cert.pem') });
    assert.equal(run.status, 0);
    assert.deepEqual(JSON.parse(run.stdout).problems, []);
  } finally { await s.close(); }
});

const PASTE = 'migration|30|f\nuser|1|t|5|2|7|1|1|9\nuser|2|f|0|0|0|0|1|0\nglobal|sessions|3\nglobal|account_tokens|0\nglobal|push_subscriptions|1\n';

test('counts parses the documented format', () => {
  const want = {
    ok: true, migration: { version: 30, dirty: false }, users: 2, verifiedUsers: 1,
    totals: { daily_entries: 5, thought_types: 2, thoughts: 7, wishlist_items: 1, app_settings: 2, journal_versions: 9, sessions: 3, account_tokens: 0, push_subscriptions: 1 },
  };
  assert.deepEqual(checkCounts(PASTE), want);
  assert.deepEqual(checkCounts(PASTE.replace(/\n/g, '\r\n')), want);
});

test('counts rejects a stray line and never echoes it', () => {
  const text = `${PASTE}owner@example.com\ndaybook=#\n`;
  assert.deepEqual(checkCounts(text), { ok: false, badLines: 2 });
  const file = join(mkdtempSync(join(tmpdir(), 'ops-check-')), 'paste.txt');
  writeFileSync(file, text);
  const run = spawnSync(process.execPath, [script, '--counts', file], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.ok(!run.stdout.includes('example.com') && !run.stderr.includes('example.com'));
});

test('counts rejects an empty paste and a missing migration line', () => {
  assert.equal(checkCounts('').ok, false);
  assert.equal(checkCounts(PASTE.replace(/^migration.*\n/, '')).ok, false);
});

// Review fixes: every try counts, and no response shape can hang the check.
test('a connection dropped mid-body is a problem, not a hang', async () => {
  const s = await serve((req, res) => { res.writeHead(200, { 'content-length': '100' }); res.write('{"ok"'); setTimeout(() => req.socket.destroy(), 20); });
  try {
    const r = await checkUrl(s.url, { ca, timeoutMs: 3000 });
    assert.equal(r.health.ok, false);
    assert.ok(r.problems.length > 0);
  } finally { await s.close(); }
});

test('a later failing try is a problem, not hidden behind try 1', async () => {
  let n = 0;
  const s = await serve((req, res) => { n++; res.writeHead(n === 2 ? 503 : 200); res.end(n === 2 ? '{"ok":false}' : '{"ok":true}'); });
  try {
    const r = await checkUrl(s.url, { ca });
    assert.deepEqual(r.health, { status: 503, ok: false });
    assert.match(r.problems.join(), /health/);
  } finally { await s.close(); }
});

test('a trickling body hits the overall deadline', async () => {
  const s = await serve((req, res) => { res.writeHead(200); const t = setInterval(() => res.write(' '), 100); res.on('close', () => clearInterval(t)); });
  try {
    const started = Date.now();
    const r = await checkUrl(s.url, { ca, timeoutMs: 800 });
    assert.ok(Date.now() - started < 3000, 'settled near the deadline');
    assert.equal(r.health.ok, false);
    assert.match(r.problems.join(), /TIMEOUT/);
  } finally { await s.close(); }
});

test('counts rejects a paste missing a global line', () => {
  assert.equal(checkCounts(PASTE.replace(/^global\|sessions.*\n/m, '')).ok, false);
  assert.equal(checkCounts(`${PASTE}global|sessions|3\n`).ok, false);
});
