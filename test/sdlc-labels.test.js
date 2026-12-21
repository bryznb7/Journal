import assert from 'node:assert/strict';
import test from 'node:test';
import { LABELS, labelArgs } from '../scripts/sdlc-labels.mjs';

test('the label set is exactly the one the SDLC design and ADR 0085 name', () => {
  assert.deepEqual(LABELS.map((l) => l.name).sort(), [
    'approved',
    'bug',
    'enhancement',
    'needs-info',
    'needs-triage',
    'p1',
    'p2',
    'p3',
    'plan-go',
    'privacy-impact',
    'ready-for-agent',
    'ready-for-human',
    'size:bug',
    'size:deps',
    'size:improve',
    'size:incident',
    'size:large',
    'size:small',
    'size:tiny',
    'stage:build',
    'stage:design',
    'stage:done',
    'stage:release',
    'stage:requirements',
    'stage:retro',
    'stage:review',
    'stage:spec',
    'stage:tickets',
    'wontfix',
  ]);
});

test('every label has a six-digit hex colour and a description GitHub accepts', () => {
  for (const l of LABELS) {
    assert.match(l.color, /^[0-9A-F]{6}$/, l.name);
    assert.ok(l.description.length > 0 && l.description.length <= 100, l.name);
  }
});

test('labelArgs creates or updates a label idempotently', () => {
  assert.deepEqual(labelArgs({ name: 'p1', color: 'B60205', description: 'Do next.' }), [
    'label',
    'create',
    'p1',
    '--color',
    'B60205',
    '--description',
    'Do next.',
    '--force',
  ]);
});
