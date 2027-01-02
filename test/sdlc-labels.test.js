import assert from 'node:assert/strict';
import test from 'node:test';
import { LABELS, labelArgs } from '../scripts/sdlc-labels.mjs';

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
