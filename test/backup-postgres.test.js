import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/backup-postgres.sh', import.meta.url));
const fwd = (p) => p.replaceAll('\\', '/');

const findBash = () => {
  if (process.platform === 'win32') {
    const gitRoot = path.resolve(fwd(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim()), '../../..');
    return ['C:\\Program Files\\Git\\bin\\bash.exe', path.join(gitRoot, 'bin', 'bash.exe')].find((p) => existsSync(p));
  }
  return spawnSync('bash', ['--version']).error ? undefined : 'bash';
};
const bash = findBash();
const skip = bash ? false : 'bash not found';

const stubs = {
  docker: `case "$*" in
  *pg_dump*) echo dump-bytes ;;
  *tar*) [ "\${TAR_EXIT:-0}" = 0 ] && echo media-bytes; exit "\${TAR_EXIT:-0}" ;;
  *psql*) while IFS= read -r line; do
      case $line in
        *pg_export_snapshot*) echo 00000003-00000002-1 ;;
        '\\echo __end__') echo 'migration|9|f'; echo 'user|1'; echo __end__ ;;
        '\\q') exit 0 ;;
      esac
    done ;;
esac`,
  restic: 'echo "$*" >> "$RESTIC_LOG"; exit "${RESTIC_EXIT:-0}"',
  curl: 'echo "$*" >> "$CURL_LOG"',
  df: `echo 'Filesystem 1024-blocks Used Available Capacity Mounted on'
echo '/dev/sda1 100 40 60 40% /'`,
};

const ping = 'https://hc.example.test/backup';
const aged = ['daybook-20200101-000000.dump', 'daybook-20200101-000000.dump.counts', 'nowment-20200102-000000.dump', 'nowment-20200102-000000.dump.counts'];
const kept = ['daybook-20200103-000000.dump', 'nowment-20200103-000000.dump'];
const other = 'before-upgrade.dump';

function run({ repo = 'b2:bucket:daybook', resticExit = 0, tarExit = 0, names = { NOWMENT_BACKUP_PING_URL: ping } } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'backup-postgres-'));
  try {
    for (const d of ['stubs', 'scripts', 'data/backups']) mkdirSync(path.join(dir, d), { recursive: true });
    copyFileSync(script, path.join(dir, 'scripts', 'backup-postgres.sh'));
    writeFileSync(path.join(dir, 'scripts', 'db-counts.sql'), 'SELECT 1;\n');
    for (const [name, body] of Object.entries(stubs)) writeFileSync(path.join(dir, 'stubs', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    for (const name of [...aged, ...kept, other]) writeFileSync(path.join(dir, 'data', 'backups', name), 'old');
    const month = new Date(Date.now() - 30 * 86400000);
    for (const name of [...aged, other]) utimesSync(path.join(dir, 'data', 'backups', name), month, month);
    const d = fwd(dir);
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NOWMENT|DAYBOOK)_/.test(name))),
      ...names,
      RESTIC_REPOSITORY: repo,
      RESTIC_EXIT: String(resticExit),
      TAR_EXIT: String(tarExit),
      RESTIC_LOG: `${d}/restic.log`,
      CURL_LOG: `${d}/curl.log`,
    };
    if (repo === null) delete env.RESTIC_REPOSITORY;
    const r = spawnSync(bash, ['-c', 'export PATH="$PWD/stubs:$PATH"; bash "$0"', `${d}/scripts/backup-postgres.sh`], { cwd: dir, encoding: 'utf8', env });
    const read = (p) => (existsSync(path.join(dir, p)) ? readFileSync(path.join(dir, p), 'utf8').trim().split(/\r?\n/) : []);
    return { status: r.status, stderr: r.stderr, media: read('data/backups/media.tar'), partial: existsSync(path.join(dir, 'data', 'backups', 'media.tar.partial')), log: read('data/backups/backup.log'), curl: read('curl.log'), restic: read('restic.log'), files: readdirSync(path.join(dir, 'data', 'backups')) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('AC-11 a good run copies, prunes the aged dumps of both names, logs OK last and pings', { skip }, () => {
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.log.at(-1), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ OK nowment-\d{8}-\d{6}\.dump [0-9a-f]{64}$/);
  assert.equal(r.restic.length, 2);
  assert.match(r.restic[0], /^backup .*\.dump .*\.dump\.counts data\/backups\/media\.tar$/);
  assert.deepEqual(r.media, ['media-bytes']);
  const dump = r.log.at(-1).split(' ')[2];
  assert.deepEqual(r.files.sort(), [...kept, other, dump, `${dump}.counts`, 'backup.log', 'media.tar'].sort());
  assert.equal(r.curl.length, 1);
  assert.ok(r.curl[0].endsWith(` ${ping}`), r.curl[0]);
});

