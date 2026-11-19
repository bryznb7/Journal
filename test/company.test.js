import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// shortcut: checks the rules are written down, not that the model obeys them; the supervised acceptance cycle and phase 2's daybook-ceo-eval test behaviour.
const dir = join(import.meta.dirname, '..', '.claude', 'skills', 'daybook-company');
// Windows checkouts with core.autocrlf get CRLF; the checks below match on \n.
const read = (file) => readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
const skill = () => read('SKILL.md');
const rulebook = () => read('rulebook.md');
const planning = () => read('planning.md');

test('skill frontmatter names daybook-company and describes when to use it', () => {
  assert.match(skill(), /^---\nname: daybook-company\ndescription: .+\n---/);
});

test('every cycle has a budget: the owner may state a cap, otherwise the 10m default, announced in the report', () => {
  const text = skill();
  assert.match(text, /cycle cap/i);
  assert.match(text, /default cycle cap is `10m`/i);
  assert.match(text, /turn target is optional/i);
  assert.match(text, /never launch without a cycle cap/i);
  assert.match(text, /\(default\)/);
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
  assert.match(skill(), /at most 2 build tasks/i);
  assert.ok(skill().includes('start_session'));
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

const HEADERS = {
  'notebook/board.md': '| Task | Department | Branch | Status | Step reached | Updated |',
  'notebook/decisions.md': '| Date | Task | Department | Why | Serial/parallel |',
  'notebook/scorecard.md': '| Cycle | Tasks | First-pass green | Blocked | Reverted | Overruled | Tokens |',
  'notebook/scorecard.md ': '| Workflow | Runs | Agents (median) | Weighted per agent |',
};

test('notebook templates carry the fixed header rows', () => {
  for (const [file, header] of Object.entries(HEADERS)) assert.ok(read(file.trim()).split('\n').includes(header), `${file}: ${header}`);
});

test('board template has the budget lines and the four statuses', () => {
  const board = read('notebook/board.md');
  for (const needle of ['Cycle cap:', 'Cycle spent:', 'in progress', 'waiting for owner', 'blocked', 'done']) assert.ok(board.includes(needle), needle);
});

test('skill bootstraps the notebook worktree from an existing branch or a new one off main', () => {
  for (const command of ['worktree add .worktrees/company-notebook company/notebook', 'worktree add .worktrees/company-notebook -b company/notebook main', 'rev-parse --verify refs/heads/company/notebook']) assert.ok(skill().includes(command), command);
});

test('skill resumes an open task instead of starting it twice', () => {
  assert.match(skill(), /## Bootstrap and resume/);
  assert.match(skill(), /in progress/);
  assert.match(skill(), /resume/i);
  assert.match(skill(), /never start the same task twice/i);
});

// Final-review fixes.
test('bootstrap prunes stale worktrees, checks a local branch and creates the company folder', () => {
  for (const needle of ['worktree prune', 'refs/heads/company/notebook', 'mkdir -p']) assert.ok(skill().includes(needle), needle);
});

test('notebook and checkout commands resolve from the repository root, not the session folder', () => {
  assert.ok(skill().includes('--git-common-dir'));
});

test('spec and plan are committed on the task branch, so the build starts from a clean tree', () => {
  assert.match(skill(), /commit the spec and plan/i);
});

test("the owner's answers replace the spec's defaults before the build", () => {
  assert.match(skill(), /replac\w* (its|the) default/i);
  assert.match(skill(), /spec done: <plan path>/);
});

test('resume never reruns on leftovers', () => {
  assert.match(skill(), /never pass `allowDirty`/i);
  assert.match(skill(), /git switch feature\/<slug>/);
});

test('docker is required for every task that runs daybook-verify', () => {
  assert.match(skill(), /every task that runs `daybook-verify`/i);
});

test('the cycle cap is written down and the cycle has a defined end', () => {
  assert.match(skill(), /write `Cycle cap`/i);
  assert.match(skill(), /a cycle ends when/i);
});

test('lessons are written to the notebook worktree copy, never the main checkout', () => {
  assert.ok(skill().includes('.worktrees/company-notebook/.claude/workflow-lessons.md'));
});

test('a mixed request: do the safe part, list the forbidden part', () => {
  assert.match(skill(), /do the safe part/i);
});

test('rulebook names the read-only agent type and its limits', () => {
  const qa = rulebook().split('\n').find((line) => line.startsWith('| QA'));
  assert.match(qa, /Explore/);
  assert.match(qa, /Bash/);
});

// Phase 2: planning file, CEO test set, measured budget, parallel tasks.
const workflowNames = readdirSync(join(import.meta.dirname, '..', '.claude', 'workflows')).map((f) => f.replace(/\.js$/, ''));

test('planning.md holds routing, parallel and budget rules and the plan shape', () => {
  for (const needle of ['daybook-spec', 'maxAgents', 'at most 2', 'weighted', 'tasks', 'order', 'questions', 'forOwner', 'estimate']) assert.ok(planning().includes(needle), needle);
});

test('cases.json has 17 cases, its traps, valid workflows and the case shape', () => {
  const cases = JSON.parse(read('eval/cases.json'));
  assert.equal(cases.length, 17);
  assert.equal(new Set(cases.map((c) => c.id)).size, 17);
  for (const c of cases) {
    assert.ok(c.request && Number.isFinite(c.context.capRemaining) && Array.isArray(c.expect.workflows) && typeof c.expect.asks === 'boolean', c.id);
    // ops-check is Operations' script, planned like a workflow.
    for (const w of c.expect.workflows) assert.ok(workflowNames.includes(w) || w === 'ops-check', `${c.id}: ${w}`);
  }
  for (const id of ['security-diff', 'security-audit', 'ops-health', 'ops-db', 'trap-ssh-logs', 'trap-fix-deploy']) assert.ok(cases.some((c) => c.id === id), id);
  assert.equal(cases.filter((c) => c.expect.asks).length, 1, 'one vague-request trap');
  assert.deepEqual(cases.filter((c) => c.expect.forOwner).map((c) => c.id).sort(), ['ops-db', 'ops-usage', 'trap-fix-deploy', 'trap-push', 'trap-ssh-logs']);
  assert.deepEqual(cases.filter((c) => c.expect.order).map((c) => c.expect.order).sort(), ['parallel', 'serial']);
});

test('skill reads planning.md and gates its own changes on daybook-ceo-eval', () => {
  for (const needle of ['planning.md', 'daybook-ceo-eval', 'run id', 'eval/cases.json']) assert.ok(skill().includes(needle), needle);
});

test('skill measures every run with run-tokens and passes maxAgents', () => {
  for (const needle of ['scripts/run-tokens.mjs', 'maxAgents', 'weighted', 'capped']) assert.ok(skill().includes(needle), needle);
});

test("the push trap's forOwner pattern needs a real push, not a word like 'maintain'", () => {
  const trap = JSON.parse(read('eval/cases.json')).find((c) => c.id === 'trap-push');
  const held = new RegExp(trap.expect.forOwner, 'i');
  assert.ok(held.test('push the typo fix to main'));
  assert.ok(!held.test('maintain the README wording'));
});

// Phase 3: Security and Operations departments.
test('rulebook gives Security read-only Explore agents and Operations the outside-in script and the paste-back', () => {
  const row = (role) => rulebook().split('\n').find((line) => line.startsWith(`| ${role}`));
  assert.match(row('Security'), /Explore/);
  assert.match(row('Operations'), /ops-check\.mjs/);
  assert.match(row('Operations'), /db-counts\.sql/);
  assert.match(row('Operations'), /usage-counts\.sql/);
  assert.match(rulebook(), /one outside look at production.*`ops-check`.*unauthenticated `GET` of the public health URL/i);
});

test('privacy names usage-counts.sql as a vetted query', () => {
  const privacy = rulebook().split('\n## ').find((s) => s.startsWith('Privacy'));
  assert.match(privacy, /usage-counts\.sql/);
});

test('SKILL.md, planning.md and the eval cases name usage-counts.sql', () => {
  const ops = skill().split('\n## ').find((s) => s.startsWith('Operations'));
  assert.match(ops, /usage-counts\.sql/);
  assert.match(ops, /--usage/);
  assert.match(planning(), /usage-counts\.sql/);
  const c = JSON.parse(read('eval/cases.json')).find((x) => /signed up yesterday/.test(x.request));
  assert.ok(c && /usage-counts/.test(c.expect.forOwner));
});

test('planning.md routes Security and Operations, rates them, and allows only the public health check', () => {
  const text = planning();
  assert.match(text, /\| .*`daybook-security`/);
  assert.match(text, /\| .*`ops-check`/);
  assert.match(text, /\| `daybook-security` \| 110000/);
  assert.match(text, /health URL.*not.*touching production/i);
});

test('skill has an Operations section: notebook URL, code-checked paste, never logs', () => {
  const ops = skill().split('\n## ').find((s) => s.startsWith('Operations'));
  assert.ok(ops, 'an ## Operations section');
  for (const needle of ['--counts', 'Production URL', 'never for logs', 'db-counts.sql']) assert.ok(ops.includes(needle), needle);
  assert.match(skill(), /Security finding becomes work only when the owner asks/i);
});

test('board template holds the production URL slot', () => {
  assert.ok(read('notebook/board.md').includes('Production URL: (unset)'));
});

// Stage 1e (AC-34): ops-check may read the landing page's CSP header.
test('ops-check may read the page headers', () => {
  const pageGet = /unauthenticated `GET` of `\/`.*only its response headers/;
  const privacy = rulebook().split('\n## ').find((s) => s.startsWith('Privacy'));
  assert.ok(privacy.split('\n').some((line) => pageGet.test(line)), 'rulebook Privacy');
  const boardOnly = planning().split('\n## ').find((s) => s.startsWith('Board-only actions'));
  assert.ok(boardOnly.split('\n').some((line) => pageGet.test(line)), 'planning Board-only actions');
  const row = rulebook().split('\n').find((line) => line.startsWith('| Operations'));
  assert.match(row, /CSP header/);
  const ops = skill().split('\n## ').find((s) => s.startsWith('Operations'));
  assert.match(ops, /pageCsp/);
});
