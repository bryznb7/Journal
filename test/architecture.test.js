import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const doc = readFileSync('docs/explanation/architecture.md', 'utf8').replaceAll('\r\n', '\n');
const diagrams = [...doc.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1]);
test('architecture holds a C4 context and a container diagram', () => {
  assert.equal(diagrams.length, 2);
  assert.match(diagrams[0], /^C4Context/m);
  assert.match(diagrams[1], /^C4Container/m);
  for (const s of ['Email provider', 'Cloudflare Turnstile', 'Push service', 'Uptime monitors', 'Backup store']) assert.ok(diagrams[0].includes(s), s);
});
test('the encryption boundary holds the browser app and the service worker only', () => {
  const boundary = diagrams[1].match(/Boundary\(\w+, "End-to-end encryption boundary"[^)]*\) \{([\s\S]*?)\n\s*\}/);
  assert.ok(boundary);
  const inside = [...boundary[1].matchAll(/Container\((\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(inside, ['browserApp', 'serviceWorker']);
  for (const id of ['nextServer', 'api', 'postgres', 'caddy', 'backupJob']) assert.match(diagrams[1], new RegExp(`Container(Db)?\\(${id},`), id);
});