test('AC-11 without RESTIC_REPOSITORY it logs FAILED, pings /fail and exits 1', { skip }, () => {
  const r = run({ repo: null });
  assert.equal(r.status, 1);
  assert.match(r.log.at(-1), / FAILED config$/);
  assert.deepEqual(r.curl.map((l) => l.split(' ').pop()), [`${ping}/fail`]);
  for (const name of aged) assert.ok(r.files.includes(name), name);
});

test('the backup settings come from the new names first, then the old ones, and a blank one counts as not set', { skip }, () => {
  const old = { DAYBOOK_BACKUP_PING_URL: 'https://hc.example.test/old', DAYBOOK_BACKUP_KEEP_DAYS: '40', DAYBOOK_BACKUP_MAX_DISK_PCT: '85' };
  const both = { ...old, NOWMENT_BACKUP_PING_URL: ping, NOWMENT_BACKUP_KEEP_DAYS: '7', NOWMENT_BACKUP_MAX_DISK_PCT: '30' };
  const blank = Object.fromEntries(Object.keys(both).filter((name) => name.startsWith('NOWMENT_')).map((name) => [name, '']));
  for (const names of [old, { ...old, ...blank }]) {
    const r = run({ names });
    assert.equal(r.status, 0, r.stderr);
    for (const name of aged) assert.ok(r.files.includes(name), name);
    assert.deepEqual(r.curl.map((l) => l.split(' ').pop()), ['https://hc.example.test/old']);
  }
  const r = run({ names: both });
  assert.equal(r.status, 1);
  assert.match(r.log.at(-1), / FAILED disk over 30% \(40%\)$/);
  for (const name of aged) assert.ok(!r.files.includes(name), name);
  assert.deepEqual(r.curl.map((l) => l.split(' ').pop()), [`${ping}/fail`]);
});

test('a blank old ping URL still gets its backup copied', { skip }, () => {
  const r = run({ names: { DAYBOOK_BACKUP_PING_URL: '' } });
  assert.equal(r.restic.length, 2);
  assert.ok(r.log.some((l) => l.includes(' OK ')));
});

test('without a ping URL under either name nothing is copied and the log says so', { skip }, () => {
  const r = run({ names: {} });
  assert.equal(r.status, 1);
  assert.match(r.log.at(-1), / FAILED config$/);
  assert.match(r.stderr, /set NOWMENT_BACKUP_PING_URL/);
  assert.equal(r.restic.length, 0);
  assert.deepEqual(r.curl, []);
});

test('AC-11 a failed restic copy keeps the aged dump', { skip }, () => {
  const r = run({ resticExit: 1 });
  assert.equal(r.status, 1);
  assert.match(r.log.at(-1), / FAILED restic$/);
  assert.ok(!r.log.some((l) => l.includes(' OK ')));
  assert.deepEqual(r.curl.map((l) => l.split(' ').pop()), [`${ping}/fail`]);
  for (const name of aged) assert.ok(r.files.includes(name), name);
});

test('a failed media copy logs FAILED media, leaves no partial file and keeps the aged dump', { skip }, () => {
  const r = run({ tarExit: 1 });
  assert.equal(r.status, 1);
  assert.match(r.log.at(-1), / FAILED media$/);
  assert.equal(r.restic.length, 0);
  assert.ok(!r.partial);
  for (const name of aged) assert.ok(r.files.includes(name), name);
});
