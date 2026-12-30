import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const skip = process.platform === 'win32' ? false : 'start.cmd runs only on Windows';
const OLD = ['daybook-self_daybook-postgres', 'daybook-self_daybook-media', 'daybook-self_daybook-mail'];
const NEW = ['nowment-self_nowment-postgres', 'nowment-self_nowment-media', 'nowment-self_nowment-mail'];

function start(t, { containers = '', volumes = [], down = false }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'start cmd-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const at = (...parts) => path.join(dir, ...parts);
  mkdirSync(at('stubs'));
  copyFileSync(fileURLToPath(new URL('../start.cmd', import.meta.url)), at('start.cmd'));
  writeFileSync(at('volumes.txt'), volumes.map((name) => `${name}\r\n`).join(''));
  writeFileSync(at('containers.txt'), containers && `${containers}\r\n`);
  writeFileSync(at('stubs/docker.cmd'), [
    '@echo off',
    '>>"%STUB_DIR%\\calls.log" echo %*',
    ...(down ? ['exit /b 1'] : []),
    'if "%1"=="volume" type "%STUB_DIR%\\volumes.txt"',
    'if "%1"=="ps" type "%STUB_DIR%\\containers.txt"',
    'if "%1"=="compose" exit /b 1',
    'exit /b 0',
    '',
  ].join('\r\n'));
  const system = path.join(process.env.SystemRoot, 'System32');
  const r = spawnSync('cmd.exe', ['/d', '/c', 'start.cmd'], { cwd: dir, input: '\r\n', encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: '.COM;.EXE;.BAT;.CMD', LOCALAPPDATA: at('none'), STUB_DIR: dir, PATH: `${at('stubs')};${system}` } });
  const calls = existsSync(at('calls.log')) ? readFileSync(at('calls.log'), 'utf8').trim().split(/\r?\n/) : [];
  return { status: r.status, output: r.stdout + r.stderr, up: calls.filter((call) => / up /.test(call)), calls };
}

describe('start.cmd', { skip, concurrency: 4 }, () => {
  for (const [name, stack] of Object.entries({
    'an old container exists': { containers: 'a1b2c3', volumes: [...OLD, ...NEW] },
    'only the old volumes exist': { volumes: OLD },
    'the new media volume is missing': { volumes: [...OLD, NEW[0]] },
    'only the old media volume is left and nothing new': { volumes: [OLD[1]] },
  })) {
    test(`refuses while ${name}, and names the data move`, (t) => {
      const r = start(t, stack);
      assert.equal(r.status, 1, r.output);
      assert.match(r.output, /move-to-nowment\.ps1/);
      assert.deepEqual(r.up, []);
      assert.ok(r.calls.some((call) => call.includes('label=com.docker.compose.project=daybook-self')), r.calls.join('\n'));
    });
  }

  for (const [name, volumes] of Object.entries({
    'a new PC': [],
    'a moved stack whose old volumes are still there': [...OLD, ...NEW],
    'a moved stack': NEW,
    'an unrelated volume with a longer name': ['x_daybook-self_daybook-postgres'],
  })) {
    test(`starts nowment-self on ${name}`, (t) => {
      const r = start(t, { volumes });
      assert.equal(r.up.length, 1, r.output);
      assert.match(r.up[0], /-p nowment-self -f deploy\\compose\.yaml -f deploy\\compose\.self\.yaml up -d --build/);
      assert.doesNotMatch(r.output, /move-to-nowment/);
    });
  }

  test('says so when Docker does not answer, and starts nothing', (t) => {
    const r = start(t, { down: true });
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, /Could not start Nowment\. Check that Docker Desktop is running/);
    assert.deepEqual(r.up, []);
  });
});
