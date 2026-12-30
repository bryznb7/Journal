import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';
const shell = windows ? 'powershell.exe' : 'pwsh';
const skip = spawnSync(shell, ['-NoProfile', '-Command', 'exit 0']).status === 0 ? false : `${shell} not found`;

const PASSWORD = 'made-up-password';
const ROW = 'made-up-row-value';
const HASH = 'feedface';
const SETTINGS = [
  '# DAYBOOK_NOTE stays',
  'POSTGRES_DB=daybook',
  'POSTGRES_USER=daybook',
  `POSTGRES_PASSWORD=${PASSWORD}`,
  'DAYBOOK_PORT=14318',
  'SMTP_FROM_NAME=Caf\u00e9',
  'NOWMENT_NOTICE=',
  'DAYBOOK_NOTICE=old notice',
  'DAYBOOK_LEGAL_HOST=old host',
  'NOWMENT_LEGAL_HOST=new host',
  '',
].join('\r\n');

const stub = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
const args = process.platform === 'win32' ? [basename(process.argv[1]), ...process.argv.slice(2)] : process.argv.slice(2);
const line = args.join(' ');
const fail = process.env.STUB_FAIL ?? '';
const state = JSON.parse(readFileSync(process.env.STUB_STATE, 'utf8'));
const save = () => writeFileSync(process.env.STUB_STATE, JSON.stringify(state));
appendFileSync(process.env.STUB_LOG, 'docker ' + line + '\\n');
console.error('${ROW} ${PASSWORD}');
const stop = (name) => { if (fail.split(',').includes(name)) { console.log('${ROW} ${PASSWORD}'); process.exit(1); } };
const has = (text) => line.includes(text);
const add = (project, service, running) => { state.containers[project + '-' + service + '-1'] = { project, running }; };
const volume = (name) => { if (!state.volumes.includes(name)) state.volumes.push(name); };
if (args[0] === 'info') stop('info');
if (args[0] === 'ps') {
  const project = /com\\.docker\\.compose\\.project=(\\S+)/.exec(line)[1];
  for (const [name, c] of Object.entries(state.containers)) if (c.project === project && (c.running || args.includes('-a'))) console.log(name);
}
if (args[0] === 'volume') console.log(state.volumes.join('\\n'));
if (args[0] === 'stop' || args[0] === 'start') {
  stop(args[0]);
  for (const name of args.slice(1)) if (state.containers[name]) state.containers[name].running = args[0] === 'start';
}
if (args[0] === 'exec') {
  const old = /(\\S+)-(db|api)-1/.exec(line)[1] === process.env.STUB_OLD;
  if (has('schema_migrations')) console.log(process.env.STUB_MIGRATION ?? '21|f');
  if (has('du -sk')) console.log((fail === 'space' ? '900000000000' : '2048') + '\\t/x');
  if (has('df -Pk')) console.log('Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/sdf 1055762868 42449456 959609940 4% /x');
  if (has('pg_restore')) stop('restore');
  if (has('ON_ERROR_STOP')) {
    if (!readFileSync(0, 'utf8').includes('gexec')) process.exit(3);
    stop('compare');
    console.log('table|public.users|3|${HASH}');
    console.log('table|public.daily_entries|' + (!old && fail === 'lost-row' ? 6 : 7) + '|${HASH}' + (!old && fail === 'changed-row' ? '0' : '1'));
    console.log('sequence|public.users_id_seq|' + (!old && fail === 'changed-sequence' ? 4 : 3) + '|t');
  }
}
if (args[0] === 'cp') { if (!existsSync(args[1])) process.exit(1); stop('cp'); }
if (args[0] === 'run') {
  if (has('cp -a')) stop('copy');
  if (has('sha256sum')) {
    const old = has(process.env.STUB_OLD + '_');
    console.log('100:101 700 .');
    console.log((!old && fail === 'changed-owner' ? '0:0' : '100:101') + ' 600 ./7/photo');
    console.log((!old && fail === 'changed-photo' ? 'b' : 'a').repeat(64) + '  ./7/photo');
    if (old || fail !== 'missing-photo') console.log('c'.repeat(64) + '  ./7/photo.thumb');
  }
}
if (args[0] === 'compose') {
  const project = args[args.indexOf('-p') + 1];
  if (args.includes('build')) stop('build');
  if (args.includes('up') && args.at(-1) === 'db') {
    volume(project + '_nowment-postgres');
    save();
    const settings = process.env.STUB_SETTINGS;
    if (existsSync(settings)) appendFileSync(process.env.STUB_LOG, 'settings ' + (/^DAYBOOK_/m.test(readFileSync(settings, 'latin1')) ? 'old' : 'new') + '\\n');
    stop('up-db');
    add(project, 'db', true);
  }
  if (args.includes('up') && args.at(-1) === 'api') { volume(project + '_nowment-media'); save(); stop('up-api'); add(project, 'api', false); }
  if (args.includes('down')) {
    stop(project === process.env.STUB_OLD ? 'down-old' : 'down-new');
    for (const [name, c] of Object.entries(state.containers)) if (c.project === project) delete state.containers[name];
    if (args.includes('-v')) state.volumes = state.volumes.filter((name) => !name.startsWith(project + '_'));
  }
}
save();
process.exit(0);
`;

const backupStub = `param([string]$Destination, [string]$Project, [string]$ConfigDir)
$ErrorActionPreference = 'Stop'
Add-Content -LiteralPath $env:STUB_LOG -Value "backup $Project $Destination $ConfigDir"
if ($env:STUB_FAIL -eq 'backup') { throw 'The encrypted copy failed.' }
$folder = Join-Path (Split-Path -Parent $PSScriptRoot) 'data/backups'
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$name = 'nowment-20270102-030405678.dump'
[IO.File]::WriteAllText((Join-Path $folder $name), 'dump-bytes')
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $folder $name)).Hash
if ($env:STUB_FAIL -eq 'changed-dump') { [IO.File]::WriteAllText((Join-Path $folder $name), 'other-bytes') }
if ($env:STUB_FAIL -ne 'silent-backup') { Add-Content -LiteralPath (Join-Path $folder 'backup.log') -Value "2027-01-02T11:04:05 OK $name $hash media=2" }
`;

const stubs = mkdtempSync(path.join(tmpdir(), 'move-stubs-'));
after(() => rmSync(stubs, { recursive: true, force: true }));
writeFileSync(path.join(stubs, 'stub.mjs'), stub);
if (windows) {
  const docker = path.join(stubs, 'docker.exe');
  try { linkSync(process.execPath, docker); } catch { copyFileSync(process.execPath, docker); }
} else writeFileSync(path.join(stubs, 'docker'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(stubs, 'stub.mjs')}" "$@"\n`, { mode: 0o755 });

