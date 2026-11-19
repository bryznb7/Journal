#!/usr/bin/env node
// Sign-up and journal load test for the Daybook api (and optionally web). Node built-ins and global fetch only.
// NEVER run it against production: it creates real accounts, sends mail and writes journal entries.
// It needs a stack with Cloudflare's Turnstile test keys (the dummy bot-check token) and a Mailpit to read the
// verification links. Use only the throwaway project daybook-1d-load and the three commands below
// (~/daybook-load.env holds DAYBOOK_VERSION and the Cloudflare test pair, nothing else):
//   docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/daybook-load.env up -d --no-build
//   docker run --rm --network daybook-1d-load_default -v "$PWD/scripts:/s:ro" node:24-alpine node /s/load-test.mjs --api http://api:8080 --web http://web:3000 --mailpit http://mailpit:8025 --origin http://127.0.0.1:4318
//   docker compose -p daybook-1d-load -f deploy/compose.yaml -f deploy/compose.load.yaml --env-file ~/daybook-load.env down -v
// Prints {registers,verified,requests,statuses,healthFails,p50Ms,p95Ms}. Exit 0 means no 5xx, no failed health check, no unexpected status,
// every registered user verified and p95 within --p95-ms; 1 means a failed check; 2 means bad arguments.
import { randomBytes } from 'node:crypto';

const CONTRACT = '0'; // keep equal to API_CONTRACT in apps/web/lib/api.ts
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

// Records the duration and status of an api or web request; a status outside `expected` is a miss.
async function timed(url, init, expected) {
  const start = performance.now();
  let status = 'error';
  let headers;
  try {
    const res = await fetch(url, { ...init, headers: { ...init?.headers, 'x-daybook-contract': CONTRACT } });
    await res.arrayBuffer();
    status = res.status;
    headers = res.headers;
  } catch { /* counted as an error status below */ }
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
    } catch { /* Mailpit not ready or message not parsable yet: keep polling */ }
    await sleep(250);
  }
  return null;
}

async function user(i) {
  await sleep(begin + (i * 60000) / rate - Date.now());
  const ip = `10.77.${Math.floor(i / 250)}.${(i % 250) + 1}`;
  const email = `load-${run}-${i}@loadtest.invalid`;
  const password = randomBytes(15).toString('base64url');
  const json = { 'Content-Type': 'application/json', Origin: origin, 'X-Real-IP': ip };
  registers++;
  const reg = await timed(`${api}/api/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ name: `Load User ${i}`, email, password, ageConfirmed: true, botCheckToken: 'XXXX.DUMMY.TOKEN.XXXX' }) }, [202]);
  if (reg.status !== 202) return;
  const token = await mailToken(email);
  if (!token) { misses++; return; }
  const ver = await timed(`${api}/api/auth/verify`, { method: 'POST', headers: json, body: JSON.stringify({ token, password }) }, [200]);
  const cookie = ver.headers?.getSetCookie().find((c) => c.startsWith('daybook_session='))?.split(';')[0];
  if (ver.status !== 200 || !cookie) { if (ver.status === 200) misses++; return; }
  verified++;
  const auth = { 'X-Real-IP': ip, Cookie: cookie };
  for (let n = 0; ; n++) {
    const day = taipeiToday();
    await timed(`${api}/api/journal/${day}`, { method: 'PUT', headers: { ...json, Cookie: cookie }, body: JSON.stringify({ content: `load ${i} ${n}` }) }, [200, 204]);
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
