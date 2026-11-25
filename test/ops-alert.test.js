import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/ops-alert.sh', import.meta.url));
const fwd = (p) => p.replaceAll('\\', '/');

// On Windows only Git Bash works (the bash.exe Node finds first is WSL's).
const findBash = () => {
  if (process.platform === 'win32') {
    const gitRoot = path.resolve(fwd(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim()), '../../..');
    return ['C:\\Program Files\\Git\\bin\\bash.exe', path.join(gitRoot, 'bin', 'bash.exe')].find((p) => existsSync(p));
  }
  return spawnSync('bash', ['--version']).error ? undefined : 'bash';
};
const bash = findBash();
const skip = bash ? false : 'bash not found';

const errorLine = '{"level":"ERROR","msg":"storage secret-msg-text","code":"23505"}';
const nearLine = '{"level":"WARN","msg":"email sending near daily limit","count":90}';
const testSecret = 'TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA';
const certEnd = (days) => {
  const d = new Date(Date.now() + days * 86400000 + 3600000);
  const mon = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const t = d.toISOString().slice(11, 19);
  return `${mon} ${String(d.getUTCDate()).padStart(2)} ${t} ${d.getUTCFullYear()} GMT`;
};

const stubs = {
  docker: `case "$*" in
  *--since*) cat "$FIX_WINDOW";;
  *Config.Env*) cat "$FIX_ENV";;
  *RestartCount*) cat "$FIX_RESTART";;
  *"ps "*) echo c1;;
esac
exit "\${DOCKER_EXIT:-0}"`,
  df: `echo 'Filesystem 1024-blocks Used Available Capacity Mounted on'
echo "/dev/sda1 100 40 60 \${DISK}% /"`,
  curl: 'echo "$*" >> "$CURL_LOG"',
  openssl: 'echo "notAfter=$CERT_END"',
};

function run({ window = '', env = 'PATH=/usr/bin\n', restart = `0 ${new Date().toISOString()}\n`, disk = 40, dockerExit = 0, origin = 'https://daybook.example.test', cert = 60 } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ops-alert-'));
  try {
    mkdirSync(path.join(dir, 'stubs'));
    mkdirSync(path.join(dir, 'scripts'));
    mkdirSync(path.join(dir, 'deploy'));
    copyFileSync(script, path.join(dir, 'scripts', 'ops-alert.sh'));
    for (const [name, body] of Object.entries(stubs)) writeFileSync(path.join(dir, 'stubs', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 }); // Linux runs a stub only when it is executable
    writeFileSync(path.join(dir, 'window'), window);
    writeFileSync(path.join(dir, 'env'), env);
    writeFileSync(path.join(dir, 'restart'), restart);
    writeFileSync(path.join(dir, 'deploy', '.env'), origin ? `DAYBOOK_ORIGIN=${origin}\n` : 'OTHER=1\n');
    const d = fwd(dir);
    const r = spawnSync(bash, ['-c', 'export PATH="$PWD/stubs:$PATH"; bash "$0"', `${d}/scripts/ops-alert.sh`], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        DAYBOOK_ALERT_PING_URL: 'https://hc.example.test/abc',
        DAYBOOK_BACKUP_MAX_DISK_PCT: '85',
        FIX_WINDOW: `${d}/window`,
        FIX_ENV: `${d}/env`,
        FIX_RESTART: `${d}/restart`,
        CURL_LOG: `${d}/curl.log`,
        DISK: String(disk),
        DOCKER_EXIT: String(dockerExit),
        CERT_END: certEnd(cert),
      },
    });
    const curl = existsSync(path.join(dir, 'curl.log')) ? spawnSync(bash, ['-c', `cat "${d}/curl.log"`], { encoding: 'utf8' }).stdout.trim().split('\n') : [];
    for (const line of r.stdout.trim().split('\n')) assert.match(line, /^(errors|near_limit|test_keys|disk_pct|logs|cert_days|cert|restarted)=/);
    assert.ok(!r.stdout.includes('secret-msg-text'));
    assert.ok(!r.stdout.includes('1x000'));
    assert.equal(curl.length, 1, r.stderr);
    return { out: r.stdout, last: curl[0].split(' ').pop() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ok = 'https://hc.example.test/abc';
const fail = `${ok}/fail`;

test('AC-12 clean run pings the plain URL', { skip }, () => {
  const r = run();
  assert.equal(r.last, ok);
  for (const line of ['errors=0', 'near_limit=0', 'test_keys=0', 'disk_pct=40', 'restarted=0']) assert.ok(r.out.split('\n').includes(line), line);
  assert.match(r.out, /^cert_days=\d+$/m);
});

test('AC-12 an ERROR line in the window fails', { skip }, () => {
  const r = run({ window: `${errorLine}\n` });
  assert.equal(r.last, fail);
  assert.match(r.out, /^errors=1$/m);
});

test('AC-12 the near-limit warning fails', { skip }, () => {
  const r = run({ window: `${nearLine}\n` });
  assert.equal(r.last, fail);
  assert.match(r.out, /^near_limit=1$/m);
});

test('AC-12 a Turnstile test secret in the api env fails without printing it', { skip }, () => {
  const r = run({ env: `PATH=/usr/bin\n${testSecret}\n` });
  assert.equal(r.last, fail);
  assert.match(r.out, /^test_keys=1$/m);
});

test('AC-12 a full disk fails', { skip }, () => {
  const r = run({ disk: 90 });
  assert.equal(r.last, fail);
  assert.match(r.out, /^disk_pct=90$/m);
});

test('AC-12 unreadable logs fail', { skip }, () => {
  const r = run({ dockerExit: 1 });
  assert.equal(r.last, fail);
  assert.match(r.out, /^logs=unreadable$/m);
});

test('AC-12 a recent restart fails and a recent start without restarts passes', { skip }, () => {
  const recent = new Date().toISOString();
  const bad = run({ restart: `1 ${recent}\n` });
  assert.equal(bad.last, fail);
  assert.match(bad.out, /^restarted=1$/m);
  assert.equal(run({ restart: `0 ${recent}\n` }).last, ok);
  assert.equal(run({ restart: `3 ${new Date(Date.now() - 3600000).toISOString()}\n` }).last, ok);
});

test('AC-12 a certificate near expiry or an unreadable origin fails', { skip }, () => {
  const soon = run({ cert: 5 });
  assert.equal(soon.last, fail);
  assert.match(soon.out, /^cert_days=[3-5]$/m);
  const none = run({ origin: '' });
  assert.equal(none.last, fail);
  assert.match(none.out, /^cert=unknown$/m);
});
