import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { registryProblems, staleFlags } from '../scripts/flags.mjs';

const text = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('a registry entry needs a valid name, date, issue and on', () => {
  assert.deepEqual(registryProblems({ 'new-editor': { since: '2026-12-01', issue: 140, on: false } }), []);
  assert.equal(registryProblems({ NewEditor: { since: '2026-12-01', issue: 140, on: false } }).length, 1);
  assert.equal(registryProblems({ x: { since: '12/01/2026', issue: 0, on: 'no' } }).length, 3);
});

test('a flag older than 60 days is stale', () => {
  const reg = { old: { since: '2026-10-01', issue: 1, on: true }, fresh: { since: '2026-12-01', issue: 2, on: false } };
  assert.deepEqual(staleFlags(reg, '2026-12-23'), ['old since 2026-10-01 (#1)']);
});

test('the committed registry is valid, and e2e and compose pass the setting', () => {
  assert.deepEqual(registryProblems(JSON.parse(text('apps/web/lib/flags.json'))), []);
  assert.match(text('scripts/e2e-ci.sh'), /DAYBOOK_FLAGS="\$\(node scripts\/flags\.mjs all\)"/);
  assert.match(text('deploy/compose.yaml'), /DAYBOOK_FLAGS: \$\{DAYBOOK_FLAGS:-\}/);
});
