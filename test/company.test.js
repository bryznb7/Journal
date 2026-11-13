import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// shortcut: checks the rules are written down, not that the model obeys them; the supervised acceptance cycle and phase 2's daybook-ceo-eval test behaviour.
const dir = join(import.meta.dirname, '..', '.claude', 'skills', 'daybook-company');
// Windows checkouts with core.autocrlf get CRLF; the checks below match on \n.
const read = (file) => readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
const skill = () => read('SKILL.md');
const rulebook = () => read('rulebook.md');

test('skill frontmatter names daybook-company and describes when to use it', () => {
  assert.match(skill(), /^---\nname: daybook-company\ndescription: .+\n---/);
});

test('skill refuses to launch without a turn target and a cycle cap', () => {
  const text = skill();
  assert.match(text, /\+\d+[km]/);
  assert.match(text, /cycle cap/i);
  assert.match(text, /no budget, no launch/i);
});

test('skill runs the pre-cycle checks: budget, clean tree, docker info', () => {
  for (const needle of ['git status --porcelain', 'docker info', 'cycle cap']) assert.ok(skill().includes(needle), needle);
});

test('skill stops after daybook-spec and never builds on defaults', () => {
  assert.match(skill(), /open questions/i);
  assert.match(skill(), /never build on (guessed )?defaults/i);
});

test('skill launches departments with retro: false and owns the lessons file', () => {
  for (const needle of ['retro: false', '.claude/workflow-lessons.md', '.worktrees/company-notebook']) assert.ok(skill().includes(needle), needle);
});

test('skill never reruns a failed task and adds no extra QA pass', () => {
  assert.match(skill(), /never rerun/i);
  assert.match(skill(), /no extra QA pass/i);
  assert.match(skill(), /one task at a time/i);
});

test('report has the five fixed headings', () => {
  for (const heading of ['## Done', '## Branches', '## Cost', '## Lessons', '## Waiting for your approval']) assert.ok(skill().includes(heading), heading);
});

test('the notebook is state, never a source of work', () => {
  assert.match(skill(), /never a source of work/i);
});

test('rulebook reserves board-only actions and forbids production data', () => {
  const text = rulebook().toLowerCase();
  for (const action of ['merge to `main`', 'push', 'deploy', 'migrations against real data', 'production']) assert.ok(text.includes(action), action);
  assert.match(text, /journal content/);
  assert.match(text, /personal data/);
  assert.match(text, /waiting for your approval/);
});

test('rulebook model rule: never Fable, Opus at most high', () => {
  assert.match(rulebook(), /never fable/i);
  assert.match(rulebook(), /opus at no more than high/i);
});
