#!/usr/bin/env node
// Operations' outside-in check of production: the public health endpoint, response time, the HTTPS certificate and
// the Content-Security-Policy headers. It sends no cookies or credentials and reads only the health response and the
// page's CSP header (one GET of `/`, body discarded).
// `--counts <file>` validates pasted scripts/db-counts.sql output and `--usage <file>` pasted scripts/usage-counts.sql
// output; both print totals only, never the pasted lines.
// Usage: node scripts/ops-check.mjs https://<host>   |   node scripts/ops-check.mjs --counts|--usage <file>
import { readFileSync } from 'node:fs';
import { request } from 'node:https';
import { pathToFileURL } from 'node:url';

export const LIMITS = { slowMs: 1500, certDays: 14, timeoutMs: 10000, tries: 3 };

// An https origin only: no path, query, fragment or credentials.
export function parseOrigin(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.pathname === '/' && !u.search && !u.hash && !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
}

function healthGet(origin, { ca, timeoutMs }) {
  return new Promise((resolve) => {
    const start = performance.now();
    let timedOut = false;
    // One deadline for the whole request, body included; a trickling or endless body cannot hold the check open.
    const timer = setTimeout(() => { timedOut = true; req.destroy(); }, timeoutMs);
    const done = (value) => { clearTimeout(timer); resolve(value); };
    // agent: false gives every try its own TLS handshake, so the certificate is always read and verified.
    const req = request(new URL('/api/health', origin), { method: 'GET', ca, agent: false, headers: { accept: 'application/json' } }, (res) => {
      const peer = res.socket.getPeerCertificate();
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { if (body.length < 1024) body += chunk; });
      const csp = Boolean(res.headers['content-security-policy']);
      res.on('end', () => done({ status: res.statusCode, body, ms: Math.round(performance.now() - start), peer, csp }));
      // A connection dropped mid-body never emits 'end'; settle instead of hanging.
      res.on('close', () => { if (!res.complete) done({ error: timedOut ? 'TIMEOUT' : 'ECONNRESET' }); });
    });
    req.on('error', (e) => done({ error: timedOut ? 'TIMEOUT' : e.code || e.message }));
    req.end();
  });
}

// One GET of the landing page that reads only its CSP header; the body is never read. Resolves the header or null.
function pageCspHeader(origin, { ca, timeoutMs }) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => req.destroy(), timeoutMs);
    const req = request(new URL('/', origin), { method: 'GET', ca, agent: false, headers: { accept: 'text/html' } }, (res) => {
      clearTimeout(timer);
      resolve(res.headers['content-security-policy'] || null);
      res.destroy();
    });
    // A failed request means no header was received, which is reported as missing.
    req.on('error', () => { clearTimeout(timer); resolve(null); });
    req.end();
  });
}

// ok, missing, no-nonce or unsafe-inline, judged on the policy's script-src directive.
export function pageCspStatus(header) {
  if (!header) return 'missing';
  const scriptSrc = header.split(';').map((d) => d.trim()).find((d) => /^script-src\s/i.test(d)) || '';
  if (scriptSrc.includes("'unsafe-inline'")) return 'unsafe-inline';
  return scriptSrc.includes("'nonce-") ? 'ok' : 'no-nonce';
}

const parsed = (t) => {
  if (t.error || t.status !== 200) return null;
  try { return JSON.parse(t.body); } catch { return null; }
};
const healthy = (t) => parsed(t)?.ok === true;

export async function checkUrl(url, { ca, timeoutMs = LIMITS.timeoutMs } = {}) {
  const origin = parseOrigin(url);
  if (!origin) throw new Error(`not an https origin: ${url}`);
  const tries = [];
  for (let i = 0; i < LIMITS.tries; i++) {
    const t = await healthGet(origin, { ca, timeoutMs });
    tries.push(t);
    if (t.error) break;
  }
  const first = tries[0];
  const result = { url: origin.origin, health: { status: null, ok: false }, mailNearLimit: false, latencyMs: null, cert: null, csp: null, pageCsp: null };
  if (first.error) {
    result.error = first.error;
  } else {
    // Every try must be healthy; a later failure or bad status is reported, not hidden behind try 1.
    const bad = tries.find((t) => !healthy(t));
    if (bad && bad.error) result.error = bad.error;
    result.health = { status: bad && !bad.error ? bad.status : first.status, ok: !bad };
    result.mailNearLimit = tries.some((t) => healthy(t) && parsed(t).mailNearLimit === true);
    // Caddy sets the CSP on every response, so its absence here means the proxy runs an old Caddyfile.
    result.csp = first.csp;
    const ms = tries.filter((t) => !t.error).map((t) => t.ms).sort((a, b) => a - b);
    result.latencyMs = { min: ms[0], median: ms[Math.floor(ms.length / 2)], max: ms.at(-1) };
    if (first.peer && first.peer.valid_to) {
      result.cert = {
        validTo: new Date(first.peer.valid_to).toISOString(),
        daysLeft: Math.floor((Date.parse(first.peer.valid_to) - Date.now()) / 86400000),
        issuer: (first.peer.issuer && (first.peer.issuer.CN || first.peer.issuer.O)) || 'unknown',
      };
    }
  }
  // An unreachable host has no page to check; pageCsp stays null.
  if (!first.error) result.pageCsp = pageCspStatus(await pageCspHeader(origin, { ca, timeoutMs }));
  result.problems = problemsFor(result);
  return result;
}

