import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = (name) => fileURLToPath(new URL(`../scripts/${name}`, import.meta.url));
const windows = process.platform === 'win32';
const shell = windows ? 'powershell.exe' : 'pwsh';
const skip = spawnSync(shell, ['-NoProfile', '-Command', 'exit 0']).status === 0 ? false : `${shell} not found`;

const stamp = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().replace(/[-:.Z]/g, '').replace('T', '-');
const dumpName = (daysAgo) => `nowment-${stamp(daysAgo)}.dump`;

const stub = `
import { appendFileSync, cpSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const [tool, ...args] = process.argv.slice(2);
const fail = (process.env.STUB_FAIL ?? '').split(',');
appendFileSync(process.env.STUB_LOG, tool + ' ' + args.join(' ') + '\\n');
const stop = (name) => { if (fail.includes(name)) { console.error('stub failure: ' + name); process.exit(1); } };
const after = (flag) => args[args.indexOf(flag) + 1];
if (tool === 'docker') {
  if (args[0] === 'ps') { stop('ps'); console.log(process.env.STUB_CONTAINERS); }
  if (args[0] === 'inspect') { stop('inspect'); if (fail.includes('slow')) await new Promise((resolve) => setTimeout(resolve, 5000)); console.log(process.env.STUB_RUNNING ?? 'true'); }
  if (args[0] === 'exec' && args.join(' ').includes('pg_dump')) stop('dump');
  if (args[0] === 'exec' && args.join(' ').includes('FROM media')) console.log(fail.includes('lost-media') ? '5' : '2');
  if (args[0] === 'cp') {
    const [, from, to] = args;
    if (from.endsWith(':/data/media')) {
      mkdirSync(path.join(to, '7'), { recursive: true });
      writeFileSync(path.join(to, '7', 'photo'), 'photo-ciphertext');
      stop('media');
      writeFileSync(path.join(to, '7', 'photo.thumb'), 'thumb');
      mkdirSync(path.join(to, '8'));
      writeFileSync(path.join(to, '8', 'audio'), 'audio-ciphertext');
    } else writeFileSync(to, 'dump-bytes');
  }
}
if (tool === 'restic') {
  const repo = after('-r');
  const command = args[0];
  stop(command);
  if (command === 'init') { mkdirSync(repo, { recursive: true }); writeFileSync(path.join(repo, 'config'), readFileSync(after('--password-file'))); }
  const snapshot = path.join(repo, 'snapshot');
  if (command === 'backup') {
    mkdirSync(snapshot);
    for (const item of readdirSync('.').filter((name) => args.includes(name))) cpSync(item, path.join(snapshot, item), { recursive: true });
    console.log(JSON.stringify({ message_type: 'status' }));
    console.log(JSON.stringify({ message_type: 'summary', snapshot_id: 'abc123' }));
  }
  if (command === 'restore') {
    const name = after('--include').replace(/^\\//, '');
    mkdirSync(after('--target'), { recursive: true });
    writeFileSync(path.join(after('--target'), name), fail.includes('restored-bytes') ? 'dump-bytez' : readFileSync(path.join(snapshot, name)));
  }
  if (command === 'ls') {
    console.log(JSON.stringify({ message_type: 'snapshot', id: 'abc123' }));
    for (const entry of readdirSync(snapshot, { recursive: true, withFileTypes: true })) {
      const full = path.join(entry.parentPath, entry.name);
      if (fail.includes('missing-photo') && entry.name === 'photo') continue;
      const node = { message_type: 'node', type: entry.isDirectory() ? 'dir' : 'file', path: '/' + path.relative(snapshot, full).replaceAll('\\\\', '/') };
      if (entry.isFile()) node.size = statSync(full).size;
      console.log(JSON.stringify(node));
    }
  }
}
`;

