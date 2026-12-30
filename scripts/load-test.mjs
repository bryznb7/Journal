#!/usr/bin/env node
import { randomBytes } from 'node:crypto';

const CONTRACT = '1';
const USAGE = 'usage: node scripts/load-test.mjs --api <http url> --mailpit <url> --origin <url> [--web <url>] [--rate 50] [--minutes 10] [--p95-ms 1500]';
const usage = () => { console.error(USAGE); process.exit(2); };

const opts = { rate: '50', minutes: '10', 'p95-ms': '1500' };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i].replace(/^--/, '');
  if (!['api', 'web', 'mailpit', 'origin', 'rate', 'minutes', 'p95-ms'].includes(key) || argv[i + 1] === undefined) usage();
  opts[key] = argv[i + 1];
}
const { api, web, mailpit, origin } = opts;
const rate = Number(opts.rate);
const minutes = Number(opts.minutes);
const p95Limit = Number(opts['p95-ms']);
if (!api || !mailpit || !origin || !(rate > 0) || !(minutes > 0) || !(p95Limit > 0)) usage();
try {
  if (new URL(api).protocol === 'https:') usage();
  new URL(mailpit); new URL(origin); if (web) new URL(web);
} catch { usage(); }

const run = Date.now().toString(36);
const begin = Date.now();
const durationMs = minutes * 60000;
const deadline = begin + durationMs;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const taipeiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());

const statuses = {};
const durations = [];
let misses = 0;
let registers = 0;
let verified = 0;
let healthFails = 0;

async function timed(url, init, expected) {
  const start = performance.now();
  let status = 'error';
  let headers;
  try {
    const res = await fetch(url, { ...init, headers: { ...init?.headers, 'x-nowment-contract': CONTRACT } });
    await res.arrayBuffer();
    status = res.status;
    headers = res.headers;
  } catch {}
  durations.push(performance.now() - start);
  statuses[status] = (statuses[status] ?? 0) + 1;
  if (!expected.includes(status)) misses++;
  return { status, headers };
}

async function mailToken(email) {
  const until = Date.now() + 30000;
  while (Date.now() < until) {
    try {
      const search = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
      const id = search.messages?.[0]?.ID;
      if (id) {
        const { Text } = await (await fetch(`${mailpit}/api/v1/message/${encodeURIComponent(id)}`)).json();
        return decodeURIComponent(/#token=([^\s]+)/.exec(Text)[1]);
      }
    } catch {}
    await sleep(250);
  }
  return null;
}

const sealed = (bytes) => `e1.${randomBytes(28 + bytes).toString('base64url')}`;

async function user(i) {
  await sleep(begin + (i * 60000) / rate - Date.now());
  const ip = `10.77.${Math.floor(i / 250)}.${(i % 250) + 1}`;
  const email = `load-${run}-${i}@loadtest.invalid`;
  const password = randomBytes(32).toString('base64url');
  const json = { 'Content-Type': 'application/json', Origin: origin, 'X-Real-IP': ip };
  registers++;
  const reg = await timed(`${api}/api/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ name: `Load User ${i}`, email, password, ageConfirmed: true, botCheckToken: 'XXXX.DUMMY.TOKEN.XXXX' }) }, [202]);
  if (reg.status !== 202) return;
  const token = await mailToken(email);
  if (!token) { misses++; return; }
  const ver = await timed(`${api}/api/auth/verify`, { method: 'POST', headers: json, body: JSON.stringify({ token, password }) }, [200]);
  const cookie = ver.headers?.getSetCookie().find((c) => c.startsWith('nowment_session='))?.split(';')[0];
  if (ver.status !== 200 || !cookie) { if (ver.status === 200) misses++; return; }
  const setup = await timed(`${api}/api/encryption/setup`, { method: 'POST', headers: { ...json, Cookie: cookie }, body: JSON.stringify({ currentPassword: password, password: sealed(32), recovery: sealed(32), types: [] }) }, [204]);
  if (setup.status !== 204) return;
  verified++;
  const auth = { 'X-Real-IP': ip, Cookie: cookie };
  for (let n = 0; ; n++) {
    const day = taipeiToday();
    await timed(`${api}/api/journal/${day}`, { method: 'PUT', headers: { ...json, Cookie: cookie }, body: JSON.stringify({ content: sealed(12 + String(n).length), excerpt: sealed(12 + String(n).length), words: 3 }) }, [200, 204]);
    await timed(`${api}/api/journal/${day}`, { headers: auth }, [200]);
    await timed(`${api}/api/dashboard?month=${day.slice(0, 7)}`, { headers: auth }, [200]);
    if (web) await timed(`${web}/journal`, { headers: { Cookie: cookie } }, [200]);
    if (Date.now() + 60000 >= deadline) break;
    await sleep(60000);
  }
}

async function health() {
  try {
    if ((await fetch(`${api}/api/health`, { headers: { 'X-Real-IP': '10.78.0.1' } })).status !== 200) healthFails++;
  } catch { healthFails++; }
}

const users = [];
for (let i = 0; (i * 60000) / rate < durationMs; i++) users.push(user(i));
await health();
const beat = setInterval(health, 10000);
await Promise.all(users);
clearInterval(beat);

durations.sort((a, b) => a - b);
const pct = (p) => (durations.length ? Math.round(durations[Math.ceil((p / 100) * durations.length) - 1]) : 0);
const p95Ms = pct(95);
console.log(JSON.stringify({ registers, verified, requests: durations.length, statuses, healthFails, p50Ms: pct(50), p95Ms }));
const has5xx = Object.keys(statuses).some((s) => Number(s) >= 500);
if (has5xx || healthFails > 0 || misses > 0 || verified < registers || p95Ms > p95Limit) process.exitCode = 1;