export function problemsFor(r) {
  const problems = [];
  if (!r.health.ok) {
    problems.push(r.health.status === null ? `health: unreachable (${r.error || 'no response'})`
      : r.error ? `health: a later try failed (${r.error})`
      : `health: status ${r.health.status}, not {"ok":true}`);
  }
  if (r.mailNearLimit) problems.push('mail: daily sending is near the provider limit; upgrade the email plan today');
  if (r.csp === false) problems.push('csp: no content-security-policy header; recreate the proxy (dc up -d --force-recreate proxy)');
  if (r.pageCsp === 'missing') problems.push('page csp: no content-security-policy header on /; the web nonce policy (proxy.ts) is not running');
  else if (r.pageCsp === 'no-nonce') problems.push('page csp: script-src on / has no nonce');
  else if (r.pageCsp === 'unsafe-inline') problems.push("page csp: script-src on / allows 'unsafe-inline'");
  if (r.latencyMs && r.latencyMs.median > LIMITS.slowMs) problems.push(`slow: median latency ${r.latencyMs.median} ms is over ${LIMITS.slowMs} ms`);
  if (!r.cert) problems.push(`cert: not verified${r.error ? ` (${r.error})` : ''}`);
  else if (r.cert.daysLeft < LIMITS.certDays) problems.push(`cert: expires in ${r.cert.daysLeft} days`);
  return problems;
}

// The documented output of scripts/db-counts.sql (psql -At); anything else is rejected unread.
const COUNT_LINE = [/^migration\|\d+\|[tf]$/, /^user\|\d+\|[tf](\|\d+){6}$/, /^global\|(sessions|account_tokens|push_subscriptions)\|\d+$/];
const USER_TABLES = ['daily_entries', 'thought_types', 'thoughts', 'wishlist_items', 'app_settings', 'journal_versions'];

export function checkCounts(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const badLines = lines.filter((l) => !COUNT_LINE.some((re) => re.test(l))).length;
  const migrations = lines.filter((l) => l.startsWith('migration|'));
  // A partial paste must not turn into zero totals: one migration line and each global line exactly once.
  const globalsOnce = ['sessions', 'account_tokens', 'push_subscriptions'].every((g) => lines.filter((l) => l.startsWith(`global|${g}|`)).length === 1);
  if (badLines || migrations.length !== 1 || !globalsOnce) return { ok: false, badLines };
  const [, version, dirty] = migrations[0].split('|');
  const totals = Object.fromEntries([...USER_TABLES, 'sessions', 'account_tokens', 'push_subscriptions'].map((t) => [t, 0]));
  let users = 0, verifiedUsers = 0;
  for (const line of lines) {
    const f = line.split('|');
    if (f[0] === 'user') {
      users++;
      if (f[2] === 't') verifiedUsers++;
      USER_TABLES.forEach((t, i) => { totals[t] += Number(f[3 + i]); });
    } else if (f[0] === 'global') {
      totals[f[1]] += Number(f[2]);
    }
  }
  return { ok: true, migration: { version: Number(version), dirty: dirty === 't' }, users, verifiedUsers, totals };
}

// The documented output of scripts/usage-counts.sql: usage|<Taipei day>|<created>|<verified>|<wrote>.
const USAGE_LINE = /^usage\|(\d{4}-\d{2}-\d{2})\|(\d+)\|(\d+)\|(\d+)$/;

export function checkUsage(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { ok: false };
  const rows = lines.map((l) => USAGE_LINE.exec(l));
  const badLines = rows.filter((m) => !m).length;
  if (badLines) return { ok: false, badLines };
  const duplicateDays = rows.length - new Set(rows.map((m) => m[1])).size;
  if (duplicateDays) return { ok: false, duplicateDays };
  rows.sort((a, b) => a[1].localeCompare(b[1]));
  const last = rows.at(-1);
  return {
    ok: true, days: rows.length, first: rows[0][1], last: last[1],
    created: rows.reduce((n, m) => n + Number(m[2]), 0), verifiedLast: Number(last[3]), wroteLast: Number(last[4]),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [arg, file] = process.argv.slice(2);
  const usage = (msg) => { console.error(msg); process.exit(2); };
  if (arg === '--counts' || arg === '--usage') {
    const sql = arg === '--counts' ? 'db-counts.sql' : 'usage-counts.sql';
    if (!file) usage(`usage: node scripts/ops-check.mjs ${arg} <file with pasted ${sql} output>`);
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { usage(`cannot read ${file}`); }
    const r = arg === '--counts' ? checkCounts(text) : checkUsage(text);
    console.log(JSON.stringify(r, null, 2));
    process.exitCode = r.ok ? 0 : 1;
  } else {
    if (!arg || !parseOrigin(arg)) usage('usage: node scripts/ops-check.mjs https://<host>   (an https origin, no path)');
    // shortcut: OPS_CHECK_CA replaces the system roots and exists for the local test server; never set it for production.
    const ca = process.env.OPS_CHECK_CA ? readFileSync(process.env.OPS_CHECK_CA) : undefined;
    const r = await checkUrl(arg, { ca });
    console.log(JSON.stringify(r, null, 2));
    process.exitCode = r.problems.length ? 1 : 0;
  }
}