function stack(t, { setUp = true } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'backup-windows-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const at = (...parts) => path.join(dir, ...parts);
  for (const d of ['stubs', 'app/scripts', 'app/data/backups', 'cloud', 'config', 'appdata']) mkdirSync(at(d), { recursive: true });
  copyFileSync(source('backup-postgres.ps1'), at('app/scripts/backup-postgres.ps1'));
  writeFileSync(at('stubs/stub.mjs'), stub);
  for (const tool of ['docker', 'restic']) {
    if (windows) writeFileSync(at(`stubs/${tool}.cmd`), `@"${process.execPath}" "%~dp0stub.mjs" ${tool} %*\r\n`);
    else writeFileSync(at(`stubs/${tool}`), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/stub.mjs" ${tool} "$@"\n`, { mode: 0o755 });
  }
  if (setUp) {
    writeFileSync(at('config/restic-password'), 'made-up-password');
    mkdirSync(at('cloud/restic'));
    writeFileSync(at('cloud/restic/config'), 'made-up-password');
  }
  const files = (...parts) => (existsSync(at(...parts)) ? readdirSync(at(...parts)).sort() : []);
  const lines = (...parts) => (existsSync(at(...parts)) ? readFileSync(at(...parts), 'utf8').trim().split(/\r?\n/) : []);
  const logLines = () => { try { return lines('app/data/backups/backup.log'); } catch { return []; } };
  const run = ({ fail = '', running = 'true', containers = 'nowment-self-db-1', args = [], destination = at('cloud') } = {}) =>
    new Promise((resolve, reject) => {
      const env = { ...process.env, STUB_LOG: at('stub.log'), STUB_FAIL: fail, STUB_RUNNING: running, STUB_CONTAINERS: containers, LOCALAPPDATA: at('appdata') };
      const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
      env[key] = `${at('stubs')}${path.delimiter}${env[key]}`;
      const child = spawn(shell, ['-NoProfile', ...(windows ? ['-ExecutionPolicy', 'Bypass'] : []), '-File', at('app/scripts/backup-postgres.ps1'), '-Destination', destination, '-ConfigDir', at('config'), ...args], { env });
      let output = '';
      child.stdout.on('data', (chunk) => { output += chunk; });
      child.stderr.on('data', (chunk) => { output += chunk; });
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, output, calls: lines('stub.log'), log: logLines() }));
    });
  return { at, files, run };
}

const seedOldCopies = (s) => {
  const names = { expired: dumpName(9), recent: dumpName(6), before: 'daybook-20200101-000000000.dump', manual: 'nowment-before-upgrade.dump' };
  for (const name of Object.values(names)) writeFileSync(s.at('app/data/backups', name), 'old');
  writeFileSync(s.at('cloud', names.before), 'old');
  return names;
};

