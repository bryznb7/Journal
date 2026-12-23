import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { dora, formatReport, readJson, shippedChanges, shippingRecord, sloBudget, toRecord } from '../scripts/sdlc-measures.mjs';

test('the error budget is 216 minutes over 30 days at 99.5%', () => {
  assert.deepEqual(sloBudget(99.5), { allowedMinutes: 216, usedMinutes: 216, usedShare: 1 });
  assert.equal(sloBudget(99.9).usedShare.toFixed(2), '0.20');
});
test('an uptime outside 0 to 100 throws', () => {
  for (const bad of [-1, 100.1, NaN]) assert.throws(() => sloBudget(bad), /uptime/, String(bad));
});
test('a month with no records reports none yet, never zero', () => {
  const m = dora({ month: '2026-12', records: [], incidents: [], changes: [] });
  assert.equal(m.deploysPerWeek, 0);
  assert.equal(m.changeFailRate, null);
  assert.match(formatReport('2026-12', m, null), /none yet/);
  assert.doesNotMatch(formatReport('2026-12', m, null), /NaN/);
  assert.doesNotMatch(formatReport('2026-12', m, null), /\| 0/);
});
test('deploys with no incident on record give no recovery time or rework rate', () => {
  const m = dora({ month: '2026-12', records: [{ ref: 'v1.0.0', kind: 'deploy', at: '2026-12-01T10:00Z' }], incidents: [], changes: [] });
  assert.equal(m.changeFailRate, 0);
  assert.equal(m.recoveryHours, null);
  assert.equal(m.reworkRate, null);
});
test('a deploy followed by a rollback or an incident fails, and recovery ends at the next record', () => {
  const records = [
    { ref: 'v1.0.0', kind: 'deploy', at: '2026-12-01T10:00:00Z' },
    { ref: 'v1.1.0', kind: 'deploy', at: '2026-12-08T10:00:00Z' },
    { ref: 'v1.0.0', kind: 'rollback', at: '2026-12-08T12:00:00Z' },
    { ref: 'v1.1.1', kind: 'deploy', at: '2026-12-09T10:00:00Z' },
  ];
  const m = dora({ month: '2026-12', records, incidents: [{ number: 9, createdAt: '2026-12-08T11:00:00Z' }], changes: [{ number: 5, firstCommitAt: '2026-11-30T10:00:00Z', shippedBy: 'v1.0.0' }] });
  assert.equal(m.changeFailRate, 1 / 3);
  assert.equal(m.recoveryHours, 1);
  assert.equal(m.reworkRate, 1 / 3);
  assert.equal(m.leadTimeHours, 24);
});
test('the report table shows each measure and the budget, rounded', () => {
  const report = formatReport('2026-12', { deploysPerWeek: 3 / (31 / 7), leadTimeHours: 24, changeFailRate: 1 / 3, recoveryHours: 1.25, reworkRate: 0 }, sloBudget(99.9));
  for (const row of ['| Deployment frequency (deploys per week) | 0.7 |', '| Change lead time (median) | 24 h |', '| Change fail rate | 33% |', '| Failed deployment recovery time (median) | 1.3 h |', '| Rework rate | 0% |', '| Error budget used (99.5% over 30 days) | 20% (43.2 of 216 minutes) |'])
    assert.ok(report.includes(row), row);
});
test('a record without a kind or time is a deploy at its creation', () => {
  const created_at = '2026-12-01T10:00:00Z';
  assert.deepEqual(toRecord({ ref: 'v1.0.0', created_at, payload: '' }), { ref: 'v1.0.0', kind: 'deploy', at: created_at });
  assert.deepEqual(toRecord({ ref: 'v1.0.0', created_at, payload: { kind: 'rollback', deployed_at: '2026-12-01T09:00Z' } }), { ref: 'v1.0.0', kind: 'rollback', at: '2026-12-01T09:00Z' });
  assert.throws(() => toRecord({ ref: 'main', created_at }), /not a vX\.Y\.Z tag/);
});
const LOG = [
  { ref: 'v1.3.0', kind: 'deploy', at: '2026-12-09T10:00Z' },
  { ref: 'v1.2.0', kind: 'deploy', at: '2026-12-01T10:00Z' },
];
test('a change is shipped only by the oldest tag that holds it, when that tag is recorded', () => {
  assert.equal(shippingRecord(['v1.3.0', 'v1.4.0'], LOG), LOG[0]);
  assert.equal(shippingRecord(['v1.1.0', 'v1.3.0'], LOG), null);
  assert.equal(shippingRecord([''], LOG), null);
});
test('a change shipped by the first recorded deploy is left out', () => {
  assert.equal(shippingRecord(['v1.2.0', 'v1.3.0'], LOG), null);
});
test('only changes with a known release and a dated commit are read and counted', () => {
  const tags = { first: 'v1.2.0\nv1.3.0\n', unrecorded: 'v1.1.0\nv1.3.0\n', shipped: 'v1.3.0\n', empty: 'v1.3.0\n' };
  const dates = { 3: ['2026-12-08T12:00:00Z', '2026-12-08T10:00:00Z'], 4: [] };
  const viewed = [];
  const exec = (command, args) => (args[0] === 'tag' ? tags[args.at(-1)] : '');
  const api = (...args) => {
    if (args[1] === 'list') return Object.keys(tags).map((oid, i) => ({ number: i + 1, mergeCommit: { oid } }));
    viewed.push(Number(args[2]));
    assert.deepEqual(args.slice(3), ['--json', 'commits', '--jq', '[.commits[].authoredDate]']);
    return [...dates[args[2]]];
  };
  const changes = shippedChanges('2026-12', LOG, { api, exec });
  assert.deepEqual(viewed, [3, 4]);
  assert.deepEqual(changes, [{ number: 3, firstCommitAt: '2026-12-08T10:00:00Z', shippedBy: 'v1.3.0' }]);
  const report = formatReport('2026-12', dora({ month: '2026-12', records: LOG, incidents: [], changes }), null);
  assert.match(report, /\| Change lead time \(median\) \| 24 h \|/);
  assert.doesNotMatch(report, /NaN/);
});
test('unreadable gh output and a missing merge commit name the command', () => {
  assert.throws(() => readJson(['issue', 'list'], () => 'oops'), /gh issue list printed no readable JSON/);
  const api = () => [{ number: 7, mergeCommit: null }];
  assert.throws(() => shippedChanges('2026-12', LOG, { api, exec: () => '' }), /gh pr list .* no merge commit for #7/);
});
test('the CLI refuses a bad uptime', () => {
  for (const bad of ['99,7', '150', '']) assert.equal(spawnSync(process.execPath, ['scripts/sdlc-measures.mjs', 'report', '--month', '2026-12', '--uptime', bad]).status, 2, bad);
});
test('the CLI refuses a bad month or a missing one', () => {
  for (const args of [['report'], ['report', '--month', '2026-13'], ['report', '--month', '2026-12', '--uptime'], ['other']])
    assert.equal(spawnSync(process.execPath, ['scripts/sdlc-measures.mjs', ...args]).status, 2, args.join(' '));
});