function stack(t, { oldProject = 'daybook-self', newProject = 'nowment-self', settings = SETTINGS } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'move-nowment-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const at = (...parts) => path.join(dir, ...parts);
  for (const d of ['app/scripts', 'app/deploy', 'cloud', 'appdata']) mkdirSync(at(d), { recursive: true });
  for (const name of ['move-to-nowment.ps1', 'move-compare.sql']) copyFileSync(path.join(root, 'scripts', name), at('app/scripts', name));
  writeFileSync(at('app/scripts/backup-postgres.ps1'), backupStub);
  const settingsFile = at('app/deploy/.env');
  const savedFile = at('app/data', `${oldProject}.env`);
  if (settings !== null) writeFileSync(settingsFile, settings, 'latin1');
  const containers = { 'other-db-1': { project: 'other', running: true }, [`${oldProject}-migrate-1`]: { project: oldProject, running: false } };
  for (const service of ['db', 'api', 'web', 'proxy', 'mailpit']) containers[`${oldProject}-${service}-1`] = { project: oldProject, running: true };
  const start = { containers, volumes: ['other_nowment-postgres', ...['postgres', 'media', 'mail'].map((v) => `${oldProject}_daybook-${v}`)] };
  const read = () => JSON.parse(readFileSync(at('state.json'), 'utf8'));
  const write = (change) => { const s = read(); change(s); writeFileSync(at('state.json'), JSON.stringify(s)); };
  writeFileSync(at('state.json'), JSON.stringify(start));
  const run = ({ fail = '', migration, args = ['-Destination', at('cloud'), '-ConfigDir', at('config')] } = {}) =>
    new Promise((resolve, reject) => {
      writeFileSync(at('stub.log'), '');
      const env = { ...process.env, STUB_LOG: at('stub.log'), STUB_STATE: at('state.json'), STUB_SETTINGS: settingsFile, STUB_OLD: oldProject, STUB_FAIL: fail, LOCALAPPDATA: at('appdata') };
      if (windows) env.NODE_OPTIONS = `--import ${pathToFileURL(path.join(stubs, 'stub.mjs'))}`;
      if (migration) env.STUB_MIGRATION = migration;
      const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
      env[key] = `${stubs}${path.delimiter}${env[key]}`;
      const names = oldProject === 'daybook-self' ? [] : ['-OldProject', oldProject, '-NewProject', newProject];
      const child = spawn(shell, ['-NoProfile', ...(windows ? ['-ExecutionPolicy', 'Bypass'] : []), '-File', at('app/scripts/move-to-nowment.ps1'), ...args, ...names], { env });
      let output = '';
      child.stdout.on('data', (chunk) => { output += chunk; });
      child.stderr.on('data', (chunk) => { output += chunk; });
      child.on('error', reject);
      child.on('close', (status) => {
        for (const secret of [PASSWORD, ROW, HASH, 'a'.repeat(64), 'old host', 'new host']) assert.ok(!output.includes(secret), `the output holds ${secret}:\n${output}`);
        resolve({ status, output: output.replaceAll('\r\n', '\n'), calls: readFileSync(at('stub.log'), 'utf8').trim().split(/\r?\n/).filter(Boolean) });
      });
    });
  const current = (file) => (existsSync(file) ? readFileSync(file, 'latin1') : null);
  return { at, run, start, read, write, settings: () => current(settingsFile), saved: () => current(savedFile), settingsFile, savedFile };
}

