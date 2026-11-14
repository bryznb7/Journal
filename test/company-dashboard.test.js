import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { briefing, parseMergeSubjects, parseTables, readNotebook, render } from '../scripts/company-dashboard.mjs';

const root = join(import.meta.dirname, '..');

const board = `| stray-row | Engineering | fix/stray | done | left above the header | 2026-01-01 |

Written only by the daybook-company CEO.

| Task | Department | Branch | Status | Step reached | Updated |
|---|---|---|---|---|---|
| clean-fix | Engineering | \`fix/clean-fix\` | done | green, committed abc123; wf_aaa | 2026-01-02 |
| noted-fix | Engineering | fix/noted-fix | done | green, committed def456; open medium review: test misses the edge case; wf_bbb | 2026-01-02 |
| held-fix | Engineering | fix/held-fix | done | green; OPEN medium review: wipes data - do not merge without owner review; wf_ccc | 2026-01-03 |
| parked-fix | Engineering | fix/parked-fix | blocked | parked as wip; needs a redesign; wf_ddd | 2026-01-03 |
| sweep | QA | (current branch) | done | 3 confirmed | 2026-01-01 |
| <b>busy</b> | Engineering | fix/busy | in progress | investigating | 2026-01-04 |
`;
const scorecard = `| Cycle | Tasks | First-pass green | Blocked | Reverted | Overruled | Tokens |
|---|---|---|---|---|---|---|
| c1 | 1 (bug hunt) | n/a | 0 | | | 2.00m weighted of 10m (default) |
| c2 | 4 (bugfix) | 3 of 4 | 1 | 1 | | 6.00m weighted of 12m (owner) |

| Workflow | Runs | Agents (median) | Weighted per agent |
|---|---|---|---|
| daybook-bugfix | 4 | 18 | 84451 |
`;
const decisions = `| Date | Task | Department | Why | Serial/parallel |
|---|---|---|---|---|
| 2026-01-02 | held-fix | Engineering (daybook-bugfix) | Owner: "fix all" (bug hunt wf_x, item 2/4): Rolling back erases sign-in data. maxAgents 25 | serial |
| 2026-01-04 | push main | Board (owner instruction "Push main", executed by CEO) | pushed. Not deployed | serial |
| 2026-01-05 | merge fixes | Board (owner instruction, executed by CEO) | Owner: "merge the fixes". Merged 3 | serial |
`;

test('parseTables keeps a stray row above the header out of the real table', () => {
  const tables = parseTables(board);
  assert.equal(tables.length, 2);
  assert.deepEqual(tables[0].rows, []);
  assert.equal(tables[1].rows[0].Branch, 'fix/clean-fix', 'backticks are stripped');
  assert.equal(tables[1].rows.length, 6);
});

test('readNotebook classifies tasks for the owner', () => {
  const { tasks, cycles } = readNotebook({ board, scorecard, decisions });
  const kind = Object.fromEntries(tasks.map((t) => [t.task, t.kind]));
  assert.deepEqual(kind, { 'clean-fix': 'done', 'noted-fix': 'review', 'held-fix': 'decide', 'parked-fix': 'decide', sweep: 'done', '<b>busy</b>': 'running' });
  assert.equal(tasks.find((t) => t.task === 'noted-fix').severity, 'medium');
  assert.equal(tasks.find((t) => t.task === 'noted-fix').note, 'test misses the edge case');
  assert.deepEqual(cycles.map((c) => [c.tasks, c.spent, c.cap, c.green, c.of]), [[1, 2, 10, 0, 0], [4, 6, 12, 3, 4]]);
});

test('parseMergeSubjects reads plain, branch and pull-request merges only', () => {
  const set = parseMergeSubjects([
    'Merge fix/a', "Merge branch 'fix/b'", 'Merge pull request #3 from someone/feature/c',
    'Merge company/notebook', "Merge remote-tracking branch 'origin/main' into x", 'fix: not a merge',
  ].join('\n'));
  assert.deepEqual([...set].sort(), ['feature/c', 'fix/a', 'fix/b']);
});

test('briefing flags a held fix that reached main and counts the release pipeline', () => {
  const nb = readNotebook({ board, scorecard, decisions });
  const b = briefing(nb, { onMain: new Set(['fix/clean-fix', 'fix/noted-fix', 'fix/held-fix']), onGitHub: new Set(['fix/clean-fix']) });
  assert.deepEqual(b.decisions.map((d) => [d.title, d.urgent]), [['Held fix', true], ['Parked fix', false]]);
  assert.equal(b.decisions[0].ask, 'It was merged before your review. Check it before the next deploy.');
  assert.equal(b.decisions[0].problem, 'Rolling back erases sign-in data', 'plain words come from the decision log');
  assert.equal(b.decisions[1].ask, 'Choose a new approach, or drop it.');
  assert.deepEqual([b.fixes, b.finished, b.merged, b.onGitHub], [5, 2, 3, 1]);
  assert.equal(b.quality, 75);
  assert.equal(b.spent, 8);
  assert.equal(b.budget, 22);
  assert.equal(b.perFix, 4);
  assert.deepEqual(b.followUps.map((f) => f.title), ['Noted fix']);
});