describe('scripts/backup-postgres.ps1', { concurrency: Math.min(8, availableParallelism()) }, () => {
  test('a good run backs up the dump and every media file, encrypts both, then removes expired copies', { skip }, async (t) => {
    const s = stack(t);
    const old = seedOldCopies(s);
    const r = await s.run();
    assert.equal(r.status, 0, r.output);
    assert.match(r.log.at(-1), /^\S+ OK nowment-\d{8}-\d{9}\.dump [0-9A-F]{64} media=3$/);
    const fresh = r.log.at(-1).split(' ')[2];
    assert.deepEqual(s.files('app/data/backups/media'), ['7', '8']);
    assert.equal(readFileSync(s.at('app/data/backups/media/7/photo'), 'utf8'), 'photo-ciphertext');
    assert.equal(readFileSync(s.at('cloud/restic/snapshot', fresh), 'utf8'), 'dump-bytes');
    assert.equal(readFileSync(s.at('cloud/restic/snapshot/media/8/audio'), 'utf8'), 'audio-ciphertext');
    assert.deepEqual(s.files('cloud'), [old.before, 'restic'], 'nothing readable is added to the second folder and the old copy stays');
    assert.deepEqual(s.files('app/data/backups'), [old.before, old.recent, fresh, old.manual, 'backup.log', 'media'].sort());
    assert.ok(!r.output.includes('made-up-password'));
  });

  test('the retention numbers are the ones the public pages take from the server script', { skip }, async (t) => {
    const server = readFileSync(source('backup-postgres.sh'), 'utf8');
    const [, daily, weekly] = server.match(/--keep-daily (\d+) --keep-weekly (\d+)/);
    const keep = Number(server.match(/BACKUP_KEEP_DAYS:-(\d+)/)[1]);
    const s = stack(t);
    const [gone, kept] = [dumpName(keep + 1.01), dumpName(keep + 0.9)];
    for (const name of [gone, kept]) writeFileSync(s.at('app/data/backups', name), 'old');
    const r = await s.run();
    assert.equal(r.status, 0, r.output);
    const forget = r.calls.findIndex((line) => line.startsWith('restic forget'));
    assert.match(r.calls[forget], new RegExp(`--keep-within-daily ${daily}d --keep-within-weekly ${Number(weekly) * 7}d --prune`));
    assert.ok(forget > r.calls.findIndex((line) => line.startsWith('restic check') && line.includes('--read-data')));
    assert.ok(!s.files('app/data/backups').includes(gone));
    assert.ok(s.files('app/data/backups').includes(kept));
  });

  for (const [fail, message] of [
    ['dump', /pg_dump failed/],
    ['media', /photo and audio/],
    ['backup', /encrypted copy failed/],
    ['check', /failed its check/],
    ['restored-bytes', /restored dump does not match/],
    ['missing-photo', /photo and audio files in the encrypted copy/],
  ]) {
    test(`a run that fails at ${fail} deletes nothing and says so`, { skip }, async (t) => {
      const s = stack(t);
      const old = seedOldCopies(s);
      mkdirSync(s.at('app/data/backups/media/7'), { recursive: true });
      writeFileSync(s.at('app/data/backups/media/7/earlier'), 'earlier');
      const r = await s.run({ fail });
      assert.notEqual(r.status, 0);
      assert.match(r.log.at(-1), / FAILED /);
      assert.match(r.log.at(-1), message);
      assert.ok(!r.calls.some((line) => line.startsWith('restic forget')));
      for (const name of Object.values(old)) assert.ok(s.files('app/data/backups').includes(name), name);
      assert.ok(!s.files('app/data/backups').some((name) => name.includes('partial')));
      if (fail === 'media') assert.deepEqual(s.files('app/data/backups/media/7'), ['earlier']);
    });
  }

  test('an expired local dump stays when the encrypted store cannot remove its own', { skip }, async (t) => {
    const s = stack(t);
    const old = seedOldCopies(s);
    const r = await s.run({ fail: 'forget' });
    assert.notEqual(r.status, 0);
    assert.match(r.log.at(-1), /expired encrypted copies/);
    assert.ok(s.files('app/data/backups').includes(old.expired));
  });

  test('a missing encrypted store fails the run instead of starting an empty one, and still leaves local copies', { skip }, async (t) => {
    const s = stack(t, { setUp: false });
    const r = await s.run();
    assert.notEqual(r.status, 0);
    assert.match(r.log.at(-1), /Run scripts\\backup-postgres\.ps1 once with -Setup\./);
    assert.deepEqual(s.files('cloud'), []);
    assert.equal(s.files('app/data/backups').filter((name) => name.endsWith('.dump')).length, 1);
    assert.deepEqual(s.files('app/data/backups/media'), ['7', '8']);
  });

  test('-Setup creates the password and the store once, and never prints the password', { skip }, async (t) => {
    const s = stack(t, { setUp: false });
    const first = await s.run({ args: ['-Setup'] });
    assert.equal(first.status, 0, first.output);
    const password = readFileSync(s.at('config/restic-password'), 'utf8');
    assert.match(password, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(readFileSync(s.at('cloud/restic/config'), 'utf8'), password);
    assert.ok(!first.output.includes(password));
    const second = await s.run({ args: ['-Setup'] });
    assert.equal(second.status, 0, second.output);
    assert.equal(readFileSync(s.at('config/restic-password'), 'utf8'), password);
    assert.equal(second.calls.filter((line) => line.startsWith('restic init')).length, 1);
  });

  test('-Setup refuses to invent a password for a store that already exists', { skip }, async (t) => {
    const s = stack(t);
    rmSync(s.at('config/restic-password'));
    const r = await s.run({ args: ['-Setup'] });
    assert.notEqual(r.status, 0);
    assert.match(r.output.replace(/\s+/g, ' '), /password manager/);
    assert.deepEqual(s.files('config'), []);
  });

  test('a stopped database is started for the backup and stopped again', { skip }, async (t) => {
    const s = stack(t);
    const r = await s.run({ running: 'false', args: ['-Project', 'other'] });
    assert.equal(r.status, 0, r.output);
    assert.ok(r.calls.includes('docker start other-db-1'));
    assert.ok(r.calls.includes('docker stop other-db-1'));
    assert.ok(!r.calls.some((line) => /(daybook|nowment)-self/.test(line)));
  });

  for (const [name, containers, project] of [
    ['the new stack, once it exists', 'daybook-self-db-1\nnowment-self-db-1', 'nowment-self'],
    ['the old stack, while only that one exists', 'daybook-self-db-1\ndaybook-self-api-1', 'daybook-self'],
    ['the new stack, when neither exists', 'other-db-1', 'nowment-self'],
  ]) {
    test(`without -Project a run backs up ${name}`, { skip }, async (t) => {
      const s = stack(t);
      const r = await s.run({ containers });
      assert.equal(r.status, 0, r.output);
      const used = new Set(r.calls.flatMap((line) => [...line.matchAll(/(\S+)-(?:db|api)-1/g)].map((m) => m[1])));
      assert.deepEqual([...used], [project]);
    });
  }

  test('a Docker that lists no containers fails the run instead of choosing a stack', { skip }, async (t) => {
    const s = stack(t);
    const r = await s.run({ fail: 'ps' });
    assert.notEqual(r.status, 0);
    assert.match(r.log.at(-1), /FAILED .*did not list its containers/);
  });

  test('a destination inside the repository is refused', { skip }, async (t) => {
    const s = stack(t);
    cpSync(s.at('cloud'), s.at('app/cloud'), { recursive: true });
    const r = await s.run({ destination: s.at('app/cloud') });
    assert.notEqual(r.status, 0);
    assert.match(r.log.at(-1), /outside the repository/);
  });

  test('the alert address is pinged on success and on failure', { skip }, async (t) => {
    const s = stack(t);
    const seen = [];
    const server = createServer((request, response) => { seen.push(request.url); response.end('ok'); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    writeFileSync(s.at('config/ping-url'), `http://127.0.0.1:${server.address().port}/made-up-id\n`);
    assert.equal((await s.run()).status, 0);
    rmSync(s.at('cloud/restic/snapshot'), { recursive: true });
    assert.notEqual((await s.run({ fail: 'check' })).status, 0);
    assert.deepEqual(seen, ['/made-up-id', '/made-up-id/fail']);
  });

  test('what a killed run left behind is removed, because it is not encrypted', { skip }, async (t) => {
    const s = stack(t);
    const left = `${dumpName(1)}.partial`;
    writeFileSync(s.at('app/data/backups', left), 'half a dump');
    mkdirSync(s.at('app/data/backups/verify.partial'));
    const r = await s.run({ fail: 'dump' });
    assert.notEqual(r.status, 0);
    assert.deepEqual(s.files('app/data/backups'), ['backup.log']);
    const clean = r.calls.findIndex((line) => line.includes('rm -f /tmp/nowment-*.dump'));
    assert.ok(clean >= 0 && clean < r.calls.findIndex((line) => line.includes('pg_dump')));
  });

  test('fewer files than the database lists fails after the copy is made and expires nothing', { skip }, async (t) => {
    const s = stack(t);
    const old = seedOldCopies(s);
    const r = await s.run({ fail: 'lost-media' });
    assert.notEqual(r.status, 0);
    assert.match(r.log.at(-1), /FAILED .*2 photo and audio files, but the database lists 5/);
    assert.ok(existsSync(s.at('cloud/restic/snapshot')));
    assert.ok(!r.calls.some((line) => line.startsWith('restic forget')));
    assert.ok(s.files('app/data/backups').includes(old.expired));
  });

  test('a local photo that is open keeps the earlier media copy whole', { skip: skip || (windows ? false : 'open files block a rename only on Windows') }, async (t) => {
    const s = stack(t);
    mkdirSync(s.at('app/data/backups/media/7'), { recursive: true });
    for (const name of ['earlier', 'other']) writeFileSync(s.at('app/data/backups/media/7', name), name);
    const holder = spawn(shell, ['-NoProfile', '-Command', `$file = [IO.File]::Open('${s.at('app/data/backups/media/7/other')}', 'Open', 'Read', 'Read'); 'open'; Start-Sleep 60`]);
    await new Promise((resolve) => holder.stdout.once('data', resolve));
    const r = await s.run();
    holder.kill();
    await new Promise((resolve) => holder.once('close', resolve));
    assert.notEqual(r.status, 0);
    assert.deepEqual(s.files('app/data/backups/media/7'), ['earlier', 'other']);
  });

  test('the failure ping goes out even when the log cannot be written', { skip }, async (t) => {
    const s = stack(t);
    const seen = [];
    const server = createServer((request, response) => { seen.push(request.url); response.end('ok'); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    writeFileSync(s.at('config/ping-url'), `http://127.0.0.1:${server.address().port}/made-up-id\n`);
    mkdirSync(s.at('app/data/backups/backup.log'));
    assert.notEqual((await s.run({ fail: 'dump' })).status, 0);
    assert.deepEqual(seen, ['/made-up-id/fail']);
  });

  test('a second run stops while the first is still working, and leaves its files alone', { skip }, async (t) => {
    const s = stack(t);
    const first = s.run({ fail: 'slow' });
    for (let i = 0; i < 200 && !existsSync(s.at('stub.log')); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await s.run();
    assert.notEqual(second.status, 0);
    assert.match(second.log.at(-1), /FAILED another backup is still running/);
    const r = await first;
    assert.equal(r.status, 0, r.output);
    assert.ok(!s.files('app/data/backups').includes('backup.lock'));
  });
});
