import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const MIGRATE = 'docs/how-to/migrate-the-pc-data-to-the-server.md';
const RETIRE = 'docs/how-to/retire-a-production-machine.md';
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const numberedStep = (doc, n) => doc.match(new RegExp(`^${n}\\. [\\s\\S]*?(?=^\\d+\\. |(?![\\s\\S]))`, 'm'))?.[0] ?? '';

test('the move to the server carries the photo and audio files and counts them on both sides', () => {
  const doc = read(MIGRATE);
  assert.match(numberedStep(doc, 1), /tar -C data\\backups\\media -cf <outside-repo>\\media\.tar \./);
  assert.match(numberedStep(doc, 2), /pc-media\.tar/);
  assert.match(numberedStep(doc, 3), /docker volume rm daybook-self_daybook-postgres daybook-self_daybook-media/);
  assert.match(numberedStep(doc, 7), /dc exec -T -u daybook api tar -C \/data\/media -xf - < data\/backups\/pc-media\.tar/);
  assert.match(numberedStep(doc, 7), /dc exec -T api find \/data\/media -type f \| wc -l/);
  assert.match(numberedStep(doc, 7), /media=/);
  assert.match(numberedStep(doc, 7), /dc exec -T api chmod -R u=rwX,go= \/data\/media/);
});

test('a machine that stops being production has its off-site backups forgotten after 8 weeks', () => {
  assert.ok(existsSync(RETIRE), RETIRE);
  const doc = read(RETIRE);
  assert.match(doc, /8 weeks/);
  assert.match(doc, /restic forget --host <old host> --group-by host --unsafe-allow-remove-all --prune/);
  assert.match(doc, /restic snapshots --host <old host>/);
  assert.match(doc, /Remove-Item -Recurse "\$destination\\restic"/);
  assert.match(doc, /compose -p daybook-self -f deploy\\compose\.yaml -f deploy\\compose\.self\.yaml down -v/);
});

test('the pages where a machine stops being production send the owner to the retirement page', () => {
  assert.match(numberedStep(read(MIGRATE), 9), /\(retire-a-production-machine\.md/);
  assert.match(numberedStep(read('docs/how-to/restore-production.md'), 1), /\(retire-a-production-machine\.md/);
  assert.match(read('docs/how-to/README.md'), /\(retire-a-production-machine\.md\)/);
});
