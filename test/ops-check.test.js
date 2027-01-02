import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkCounts, checkUrl, checkUsage, problemsFor } from '../scripts/ops-check.mjs';

const root = join(import.meta.dirname, '..');
const script = join(root, 'scripts', 'ops-check.mjs');
const fixtures = join(import.meta.dirname, 'fixtures', 'ops-check');
const ca = readFileSync(join(fixtures, 'cert.pem'));

const CSP = "default-src 'self'";
const PAGE_CSP = "default-src 'self'; script-src 'self' 'nonce-abc' https://challenges.cloudflare.com";

async function serve(health) {
  const server = createServer({ key: readFileSync(join(fixtures, 'key.pem')), cert: ca }, (req, res) => {
    if (typeof health === 'function') return health(req, res);
    if (req.method === 'GET' && req.url === '/api/health') {
      res.writeHead(health.status, { 'content-type': 'application/json', ...(health.csp === null ? {} : { 'content-security-policy': CSP }) });
      res.end(health.body);
    } else if (req.method === 'GET' && req.url === '/') {
      const page = health.page === undefined ? PAGE_CSP : health.page;
      res.writeHead(200, { 'content-type': 'text/html', ...(page === null ? {} : { 'content-security-policy': page }) });
      res.end('<!doctype html>');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `https://localhost:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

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

test('a healthy server without a CSP header is a problem', async () => {
  const s = await serve({ status: 200, body: '{"ok":true}', csp: null });
  try {
    const r = await checkUrl(s.url, { ca });
    assert.equal(r.health.ok, true);
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0], /content-security-policy/i);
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
  for (const args of [[], ['http://localhost'], ['https://localhost/api'], ['https://localhost?x=1'], ['--counts'], ['--usage']]) {
    assert.equal(spawnSync(process.execPath, [script, ...args]).status, 2, args.join(' '));
  }
});

test('CLI exit codes follow problems', async () => {
  const s = await serve({ status: 200, body: '{"ok":true}' });
  try {
    const run = await cli([s.url], { NODE_EXTRA_CA_CERTS: join(fixtures, 'cert.pem') });
    assert.equal(run.status, 0);
    assert.deepEqual(JSON.parse(run.stdout).problems, []);
  } finally { await s.close(); }
});

test('CLI rejects a certificate outside the trusted roots', async () => {
  const s = await serve({ status: 200, body: '{"ok":true}' });
  try {
    const run = await cli([s.url], { NODE_EXTRA_CA_CERTS: '' });
    assert.equal(run.status, 1);
    assert.match(JSON.parse(run.stdout).problems.join(), /cert: not verified/);
  } finally { await s.close(); }
});

const PASTE = 'migration|30|f\nuser|1|t|5|2|7|1|1|9\nuser|2|f|0|0|0|0|1|0\nglobal|sessions|3\nglobal|account_tokens|0\nglobal|push_subscriptions|1\nglobal|media|4\n';

test('counts parses the documented format', () => {
  const want = {
    ok: true, migration: { version: 30, dirty: false }, users: 2, verifiedUsers: 1,
    totals: { daily_entries: 5, thought_types: 2, thoughts: 7, wishlist_items: 1, app_settings: 2, journal_versions: 9, sessions: 3, account_tokens: 0, push_subscriptions: 1, media: 4 },
  };
  assert.deepEqual(checkCounts(PASTE), want);
  assert.deepEqual(checkCounts(PASTE.replace(/\n/g, '\r\n')), want);
});

test('counts rejects a stray line and never echoes it', () => {
  const text = `${PASTE}owner@example.com\nnowment=#\n`;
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

test('counts accepts exactly the global lines db-counts.sql prints', () => {
  const globals = [...readFileSync(new URL('../scripts/db-counts.sql', import.meta.url), 'utf8').matchAll(/^SELECT 'global', '(\w+)'/gm)].map((m) => m[1]);
  assert.ok(globals.length > 0);
  const paste = `migration|30|f\nuser|1|t|0|0|0|0|0|0\n${globals.map((g) => `global|${g}|1\n`).join('')}`;
  const result = checkCounts(paste);
  assert.equal(result.ok, true);
  for (const g of globals) assert.equal(result.totals[g], 1);
});

test('counts rejects a paste missing a global line', () => {
  assert.equal(checkCounts(PASTE.replace(/^global\|sessions.*\n/m, '')).ok, false);
  assert.equal(checkCounts(`${PASTE}global|sessions|3\n`).ok, false);
});

test('usage parses the documented format', () => {
  const want = { ok: true, days: 2, first: '2026-11-16', last: '2026-11-17', created: 9, verifiedLast: 6, wroteLast: 3 };
  assert.deepEqual(checkUsage('usage|2026-11-16|5|3|2\nusage|2026-11-17|4|6|3\n'), want);
  assert.deepEqual(checkUsage('usage|2026-11-17|4|6|3\r\n\r\nusage|2026-11-16|5|3|2'), want);
});

test('usage rejects a stray line and never echoes it', () => {
  const text = 'user|1|t|0|0|0|0|0|0';
  assert.deepEqual(checkUsage(text), { ok: false, badLines: 1 });
  const file = join(mkdtempSync(join(tmpdir(), 'ops-check-')), 'usage.txt');
  writeFileSync(file, text);
  const run = spawnSync(process.execPath, [script, '--usage', file], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.ok(!run.stdout.includes('user|1') && !run.stderr.includes('user|1'));
});

test('usage rejects duplicate days and empty input', () => {
  assert.deepEqual(checkUsage('usage|2026-11-16|5|3|2\nusage|2026-11-16|1|3|1\n'), { ok: false, duplicateDays: 1 });
  assert.deepEqual(checkUsage(''), { ok: false });
});

test('usage-counts.sql prints only aggregates', () => {
  const sql = readFileSync(join(root, 'scripts', 'usage-counts.sql'), 'utf8').replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\bemail\b(?!_verified_at)/);
  assert.ok(!sql.includes('u.id') && !sql.includes('user|'));
  for (const want of ['BEGIN READ ONLY', "SET LOCAL TIME ZONE 'Asia/Taipei'", ":'day'", '\\if :{?day}', "'usage|'"]) assert.ok(sql.includes(want), want);
  assert.deepEqual(sql.match(/'\w+\|/g), ["'usage|"]);
});

test('the landing page CSP must carry a nonce or script hashes, and no unsafe-inline', async () => {
  const cases = [
    [undefined, 'ok'],
    ["default-src 'self'; script-src 'self' 'sha256-abc=' https://challenges.cloudflare.com", 'ok'],
    ["default-src 'self'; script-src 'self' 'sha256-abc=' 'unsafe-inline' https://challenges.cloudflare.com", 'unsafe-inline'],
    ["default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com", 'unsafe-inline'],
    ["default-src 'self'; script-src 'self' https://challenges.cloudflare.com", 'no-nonce'],
    [null, 'missing'],
  ];
  for (const [page, want] of cases) {
    const s = await serve({ status: 200, body: '{"ok":true}', page });
    try {
      const r = await checkUrl(s.url, { ca });
      assert.equal(r.pageCsp, want, String(page));
      if (want === 'ok') assert.deepEqual(r.problems, []);
      else assert.equal(r.problems.length, 1, String(page));
      if (want === 'unsafe-inline' || want === 'no-nonce') assert.match(r.problems[0], /script-src/);
    } finally { await s.close(); }
  }
});
