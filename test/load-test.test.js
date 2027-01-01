import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/load-test.mjs', import.meta.url));
const origin = 'http://127.0.0.1:4318';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());

async function serve(handler) {
  const reqs = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      reqs.push({ method: req.method, url: req.url, headers: req.headers, body, at: Date.now() });
      handler(req, res, body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { reqs, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}

const send = (res, status, body = {}, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

async function stack({ register = 202, verify = 'ok', journal = 200, health = 200, delay = 0 } = {}) {
  const users = new Map();
  const api = await serve((req, res, body) => {
    if (delay) return setTimeout(() => respond(req, res, body), delay);
    respond(req, res, body);
  });
  const respond = (req, res, body) => {
    if (req.url === '/api/health') return send(res, health);
    if (req.url === '/api/auth/register') {
      const input = JSON.parse(body);
      users.set(input.email, { n: users.size, password: input.password });
      return send(res, register);
    }
    if (req.url === '/api/auth/verify') {
      const input = JSON.parse(body);
      const user = [...users.values()].find((u) => `ab+cd${u.n}` === input.token);
      const good = verify === 'ok' && Object.keys(input).join() === 'token,password' && user && user.password === input.password;
      return good ? send(res, 200, { id: '1' }, { 'set-cookie': `nowment_session=s${user.n}; Path=/; HttpOnly` }) : send(res, 401);
    }
    if (req.method === 'PUT' && req.url.startsWith('/api/journal/')) return send(res, journal);
    if (req.method === 'POST' && req.url === '/api/encryption/setup') return send(res, 204);
    return send(res, 200);
  };
  const mailpit = await serve((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/v1/search') {
      const email = u.searchParams.get('query').replace(/^to:/, '');
      return send(res, 200, { messages: users.has(email) ? [{ ID: email }] : [] });
    }
    const email = decodeURIComponent(u.pathname.replace('/api/v1/message/', ''));
    return send(res, 200, { Text: `Verify: http://x/verify-email#token=ab%2Bcd${users.get(email).n}` });
  });
  const web = await serve((req, res) => send(res, 200));
  const close = () => Promise.all([api.close(), mailpit.close(), web.close()]);
  return { api, mailpit, web, close };
}

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

const load = (s, extra = []) => run(['--api', s.api.url, '--web', s.web.url, '--mailpit', s.mailpit.url, '--origin', origin, '--rate', '120', '--minutes', '0.05', ...extra]);

test('load test drives register, verify and journal traffic through the fakes', async () => {
  const s = await stack();
  try {
    const r = await load(s);
    assert.equal(r.code, 0, r.stderr + r.stdout);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(out), ['registers', 'verified', 'requests', 'statuses', 'healthFails', 'p50Ms', 'p95Ms']);
    assert.ok(out.registers >= 2);
    assert.equal(out.verified, out.registers);
    assert.equal(out.healthFails, 0);

    const registers = s.api.reqs.filter((q) => q.url === '/api/auth/register');
    assert.equal(registers.length, out.registers);
    const passwords = new Map();
    for (const q of registers) {
      const body = JSON.parse(q.body);
      assert.equal(q.headers.origin, origin);
      assert.equal(q.headers['content-type'], 'application/json');
      assert.deepEqual(Object.keys(body), ['name', 'email', 'password', 'ageConfirmed', 'botCheckToken']);
      assert.equal(body.botCheckToken, 'XXXX.DUMMY.TOKEN.XXXX');
      assert.match(body.email, /^load-[0-9a-z]+-\d+@loadtest\.invalid$/);
      passwords.set(body.email, body.password);
    }
    assert.equal(new Set(registers.map((q) => q.headers['x-real-ip'])).size, registers.length);
    for (let i = 1; i < registers.length; i++) assert.ok(registers[i].at - registers[i - 1].at >= 300, `register ${i} gap`);

    const verifies = s.api.reqs.filter((q) => q.url === '/api/auth/verify');
    assert.equal(verifies.length, out.registers);
    for (const q of verifies) {
      const body = JSON.parse(q.body);
      assert.deepEqual(Object.keys(body), ['token', 'password']);
      assert.match(body.token, /^ab\+cd\d+$/);
      assert.ok([...passwords.values()].includes(body.password));
    }

    const setups = s.api.reqs.filter((q) => q.url === '/api/encryption/setup');
    assert.equal(setups.length, out.registers);
    for (const q of setups) {
      const body = JSON.parse(q.body);
      assert.deepEqual(Object.keys(body), ['currentPassword', 'password', 'recovery', 'types']);
      assert.ok([...passwords.values()].includes(body.currentPassword));
      assert.match(body.password, /^e1\.[A-Za-z0-9_-]{80}$/);
      assert.match(body.recovery, /^e1\.[A-Za-z0-9_-]{80}$/);
      assert.equal(q.headers['x-nowment-contract'], '1');
    }
    for (const password of passwords.values()) assert.match(password, /^[A-Za-z0-9_-]{43}$/);

    const put = s.api.reqs.filter((q) => q.method === 'PUT' && q.url === `/api/journal/${today()}`);
    assert.ok(put.length >= 1);
    for (const q of put) {
      const body = JSON.parse(q.body);
      assert.deepEqual(Object.keys(body), ['content', 'excerpt', 'words']);
      assert.match(body.content, /^e1\.[A-Za-z0-9_-]{38,}$/);
      assert.match(q.headers.cookie, /nowment_session=s\d+/);
      assert.equal(q.headers.origin, origin);
      assert.equal(q.headers['content-type'], 'application/json');
      assert.ok(q.headers['x-real-ip']);
    }
    assert.ok(s.api.reqs.some((q) => q.method === 'GET' && q.url === `/api/journal/${today()}` && q.headers.cookie));
    assert.ok(s.api.reqs.some((q) => q.method === 'GET' && q.url === `/api/dashboard?month=${today().slice(0, 7)}` && /nowment_session=/.test(q.headers.cookie)));
    assert.equal(s.api.reqs.filter((q) => q.url === '/api/health').length, 1);
    const pages = s.web.reqs.filter((q) => q.url === '/journal');
    assert.ok(pages.length >= 1);
    assert.match(pages[0].headers.cookie, /nowment_session=/);
    assert.ok(!s.api.reqs.some((q) => q.url.includes('/api/auth/sign-in')));
  } finally {
    await s.close();
  }
});

for (const [name, opts, check] of [
  ['a journal 500', { journal: 500 }, () => {}],
  ['a verify that always answers 401', { verify: 'never' }, (out) => assert.equal(out.verified, 0)],
  ['a register 403', { register: 403 }, () => {}],
  ['a failing health check', { health: 503 }, (out) => assert.ok(out.healthFails >= 1)],
]) {
  test(`load test exits 1 on ${name}`, async () => {
    const s = await stack(opts);
    try {
      const r = await load(s, ['--minutes', '0.01']);
      assert.equal(r.code, 1, r.stderr);
      check(JSON.parse(r.stdout));
    } finally {
      await s.close();
    }
  });
}

test('load test exits 2 before any request on https or a missing option', async () => {
  const s = await stack();
  try {
    const bad = [
      ['--api', 'https://x', '--mailpit', s.mailpit.url, '--origin', origin, '--web', s.web.url],
      ['--mailpit', s.mailpit.url, '--origin', origin],
      ['--api', s.api.url, '--origin', origin],
      ['--api', s.api.url, '--mailpit', s.mailpit.url],
    ];
    for (const args of bad) {
      const r = await run(args);
      assert.equal(r.code, 2, args.join(' '));
      assert.match(r.stderr, /usage/i);
    }
    assert.equal(s.api.reqs.length + s.mailpit.reqs.length + s.web.reqs.length, 0);
  } finally {
    await s.close();
  }
});

const constant = (path, pattern) => {
  const value = pattern.exec(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'))?.[1];
  assert.ok(value !== undefined, `${path} has no line matching ${pattern}`);
  return value;
};
const webContract = () => constant('../apps/web/lib/api.ts', /^export const API_CONTRACT = ([0-9]+);\s*$/m);

test('minWebContract in the API equals API_CONTRACT in the web client', () => {
  assert.equal(constant('../apps/api/internal/httpapi/handler.go', /^const minWebContract = ([0-9]+)\s*$/m), webContract());
});

test('AC-18 every journal PUT carries the web API contract', async () => {
  const contract = webContract();
  const s = await stack();
  try {
    const r = await load(s, ['--minutes', '0.01']);
    assert.equal(r.code, 0, r.stderr + r.stdout);
    const put = s.api.reqs.filter((q) => q.method === 'PUT' && q.url.startsWith('/api/journal/'));
    assert.ok(put.length >= 1);
    for (const q of put) assert.equal(q.headers['x-nowment-contract'], contract);
  } finally {
    await s.close();
  }
});

test('AC-18 p95 over the limit exits 1; a generous limit exits 0; a zero limit exits 2', async () => {
  const s = await stack({ delay: 20 });
  try {
    const slow = await load(s, ['--p95-ms', '1', '--minutes', '0.01']);
    assert.equal(slow.code, 1, slow.stderr + slow.stdout);
    assert.ok(JSON.parse(slow.stdout).p95Ms > 1);
    const ok = await load(s, ['--p95-ms', '10000', '--minutes', '0.01']);
    assert.equal(ok.code, 0, ok.stderr + ok.stdout);
    assert.equal((await load(s, ['--p95-ms', '0'])).code, 2);
  } finally {
    await s.close();
  }
});