test('briefing reports autonomy, trust and the owner approvals, newest first', () => {
  const b = briefing(readNotebook({ board, scorecard, decisions }), { onMain: new Set(), onGitHub: new Set() });
  assert.deepEqual(b.autonomy, { closed: 3, of: 5 }, 'running work is not settled, so it is left out');
  assert.deepEqual(b.trust, { reverted: 1, overruled: 0 });
  assert.equal(b.trend, null, 'one graded cycle is not a trend');
  assert.deepEqual(b.approvals, [
    { date: '2026-01-05', what: 'merge fixes', said: 'merge the fixes' },
    { date: '2026-01-04', what: 'push main', said: 'Push main' },
  ]);
});

test('briefing compares the latest graded cycle with the one before', () => {
  const card = `| Cycle | Tasks | First-pass green | Blocked | Reverted | Overruled | Tokens |
|---|---|---|---|---|---|---|
| a | 2 (bugfix) | 1 of 2 | 0 | | | 4.00m weighted of 10m (default) |
| hunt | 1 (bug hunt) | n/a | 0 | | | 3.00m weighted of 10m (default) |
| b | 4 (bugfix) | 4 of 4 | 0 | | 2 | 4.00m weighted of 10m (default) |
`;
  const b = briefing(readNotebook({ board: '', scorecard: card, decisions: '' }), { onMain: new Set(), onGitHub: new Set() });
  assert.deepEqual(b.trend, { last: { name: 'b', quality: 100, perTask: 1 }, prev: { name: 'a', quality: 50, perTask: 2 } });
  assert.equal(b.trust.overruled, 2);
  const html = render(b);
  assert.ok(html.includes('Up from 50% the cycle before'));
  assert.ok(html.includes('Down from 2.0m the cycle before'));
});

test('each decision offers the two commands its ask names', () => {
  const b = briefing(readNotebook({ board, scorecard, decisions }), { onMain: new Set(['fix/held-fix']), onGitHub: new Set() });
  assert.deepEqual(b.decisions.map((d) => [d.task, d.where, d.commands.map((c) => c.command)]), [
    ['held-fix', 'On main, not pushed', ['/daybook-company review held-fix', '/daybook-company revert held-fix']],
    ['parked-fix', 'Not merged', ['/daybook-company redesign parked-fix', '/daybook-company drop parked-fix']],
  ]);
  assert.ok(!b.decisions[0].evidence.includes('wf_'), 'run ids stay out of the evidence');
});

test('health is computed: a revert or a cycle near its cap replaces "healthy"', () => {
  const b = briefing(readNotebook({ board, scorecard, decisions }), { onMain: new Set(), onGitHub: new Set() });
  assert.deepEqual(b.health, ['1 change was reverted']);
  assert.ok(render(b).includes('Worth a look: 1 change was reverted.'));
  const hot = scorecard.replace('6.00m weighted of 12m', '11.50m weighted of 12m').replace('| 3 of 4 | 1 | 1 |', '| 3 of 4 | 1 | 0 |');
  assert.deepEqual(briefing(readNotebook({ board, scorecard: hot, decisions }), { onMain: new Set(), onGitHub: new Set() }).health,
    ['the latest cycle used 96% of its cap']);
});

test('briefing asks for a review, not a check, while the held fix is unmerged', () => {
  const b = briefing(readNotebook({ board, scorecard, decisions }), { onMain: new Set(), onGitHub: new Set() });
  assert.equal(b.decisions.find((d) => d.title === 'Held fix').ask, 'Review it before it is merged.');
});

test('render escapes notebook text and handles an empty notebook', () => {
  const marked = board.replace('| parked-fix | Engineering |', '| <img src=x>-fix | Eng<b>x</b> |');
  const html = render(briefing(readNotebook({ board: marked, scorecard, decisions }), { onMain: new Set(), onGitHub: new Set() }));
  assert.ok(html.includes('Two motions for the board.'));
  assert.ok(html.includes('1 task is in progress right now.'));
  assert.ok(html.includes('You said “Push main”'));
  assert.ok(html.includes('3 of 5 tasks closed on their own'));
  assert.ok(html.includes('&lt;img src=x&gt; fix') && !html.includes('<img src=x>'), 'decision titles are escaped');
  assert.ok(html.includes('Eng&lt;b&gt;x&lt;/b&gt;') && !html.includes('Eng<b>x</b>'), 'department names are escaped');
  const empty = render(briefing(readNotebook({ board: '', scorecard: '', decisions: '' }), { onMain: new Set(), onGitHub: new Set() }));
  assert.ok(empty.includes('No motions for the board.'));
  assert.ok(empty.includes('Everything else ran without you:'), 'an empty notebook raises no health issue');
  assert.ok(empty.includes('None yet'));
});

test('render loads only self-hosted fonts, and each one ships with its file and licence', () => {
  const html = render(briefing(readNotebook({ board, scorecard, decisions }), { onMain: new Set(), onGitHub: new Set() }));
  assert.ok(!/googleapis|gstatic/.test(html), 'no outside font requests');
  const used = [...new Set(html.match(/\/fonts\/[\w-]+\.woff2/g))];
  assert.deepEqual(used.sort(), ['/fonts/jetbrains-mono.woff2', '/fonts/public-sans.woff2']);
  for (const f of used) {
    assert.ok(existsSync(join(root, 'scripts', f)), `${f} is committed`);
    assert.ok(existsSync(join(root, 'scripts', 'fonts', `OFL-${f.slice(7, -6)}.txt`)), `${f} has its licence`);
  }
});

test('company-dashboard CLI refuses a dir without board.md', () => {
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'company-dashboard.mjs'), join(root, 'test')], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /no board\.md/);
});
