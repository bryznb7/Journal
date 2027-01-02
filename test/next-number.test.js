import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { nextNumber } from '../scripts/next-number.mjs';

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

function clones(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'next-number-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, env: cleanEnv(), stdio: 'pipe' }).toString().trim();
  const at = (name) => path.join(dir, name);
  const commit = (clone, file) => {
    mkdirSync(path.dirname(path.join(at(clone), file)), { recursive: true });
    writeFileSync(path.join(at(clone), file), `${file}\n`);
    git(at(clone), 'add', '-A');
    git(at(clone), 'commit', '-qm', file);
  };
  git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(dir, 'clone', '-q', 'origin.git', 'mine');
  git(at('mine'), 'switch', '-qc', 'main');
  commit('mine', 'apps/api/db/migrations/000007_first.up.sql');
  commit('mine', 'docs/adr/0041-first.md');
  git(at('mine'), 'push', '-q', 'origin', 'main');
  git(dir, 'clone', '-q', 'origin.git', 'other');
  return { git, at, commit };
}

test('the next number follows the highest one on main', (t) => {
  const { at } = clones(t);
  assert.deepEqual(nextNumber('migration', at('mine')), { next: '000008', open: [], fetched: true });
  assert.equal(nextNumber('adr', at('mine')).next, '0042');
});

test('a number that another branch pushed since the last fetch is taken', (t) => {
  const { git, at, commit } = clones(t);
  git(at('other'), 'switch', '-qc', 'colour');
  commit('other', 'apps/api/db/migrations/000008_colour.up.sql');
  git(at('other'), 'push', '-q', 'origin', 'colour');
  assert.deepEqual(nextNumber('migration', at('mine')), { next: '000009', open: [{ file: '000008_colour.up.sql', places: ['origin/colour'] }], fetched: true });
});

test('a file not committed yet counts, and a failed fetch is reported', (t) => {
  const { git, at } = clones(t);
  writeFileSync(path.join(at('mine'), 'docs/adr/0042-draft.md'), 'draft\n');
  git(at('mine'), 'remote', 'set-url', 'origin', at('gone'));
  assert.deepEqual(nextNumber('adr', at('mine')), { next: '0043', open: [{ file: '0042-draft.md', places: ['this checkout'] }], fetched: false });
});
