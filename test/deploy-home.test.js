import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/deploy-home.sh', import.meta.url));
const fwd = (p) => p.replaceAll('\\', '/');
const lf = (s) => s.replaceAll('\r\n', '\n');

const findBash = () => {
  if (process.platform === 'win32') {
    const gitRoot = path.resolve(fwd(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim()), '../../..');
    return ['C:\\Program Files\\Git\\bin\\bash.exe', path.join(gitRoot, 'bin', 'bash.exe')].find((p) => existsSync(p));
  }
  return spawnSync('bash', ['--version']).error ? undefined : 'bash';
};
const bash = findBash();
const skip = bash ? false : 'bash not found';

const PING = 'https://hc.example.test/deploy';
const SECRET = 'pg-secret-value-1234';

const stubs = {
  docker: `echo "docker $*" >> "$CALLS"
case "$*" in
  *" build "*) exit "\${BUILD_EXIT:-0}" ;;
  "run "*) exit "\${OPSCHECK_EXIT:-0}" ;;
  "image ls"*) printf 'n5\\nn4\\nn3\\nold2\\nold1\\n' ;;
esac
exit 0`,
  curl: `case "$*" in
  */api/health*) if [ -n "\${HEALTH_FAIL:-}" ]; then exit 22; fi; echo '{"ok":true}' ;;
  *) echo "ping $*" >> "$CALLS" ;;
esac`,
  date: `if [ "$1" = +%H ]; then echo "\${HOUR:-12}"; else exec /usr/bin/date "$@"; fi`,
  sleep: 'exit 0',
};

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function setup(change) {
  const dir = mkdtempSync(path.join(tmpdir(), 'deploy-home-'));
  const origin = path.join(dir, 'origin.git');
  const work = path.join(dir, 'work');
  git(dir, 'init', '-q', '--bare', origin);
  git(dir, 'init', '-q', work);
  const put = (p, body, mode = 0o644) => {
    mkdirSync(path.dirname(path.join(work, p)), { recursive: true });
    writeFileSync(path.join(work, p), body, { mode });
  };
  put('.gitattributes', '*.sh text eol=lf\n');
  put('.gitignore', 'data/\ndeploy/.env\n');
  mkdirSync(path.join(work, 'scripts'), { recursive: true });
  copyFileSync(script, path.join(work, 'scripts', 'deploy-home.sh'));
  put('scripts/backup-postgres.sh', 'echo "backup" >> "$CALLS"\nexit "${BACKUP_EXIT:-0}"\n', 0o755);
  put('apps/api/db/migrations/000001_a.up.sql', 'SELECT 1;\n');
  put('deploy/compose.yaml', 'services: {}\n');
  put('README.md', 'a\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-qm', 'a');
  const a = git(work, 'rev-parse', 'HEAD');
  if (change === 'docs') put('README.md', 'b\n');
  if (change === 'migration') put('apps/api/db/migrations/000002_b.up.sql', 'SELECT 2;\n');
  if (change === 'deploy') put('deploy/compose.yaml', 'services: {x: {}}\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-qm', 'b');
  const b = git(work, 'rev-parse', 'HEAD');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', '-q', 'origin', `${b}:refs/heads/release/home`);
  git(work, 'checkout', '-q', '--detach', a);
  put('deploy/.env', `DAYBOOK_ORIGIN=https://box.example.ts.net\nPOSTGRES_PASSWORD=${SECRET}\nDAYBOOK_VERSION=${a.slice(0, 12)}\n`, 0o600);
  mkdirSync(path.join(work, 'data', 'deploy'), { recursive: true });
  writeFileSync(path.join(work, 'data', 'deploy', 'current'), `${a}\n`);
  mkdirSync(path.join(dir, 'stubs'));
  for (const [name, body] of Object.entries(stubs)) writeFileSync(path.join(dir, 'stubs', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  return { dir, work, a, b };
}

function run(ctx, args, env = {}) {
  const calls = path.join(ctx.dir, 'calls');
  rmSync(calls, { force: true });
  const r = spawnSync(bash, ['-c', `export PATH="${fwd(ctx.dir)}/stubs:$PATH"; bash scripts/deploy-home.sh "$@"`, 'x', ...args], {
    cwd: ctx.work,
    encoding: 'utf8',
    env: { ...process.env, DAYBOOK_DEPLOY_PING_URL: PING, CALLS: fwd(calls), ...env },
  });
  assert.ok(!r.stdout.includes(SECRET) && !r.stderr.includes(SECRET), 'never prints deploy/.env');
  assert.ok(!r.stdout.includes(PING) && !r.stderr.includes(PING), 'never prints the ping URL');
  const read = (p) => (existsSync(path.join(ctx.work, p)) ? lf(readFileSync(path.join(ctx.work, p), 'utf8')) : '');
  return {
    status: r.status,
    out: r.stdout,
    calls: existsSync(calls) ? lf(readFileSync(calls, 'utf8')).trim().split('\n') : [],
    head: git(ctx.work, 'rev-parse', 'HEAD'),
    version: read('deploy/.env').match(/^DAYBOOK_VERSION=(.*)$/m)?.[1],
    current: read('data/deploy/current').trim(),
    log: read('data/deploy/deploy.log').trim().split('\n').pop() ?? '',
    held: read('data/deploy/held').trim(),
    failed: read('data/deploy/failed').trim(),
  };
}

const DC = 'docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml';

function withRepo(change, fn) {
  const ctx = setup(change);
  try {
    fn(ctx);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}

test('a release without migrations deploys, records the sha and pings', { skip }, () => withRepo('docs', (ctx) => {
  const r = run(ctx, ['--poll']);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.head, ctx.b);
  assert.equal(r.current, ctx.b);
  assert.equal(r.version, ctx.b.slice(0, 12));
  assert.match(r.log, new RegExp(`OK ${ctx.b}$`));
  assert.equal(r.calls[0], 'backup');
  assert.ok(r.calls.includes(`docker ${DC.slice(7)} build --pull`), r.calls.join('\n'));
  assert.ok(r.calls.includes(`docker ${DC.slice(7)} up -d`));
  assert.ok(!r.calls.some((c) => c.includes('force-recreate')));
  assert.ok(r.calls.some((c) => c.startsWith('docker run --rm --network host') && c.endsWith('/s/ops-check.mjs https://box.example.ts.net')));
  assert.deepEqual(r.calls.filter((c) => c.startsWith('docker image rm')), ['docker image rm daybook-api:old2', 'docker image rm daybook-api:old1', 'docker image rm daybook-web:old2', 'docker image rm daybook-web:old1']);
  const pings = r.calls.filter((c) => c.startsWith('ping'));
  assert.equal(pings.length, 1);
  assert.ok(pings[0].endsWith(` ${PING}`));
  if (process.platform !== 'win32') assert.equal(statSync(path.join(ctx.work, 'deploy', '.env')).mode & 0o777, 0o600);
  const again = run(ctx, ['--poll']);
  assert.deepEqual(again.calls, []);
}));

test('a release that changes deploy/ recreates the proxy', { skip }, () => withRepo('deploy', (ctx) => {
  const r = run(ctx, ['--poll']);
  assert.equal(r.status, 0);
  assert.ok(r.calls.includes(`docker ${DC.slice(7)} up -d --no-deps --force-recreate proxy`));
}));

test('a release with a migration is held until the owner allows it', { skip }, () => withRepo('migration', (ctx) => {
  const r = run(ctx, ['--poll']);
  assert.equal(r.status, 0);
  assert.equal(r.head, ctx.a);
  assert.equal(r.version, ctx.a.slice(0, 12));
  assert.equal(r.current, ctx.a);
  assert.equal(r.held, ctx.b);
  assert.match(r.log, new RegExp(`HELD migrations=1 ${ctx.b}$`));
  assert.deepEqual(r.calls, [`ping -fsS -m 10 --retry 3 --data-raw held migrations=1 ${PING}/fail`]);
  assert.deepEqual(run(ctx, ['--poll']).calls, []);
  const manual = run(ctx, [ctx.b]);
  assert.equal(manual.head, ctx.a);
  const allowed = run(ctx, ['--allow-migrations', ctx.b]);
  assert.equal(allowed.status, 0, allowed.out);
  assert.equal(allowed.current, ctx.b);
  assert.equal(allowed.held, '');
}));

test('a failed health check rolls back and is not retried by the timer', { skip }, () => withRepo('docs', (ctx) => {
  const r = run(ctx, ['--poll'], { HEALTH_FAIL: '1' });
  assert.equal(r.status, 1);
  assert.equal(r.head, ctx.a);
  assert.equal(r.version, ctx.a.slice(0, 12));
  assert.equal(r.current, ctx.a);
  assert.equal(r.failed, ctx.b);
  assert.match(r.log, new RegExp(`FAILED health rolled-back ${ctx.b}$`));
  const proxy = r.calls.lastIndexOf(`docker ${DC.slice(7)} up -d --no-deps --force-recreate proxy`);
  assert.ok(proxy > 0 && r.calls.indexOf(`docker ${DC.slice(7)} up -d --no-build`) > proxy, r.calls.join('\n'));
  assert.ok(r.calls.at(-1).endsWith(`${PING}/fail`));
  assert.deepEqual(run(ctx, ['--poll']).calls, []);
}));

test('a migration release allowed by hand is never rolled back automatically', { skip }, () => withRepo('migration', (ctx) => {
  const r = run(ctx, ['--allow-migrations', ctx.b], { HEALTH_FAIL: '1' });
  assert.equal(r.status, 1);
  assert.equal(r.head, ctx.b);
  assert.match(r.log, /FAILED health needs-owner/);
  assert.ok(!r.calls.some((c) => c.includes('--no-build')));
}));

test('a failed build restores the checkout and starts nothing', { skip }, () => withRepo('docs', (ctx) => {
  const r = run(ctx, ['--poll'], { BUILD_EXIT: '1' });
  assert.equal(r.status, 1);
  assert.equal(r.head, ctx.a);
  assert.equal(r.version, ctx.a.slice(0, 12));
  assert.match(r.log, /FAILED build restored/);
  assert.ok(!r.calls.some((c) => / up /.test(c)));
}));

test('a failed backup changes nothing', { skip }, () => withRepo('docs', (ctx) => {
  const r = run(ctx, ['--poll'], { BACKUP_EXIT: '1' });
  assert.equal(r.status, 1);
  assert.equal(r.head, ctx.a);
  assert.match(r.log, /FAILED backup unchanged/);
  assert.ok(!r.calls.some((c) => c.startsWith('docker')));
}));

test('a dirty tree, a running deploy and quiet hours stop the timer', { skip }, () => withRepo('docs', (ctx) => {
  const lock = path.join(ctx.work, 'data', 'deploy', 'lock');
  mkdirSync(lock);
  writeFileSync(path.join(lock, 'pid'), String(process.pid));
  assert.deepEqual(run(ctx, ['--poll']).calls, []);
  rmSync(lock, { recursive: true });
  assert.deepEqual(run(ctx, ['--poll'], { HOUR: '23' }).calls, []);
  assert.deepEqual(run(ctx, ['--poll'], { HOUR: '07' }).calls, []);
  writeFileSync(path.join(ctx.work, 'README.md'), 'dirty\n');
  const r = run(ctx, ['--poll']);
  assert.equal(r.status, 1);
  assert.match(r.log, /FAILED dirty-tree unchanged/);
  assert.equal(r.head, ctx.a);
}));

test('arguments are a full sha or --poll', { skip }, () => withRepo('docs', (ctx) => {
  for (const args of [[], ['main'], [ctx.b.slice(0, 12)], ['--allow-migrations'], ['--poll', 'x']]) assert.equal(run(ctx, args).status, 2, args.join(' '));
}));
