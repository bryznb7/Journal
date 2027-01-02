import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/docker-up.sh', import.meta.url));
const skip = process.platform === 'win32' ? 'the stub docker needs a Unix path' : false;

function run(t, { up = false, desktop = true, starts = true } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'docker-up-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const marker = path.join(dir, 'up');
  if (up) writeFileSync(marker, '');
  const stub = (name, body) => {
    writeFileSync(path.join(dir, name), `#!/bin/sh\necho "${name} $*" >> "${dir}/calls"\n${body}\n`);
    chmodSync(path.join(dir, name), 0o755);
  };
  const start = starts ? `touch "${marker}"` : 'echo "virtualization is off" >&2; exit 1';
  stub('docker', `case "$1 $2" in
  "info ") [ -e "${marker}" ];;
  "desktop start") ${desktop ? start : 'exit 1'};;
  "desktop "*) ${desktop ? 'exit 0' : 'exit 1'};;
esac`);
  stub('dockerd', start);
  stub('id', 'echo 0');
  stub('uname', 'echo Linux');
  const result = spawnSync('bash', [script], { encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, NOWMENT_DOCKER_WAIT: starts ? '30' : '1' } });
  const calls = existsSync(path.join(dir, 'calls')) ? readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') : [];
  return { ...result, calls };
}

test('docker-up does nothing when Docker already runs', { skip }, (t) => {
  const { status, calls, stderr } = run(t, { up: true });
  assert.equal(status, 0);
  assert.deepEqual(calls, ['docker info']);
  assert.equal(stderr, '');
});

test('docker-up starts Docker Desktop and waits until it answers', { skip }, (t) => {
  const { status, calls } = run(t);
  assert.equal(status, 0);
  assert.ok(calls.includes('docker desktop start'));
  assert.ok(!calls.some((call) => call.startsWith('dockerd')));
  assert.equal(calls.at(-1), 'docker info');
});

test('docker-up starts the daemon itself as root without Docker Desktop', { skip }, (t) => {
  const { status, calls } = run(t, { desktop: false });
  assert.equal(status, 0);
  assert.ok(calls.some((call) => call.startsWith('dockerd')));
});

test('docker-up fails with the reason when Docker does not start', { skip }, (t) => {
  const { status, stderr } = run(t, { starts: false });
  assert.equal(status, 1);
  assert.match(stderr, /virtualization is off/);
  assert.match(stderr, /did not start/);
});
