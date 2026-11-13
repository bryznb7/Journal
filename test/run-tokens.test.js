import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { measure } from '../scripts/run-tokens.mjs';

const root = join(import.meta.dirname, '..');

test('run-tokens counts each message once and weights by price', () => {
  const r = measure(join(import.meta.dirname, 'fixtures', 'run-tokens'));
  assert.deepEqual(r, { agents: 2, raw: { input: 16, cacheWrite: 140, cacheRead: 3000, output: 26 }, weighted: 16 + 175 + 300 + 130 });
});

test('run-tokens CLI fails on a dir without agent transcripts', () => {
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'run-tokens.mjs'), join(root, 'test')], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /no agent-\*\.jsonl/);
});

test('run-tokens counts every usage line that has no message id', () => {
  const r = measure(join(import.meta.dirname, 'fixtures', 'run-tokens-noid'));
  assert.deepEqual(r.raw, { input: 3, cacheWrite: 0, cacheRead: 0, output: 3 });
});
