import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIST = 'test/old-names.json';
const NAME = /[\w.-]*(?:daybook|dearo)[\w.*-]*(?:[:/@]+[\w*][\w.*-]*)*/gi;
const ANY = ['*daybook*', '*dearo*'];

const namesIn = (text) => [...new Set((text.replaceAll('\0', '').replace(/\\[nrt]/g, ' ').match(NAME) ?? []).map((name) => name.replace(/^\.+|\.+$/g, '')))];
const covers = (place, file) => (place.endsWith('/') ? file.startsWith(place) : file === place);
const permits = (pin, name) => (ANY.includes(pin) ? name.toLowerCase().includes(pin.slice(1, -1)) : name === pin);

function problems(files, list) {
  const found = [...files].flatMap(([file, text]) => [
    ...namesIn(file).map((name) => ({ file, name, inPath: true })),
    ...namesIn(text).map((name) => ({ file, name, inPath: false })),
  ]);
  const allowed = new Set();
  const stale = [];
  const seen = new Set();
  for (const { why, endsWithWindow, places } of list) {
    if (!why?.trim() || typeof endsWithWindow !== 'boolean') stale.push(`${LIST}: every entry needs a why and endsWithWindow`);
    for (const [place, pins] of Object.entries(places)) {
      if (!pins.length) stale.push(`${LIST} names nothing for ${place}`);
      for (const pin of pins) {
        const key = `${place} ${pin}`;
        if (seen.has(key)) stale.push(`${LIST} lists ${pin} for ${place} twice`);
        seen.add(key);
        const matches = found.filter((hit) => covers(place, hit.file) && permits(pin, hit.name) && (!hit.inPath || ANY.includes(pin)));
        if (!matches.length) stale.push(`${LIST} allows ${pin} in ${place}, which no longer says it`);
        for (const hit of matches) allowed.add(hit);
      }
    }
  }
  const unlisted = found.filter((hit) => !allowed.has(hit)).map(({ file, name, inPath }) => `${file} ${inPath ? 'is named' : 'says'} ${name}`);
  return [...unlisted, ...stale];
}

function trackedFiles() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const names = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  const files = new Map();
  for (const name of names) {
    try {
      files.set(name, readFileSync(path.join(ROOT, name), 'latin1'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return files;
}

const entry = (places) => [{ why: 'a reason', endsWithWindow: true, places }];

test('an old name fails in any letter case, in a file name, and in a file whose list names others', () => {
  const settings = 'A: ${DAYBOOK_A:-}\nB: ${DAYBOOK_B:-}\n';
  assert.deepEqual(problems(new Map([['x.yaml', settings]]), entry({ 'x.yaml': ['DAYBOOK_A'] })), ['x.yaml says DAYBOOK_B']);
  assert.deepEqual(problems(new Map([['a.go', 'https://DayBook.test. and X-Dearo-Y']]), []), ['a.go says DayBook.test', 'a.go says X-Dearo-Y']);
  assert.deepEqual(problems(new Map([['b/daybook.ts', 'daybook.ts']]), entry({ 'b/daybook.ts': ['daybook.ts'] })), ['b/daybook.ts is named daybook.ts']);
  assert.deepEqual(problems(new Map([['c.ps1', 'd\0a\0y\0b\0o\0o\0k\0']]), []), ['c.ps1 says daybook']);
});

test('an allowed name covers only that exact name, and dearo is not allowed by a daybook entry', () => {
  assert.deepEqual(problems(new Map([['x', 'daybook-self daybook-self-2']]), entry({ x: ['daybook-self'] })), ['x says daybook-self-2']);
  for (const name of ['daybook:new-key', 'daybook/web', 'daybook@example.test', 'daybook-*.dump']) {
    assert.deepEqual(problems(new Map([['x', `daybook daybook- "${name}"`]]), entry({ x: ['daybook', 'daybook-'] })), [`x says ${name}`]);
  }
  assert.deepEqual(problems(new Map([['old/a', 'Daybook'], ['old/b', 'dearo']]), entry({ 'old/': ['*daybook*'] })), ['old/b says dearo']);
});

test('an entry that matches nothing, a repeated entry and an entry without a reason fail', () => {
  const files = new Map([['x', 'daybook-self']]);
  assert.deepEqual(problems(files, entry({ x: ['daybook-self', 'daybook-api'], gone: ['daybook'] })), [
    `${LIST} allows daybook-api in x, which no longer says it`,
    `${LIST} allows daybook in gone, which no longer says it`,
  ]);
  assert.deepEqual(problems(files, [...entry({ x: ['daybook-self'] }), ...entry({ x: ['daybook-self'] })]), [`${LIST} lists daybook-self for x twice`]);
  assert.deepEqual(problems(files, entry({ x: ['daybook-self'], gone: [] })), [`${LIST} names nothing for gone`]);
  assert.deepEqual(problems(files, [{ why: ' ', endsWithWindow: true, places: { x: ['daybook-self'] } }]), [`${LIST}: every entry needs a why and endsWithWindow`]);
});

test('no tracked file says an old name outside the places test/old-names.json allows', () => {
  const files = trackedFiles();
  assert.ok(files.size > 500, `${files.size} tracked files`);
  const wrong = problems(files, JSON.parse(readFileSync(path.join(ROOT, LIST), 'utf8')));
  assert.equal(wrong.length, 0, `${wrong.length} old names to rename or list:\n${wrong.join('\n')}`);
});
