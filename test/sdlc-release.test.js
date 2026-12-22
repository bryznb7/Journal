import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deployedTag, deploymentInput, nextPatch, postRecord, previousTag, recordedTag, releasable, route } from '../scripts/sdlc-release.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('releasable follows the bump table', () => {
  for (const m of ['feat: a', 'fix(web): b', 'perf: c', 'refactor!: d', 'chore: e\n\nBREAKING CHANGE: f', 'chore: e\n\nBREAKING-CHANGE: f'])
    assert.ok(releasable(m), m);
  for (const m of ['docs: a', 'test: b', 'chore(sdlc): c', 'refactor: d', 'build: e', 'ci: f', 'style: g', 'revert: h', 'Merge pull request #1'])
    assert.ok(!releasable(m), m);
});

test('route goes to main unless main holds releasable work', () => {
  assert.equal(route('v1.4.0', ['docs: a', 'ci: b'], ['v1.4.0']), 'main');
  assert.equal(route('v1.4.0', ['feat: a'], ['v1.4.0']), 'hotfix/v1.4.1');
  assert.throws(() => route('v1.4.0', ['feat: a'], ['v1.4.0', 'v1.4.1']), /v1\.4\.1 already exists/);
});

test('nextPatch and deployedTag', () => {
  assert.equal(nextPatch('v1.9.9'), 'v1.9.10');
  assert.throws(() => nextPatch('1.4.0'));
  assert.equal(deployedTag([{ ref: 'v1.5.0', state: 'failure' }, { ref: 'v1.4.0', state: 'success' }]), 'v1.4.0');
  assert.equal(deployedTag([]), null);
});

test('previousTag names the newest older release production ran, never one a rollback left', () => {
  const ok = (ref) => ({ ref, state: 'success' });
  assert.equal(previousTag([ok('v1.2.0'), ok('v1.1.0'), ok('v1.0.0')]), 'v1.1.0');
  assert.equal(previousTag([{ ref: 'v1.3.0', state: 'failure' }, ok('v1.2.0'), ok('v1.2.0'), { ref: 'v1.1.5', state: 'error' }, ok('v1.1.0')]), 'v1.1.0');
  assert.equal(previousTag([ok('v1.1.0'), ok('v1.2.0')]), null);
  assert.equal(previousTag([ok('v1.1.0'), ok('v1.2.0'), ok('v1.1.0')]), null);
  assert.equal(previousTag([ok('v1.1.0'), ok('v1.2.0'), ok('v1.1.0'), ok('v1.0.0')]), 'v1.0.0');
  assert.equal(previousTag([ok('v1.2.1'), ok('v1.10.0'), ok('v1.2.0')]), 'v1.2.0');
  assert.equal(previousTag([ok('v1.2.0'), ok('v1.2.0'), { ref: 'v1.1.0', state: 'failure' }]), null);
  assert.equal(previousTag([{ ref: 'v1.1.0', state: 'none' }]), null);
  assert.equal(previousTag([]), null);
  assert.throws(() => previousTag([ok('main'), ok('v1.0.0')]), /not a vX\.Y\.Z tag/);
});

test('recordedTag accepts only a vX.Y.Z ref from the deploy log', () => {
  assert.equal(recordedTag('v1.2.3'), 'v1.2.3');
  for (const bad of ['main', '1.2.3', 'v1.2', 'v1.2.3; rm -rf /', '--output=x', 'abc123', '', undefined])
    assert.throws(() => recordedTag(bad), /not a vX\.Y\.Z tag/);
});

test('postRecord sets a success status on the deployment it creates, and names it when the status fails', () => {
  const calls = [];
  const api = (fail) => (args, body) => {
    calls.push({ path: args[args.length - 1], body });
    if (args[args.length - 1].endsWith('/deployments')) return { id: 4242 };
    if (fail) throw new Error('gh api failed with 1');
    return {};
  };
  assert.equal(postRecord({ ref: 'v1.0.0' }, api(false)), 4242);
  assert.deepEqual(calls.map((c) => c.path), ['repos/{owner}/{repo}/deployments', 'repos/{owner}/{repo}/deployments/4242/statuses']);
  assert.deepEqual(calls[0].body, { ref: 'v1.0.0' });
  assert.equal(calls[1].body.state, 'success');
  assert.throws(() => postRecord({ ref: 'v1.0.0' }, api(true)), /deployment 4242[\s\S]*gh api failed with 1/);
});

test('a deploy record carries the tag, the kind and the time, and refuses bad input', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  const input = deploymentInput({ tag: 'v1.0.0', kind: 'rollback', at: '2026-12-21T09:58Z', now });
  assert.deepEqual(input.payload, { kind: 'rollback', deployed_at: '2026-12-21T09:58Z' });
  assert.equal(input.ref, 'v1.0.0');
  assert.equal(input.environment, 'production');
  assert.equal(input.production_environment, true);
  assert.equal(input.auto_merge, false);
  assert.deepEqual(input.required_contexts, []);
  assert.equal(input.description, 'rollback v1.0.0');
  for (const bad of [{ tag: '1.0.0' }, { kind: 'release' }, { at: '2026-12-21 09:58' }, { at: '2026-12-21T11:00Z' }, { at: '2026-12-21T09:58:00+00:00' }, { at: '2026-13-45T09:58Z' }])
    assert.throws(() => deploymentInput({ tag: 'v1.0.0', kind: 'deploy', at: '2026-12-21T09:58Z', now, ...bad }));
  assert.doesNotThrow(() => deploymentInput({ tag: 'v1.0.0', kind: 'deploy', at: '2026-12-21T10:04:59Z', now }));
  assert.doesNotThrow(() => deploymentInput({ tag: 'v1.0.0', kind: 'deploy', at: '2026-12-21T09:58:30Z', now }));
});

test('the CLI fails loudly when gh is missing', () => {
  for (const command of ['deployed', 'previous']) {
    const r = spawnSync(process.execPath, ['scripts/sdlc-release.mjs', command], {
      cwd: ROOT,
      env: { PATH: mkdtempSync(path.join(tmpdir(), 'nogh-')) },
      encoding: 'utf8',
    });
    assert.equal(r.status, 1, command);
    assert.match(r.stderr, /gh/, command);
  }
});