const stages = (calls) => {
  const kinds = [
    [/ build$/, 'build images'],
    [/^docker stop /, 'stop writers'],
    [/^backup /, 'back up'],
    [/^settings /, 'settings'],
    [/ up .* db$/, 'start new database'],
    [/pg_restore/, 'restore'],
    [/ up .* api$/, 'make media volume'],
    [/cp -a/, 'copy media'],
    [/ON_ERROR_STOP/, 'compare rows'],
    [/sha256sum/, 'compare files'],
    [/ down /, 'remove containers'],
  ];
  return calls.map((call) => kinds.find(([shape]) => shape.test(call))?.[1]).filter((kind, i, all) => kind && kind !== all[i - 1]);
};

describe('scripts/move-to-nowment.ps1', { concurrency: Math.min(8, availableParallelism()) }, () => {
  test('a good move does the steps in order and keeps the old volumes', { skip }, async (t) => {
    const s = stack(t);
    const r = await s.run();
    assert.equal(r.status, 0, r.output);
    assert.deepEqual(stages(r.calls), ['build images', 'stop writers', 'back up', 'start new database', 'settings', 'restore', 'make media volume', 'copy media', 'compare rows', 'compare files', 'remove containers']);
    assert.ok(r.calls.includes('settings new'), 'the new database starts from the new settings');
    assert.ok(r.calls.includes('docker stop daybook-self-proxy-1 daybook-self-web-1 daybook-self-api-1'));
    assert.ok(r.calls.includes(`backup daybook-self ${s.at('cloud')} ${s.at('config')}`));
    const { containers, volumes } = s.read();
    assert.deepEqual(Object.keys(containers).sort(), ['nowment-self-api-1', 'nowment-self-db-1', 'other-db-1']);
    assert.deepEqual(volumes, [...s.start.volumes, 'nowment-self_nowment-postgres', 'nowment-self_nowment-media']);
    for (let n = 1; n <= 9; n++) assert.match(r.output, new RegExp(`^Step ${n} of 9: `, 'm'));
    assert.match(r.output, /Tables: 2, rows: 10: match/);
    assert.match(r.output, /Sequences: 1: match/);
    assert.match(r.output, /Photo and audio files: 2: match/);
    assert.match(r.output, /start\.cmd/);
  });

  test('the settings file gets the new names, and its old bytes are kept beside the backups', { skip }, async (t) => {
    const s = stack(t);
    const r = await s.run();
    assert.equal(r.status, 0, r.output);
    assert.equal(s.saved(), SETTINGS);
    assert.deepEqual(s.settings().split('\r\n'), [
      '# DAYBOOK_NOTE stays',
      'POSTGRES_DB=nowment',
      'POSTGRES_USER=nowment',
      `POSTGRES_PASSWORD=${PASSWORD}`,
      'NOWMENT_PORT=14318',
      'SMTP_FROM_NAME=Caf\u00e9',
      'NOWMENT_NOTICE=old notice',
      'NOWMENT_LEGAL_HOST=new host',
      '',
    ]);
  });

  test('blank settings lose no line, and count as blank exactly when Compose reads them so', { skip }, async (t) => {
    const s = stack(t, { settings: [
      'POSTGRES_DB=', 'POSTGRES_USER= ', `POSTGRES_PASSWORD=${PASSWORD}`, 'DAYBOOK_ORIGIN=', 'DAYBOOK_PORT=14318',
      'NOWMENT_NOTICE=""  # later', 'DAYBOOK_NOTICE=old notice', 'NOWMENT_FLAGS= # Compose reads this as a value', 'DAYBOOK_FLAGS=old', 'SMTP_FROM_NAME=', '',
    ].join('\r\n') });
    const r = await s.run();
    assert.equal(r.status, 0, r.output);
    assert.deepEqual(s.settings().split('\r\n'), [
      'POSTGRES_DB=nowment', 'POSTGRES_USER=nowment', `POSTGRES_PASSWORD=${PASSWORD}`, 'NOWMENT_ORIGIN=', 'NOWMENT_PORT=14318',
      'NOWMENT_NOTICE=old notice', 'NOWMENT_FLAGS= # Compose reads this as a value', 'SMTP_FROM_NAME=', '',
    ]);
  });

  test('Git ignores the saved settings', () => {
    assert.equal(spawnSync('git', ['check-ignore', '-q', 'data/daybook-self.env'], { cwd: root }).status, 0);
  });

  test('a stack without a settings file moves and gets none', { skip }, async (t) => {
    const s = stack(t, { settings: null });
    const r = await s.run();
    assert.equal(r.status, 0, r.output);
    assert.equal(s.settings(), null);
    assert.equal(s.saved(), null);
  });

  test('other project names keep the run away from the real ones', { skip }, async (t) => {
    const s = stack(t, { oldProject: 'rehearsal-old', newProject: 'rehearsal-new' });
    const r = await s.run();
    assert.equal(r.status, 0, r.output);
    assert.ok(!/daybook-self|nowment-self/.test(r.calls.join('\n') + r.output));
    assert.ok(s.read().volumes.includes('rehearsal-new_nowment-media'));
  });

  for (const [name, { change = () => {}, options = {}, message }] of Object.entries({
    'Docker is down': { options: { fail: 'info' }, message: /Docker is not running/ },
    'the disk lacks room': { options: { fail: 'space' }, message: /free disk space/ },
    'the old database is at a later migration': { options: { migration: '22|f' }, message: /migration 21/ },
    'the last migration did not finish': { options: { migration: '21|t' }, message: /migration 21/ },
    'a new volume exists': { change: (s) => s.write((state) => state.volumes.push('nowment-self_nowment-mail')), message: /docker volume rm nowment-self_nowment-mail/ },
    'a new container exists': { change: (s) => s.write((state) => { state.containers['nowment-self-db-1'] = { project: 'nowment-self', running: false }; }), message: /nowment-self already has containers/ },
    'the old stack does not run': { change: (s) => s.write((state) => { state.containers['daybook-self-api-1'].running = false; }), message: /daybook-self is not running\. Start it first: docker start daybook-self-db-1 daybook-self-api-1 daybook-self-web-1 daybook-self-proxy-1 daybook-self-mailpit-1\n/ },
    'the old stack has no containers': { change: (s) => s.write((state) => { state.containers = {}; }), message: /daybook-self has no containers\. Check out v1\.0\.3/ },
    'an old volume is missing': { change: (s) => s.write((state) => { state.volumes = state.volumes.filter((v) => v !== 'daybook-self_daybook-media'); }), message: /daybook-self_daybook-media was not found/ },
    'an earlier copy of the settings exists': { change: (s) => { mkdirSync(s.at('app/data')); writeFileSync(s.savedFile, 'earlier'); }, message: /did not finish\. Run this script with -Rollback/ },
  })) {
    test(`the move refuses when ${name}, before it changes anything`, { skip }, async (t) => {
      const s = stack(t);
      change(s);
      const [before, saved] = [s.read(), s.saved()];
      const r = await s.run(options);
      assert.equal(r.status, 1, r.output);
      assert.match(r.output, message);
      assert.match(r.output, /Step 1 failed/);
      assert.deepEqual(stages(r.calls), []);
      assert.deepEqual(s.read(), before);
      assert.equal(s.settings(), SETTINGS);
      assert.equal(s.saved(), saved);
    });
  }

  test('a failed build stops the move while the old stack still serves', { skip }, async (t) => {
    const s = stack(t);
    const r = await s.run({ fail: 'build' });
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, /Step 2 failed.*docker compose -p nowment-self -f deploy\/compose\.yaml build/);
    assert.deepEqual(stages(r.calls), ['build images']);
    assert.deepEqual(s.read(), s.start);
  });

  for (const [fail, step] of [
    ['stop', 3], ['backup', 4], ['silent-backup', 4], ['changed-dump', 4], ['settings', 5], ['up-db', 6], ['cp', 6], ['restore', 6], ['up-api', 7], ['copy', 7],
    ['compare', 8], ['changed-row', 8], ['lost-row', 8], ['changed-sequence', 8], ['changed-photo', 8], ['missing-photo', 8], ['changed-owner', 8],
  ]) {
    test(`a failure at ${fail} in step ${step} brings the old stack back and removes only what the run made`, { skip }, async (t) => {
      const s = stack(t);
      if (fail === 'settings') chmodSync(s.settingsFile, 0o444);
      const r = await s.run({ fail });
      if (fail === 'settings') chmodSync(s.settingsFile, 0o666);
      assert.equal(r.status, 1, r.output);
      assert.match(r.output, new RegExp(`Step ${step} failed`));
      assert.match(r.output, /The old stack is running again/);
      if (/^(changed|lost|missing)-(?!dump)/.test(fail)) assert.match(r.output, /: mismatch/);
      assert.deepEqual(s.read(), s.start);
      assert.equal(s.settings(), SETTINGS);
      assert.equal(s.saved(), null);
      assert.ok(r.calls.some((call) => call.startsWith('docker start ')));
      assert.equal(r.calls.some((call) => / down /.test(call)), step > 5);
      assert.ok(!r.calls.some((call) => / down /.test(call) && call.includes('-p daybook-self')));
    });
  }

  test('an undo that cannot finish says what is left to do by hand', { skip }, async (t) => {
    const s = stack(t);
    const r = await s.run({ fail: 'copy,down-new,start' });
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, /Step 7 failed/);
    assert.match(r.output, /docker volume rm nowment-self_nowment-postgres nowment-self_nowment-media/);
    assert.match(r.output, /docker start daybook-self-db-1/);
    assert.doesNotMatch(r.output, /running again/);
    assert.equal(s.settings(), SETTINGS);
  });

  test('old containers that cannot be removed do not undo a move that worked', { skip }, async (t) => {
    const s = stack(t);
    const r = await s.run({ fail: 'down-old' });
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, /Step 9 failed/);
    assert.match(r.output, /docker rm -f .*daybook-self-db-1/);
    assert.ok(s.read().volumes.includes('nowment-self_nowment-postgres'));
    assert.ok(!r.calls.some((call) => / down .*-v/.test(call) || call.startsWith('docker start ')));
    assert.match(s.settings(), /^NOWMENT_PORT/m);
  });

  test('the rollback switch takes the new stack down, keeps its volumes and puts the settings back', { skip }, async (t) => {
    const s = stack(t);
    assert.equal((await s.run()).status, 0);
    const { volumes } = s.read();
    const r = await s.run({ args: ['-Rollback'] });
    assert.equal(r.status, 0, r.output);
    assert.deepEqual(s.read(), { containers: { 'other-db-1': s.start.containers['other-db-1'] }, volumes });
    assert.equal(s.settings(), SETTINGS);
    assert.equal(s.saved(), null);
    assert.match(r.output, /v1\.0\.3/);
  });

  test('a move that was cut off after the settings changed can be rolled back and run again', { skip }, async (t) => {
    const s = stack(t);
    mkdirSync(s.at('app/data'));
    writeFileSync(s.savedFile, SETTINGS, 'latin1');
    writeFileSync(s.settingsFile, 'NOWMENT_PORT=14318\r\n');
    assert.equal((await s.run()).status, 1);
    assert.equal((await s.run({ args: ['-Rollback'] })).status, 0);
    assert.equal(s.settings(), SETTINGS);
    assert.equal((await s.run()).status, 0);
  });

  test('the rollback says so when no saved settings are left', { skip }, async (t) => {
    const s = stack(t);
    assert.equal((await s.run()).status, 0);
    rmSync(s.savedFile);
    const r = await s.run({ args: ['-Rollback'] });
    assert.equal(r.status, 0, r.output);
    assert.match(r.output, /daybook-self\.env was not found/);
    assert.match(s.settings(), /^NOWMENT_PORT/m);
  });

  test('the rollback refuses when the old volumes are gone', { skip }, async (t) => {
    const s = stack(t);
    assert.equal((await s.run()).status, 0);
    s.write((state) => { state.volumes = state.volumes.filter((name) => !name.startsWith('daybook-self_')); });
    const before = s.read();
    const r = await s.run({ args: ['-Rollback'] });
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, /daybook-self_daybook-postgres was not found/);
    assert.deepEqual(s.read(), before);
  });
});
