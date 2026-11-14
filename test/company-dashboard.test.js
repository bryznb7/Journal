import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { briefing, createDashboard, PAGES, parseMergeSubjects, parseTables, readNotebook, render, renderPage } from '../scripts/company-dashboard.mjs';

const root = join(import.meta.dirname, '..');

const board = `| stray-row | QA | (current branch) | done | left above the header | 2026-01-01 |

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

test('readNotebook classifies tasks for the owner, including a row written above the header', () => {
  const { tasks, cycles, rates } = readNotebook({ board, scorecard, decisions });
  const kind = Object.fromEntries(tasks.map((t) => [t.task, t.kind]));
  assert.deepEqual(kind, { 'stray-row': 'done', 'clean-fix': 'done', 'noted-fix': 'review', 'held-fix': 'decide', 'parked-fix': 'decide', sweep: 'done', '<b>busy</b>': 'running' });
  assert.deepEqual(tasks.filter((t) => t.stray).map((t) => [t.task, t.dept, t.updated]), [['stray-row', 'QA', '2026-01-01']]);
  assert.equal(tasks.find((t) => t.task === 'noted-fix').severity, 'medium');
  assert.equal(tasks.find((t) => t.task === 'noted-fix').note, 'test misses the edge case');
  assert.deepEqual(cycles.map((c) => [c.tasks, c.spent, c.cap, c.green, c.of]), [[1, 2, 10, 0, 0], [4, 6, 12, 3, 4]]);
  assert.deepEqual(cycles.map((c) => [c.work, c.blocked, c.capBy]), [['1 (bug hunt)', '0', 'default'], ['4 (bugfix)', '1', 'owner']]);
  assert.deepEqual(rates, [{ Workflow: 'daybook-bugfix', Runs: '4', 'Agents (median)': '18', 'Weighted per agent': '84451' }]);
});

test('readNotebook counts "2 low review findings" as a follow-up and links decision-log rows to their task', () => {
  const b2 = board.replace('green, committed abc123; wf_aaa', 'green, committed abc123; 2 low review findings; wf_aaa');
  const d2 = `${decisions}| 2026-01-06 | held-fix (review follow-up) | Engineering (daybook-bugfix) | Owner: "fix it" | serial |\n`;
  const { tasks } = readNotebook({ board: b2, scorecard, decisions: d2 });
  const clean = tasks.find((t) => t.task === 'clean-fix');
  assert.deepEqual([clean.kind, clean.severity, clean.note], ['review', 'low', '2 low review findings']);
  assert.deepEqual(tasks.find((t) => t.task === 'held-fix').log.map((d) => d.Task), ['held-fix', 'held-fix (review follow-up)']);
});

test('parseMergeSubjects reads plain, branch and pull-request merges only, with hash and date when given', () => {
  const merges = parseMergeSubjects([
    'Merge fix/a', "Merge branch 'fix/b'", 'Merge pull request #3 from someone/feature/c',
    'Merge company/notebook', "Merge remote-tracking branch 'origin/main' into x", 'fix: not a merge',
  ].join('\n'));
  assert.deepEqual([...merges.keys()].sort(), ['feature/c', 'fix/a', 'fix/b']);
  const dated = parseMergeSubjects('a2abf38\t2026-11-14\tMerge fix/x\nold1234\t2026-11-01\tMerge fix/x');
  assert.deepEqual(dated.get('fix/x'), { hash: 'a2abf38', date: '2026-11-14' }, 'the newest merge wins');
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

test('briefing reports autonomy, trust and every board action, newest first', () => {
  const b = briefing(readNotebook({ board, scorecard, decisions }), { onMain: new Set(), onGitHub: new Set() });
  assert.deepEqual(b.autonomy, { closed: 4, of: 6 }, 'running work is not settled, so it is left out');
  assert.deepEqual(b.trust, { reverted: 1, overruled: 0 });
  assert.equal(b.trend, null, 'one graded cycle is not a trend');
  assert.deepEqual(b.minutes.map(({ date, what, said, did }) => ({ date, what, said, did })), [
    { date: '2026-01-05', what: 'merge fixes', said: 'merge the fixes', did: 'Merged 3' },
    { date: '2026-01-04', what: 'push main', said: 'Push main', did: 'pushed. Not deployed' },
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
  assert.ok(html.includes('4 of 6 tasks closed on their own'));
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

// A notebook larger than every old slice: 7 board actions (the overview shows 5) and 6 cycles (the overview shows 4),
// with notebook text that must be escaped on every page.
const BAD = '<img src=x>';
const big = {
  board: `${board.trim()}\n| ${BAD}-task | Ops${BAD} | fix/bad | done | step ${BAD}; open low review: ${BAD} | 2026-02-01 |\n`,
  scorecard: `| Cycle | Tasks | First-pass green | Blocked | Reverted | Overruled | Tokens |
|---|---|---|---|---|---|---|
${[1, 2, 3, 4, 5, 6].map((i) => `| cycle-${i}${i === 6 ? BAD : ''} | 2 (bugfix) | ${i % 2} of 2 | ${i === 3 ? `1 (${BAD})` : 0} | | | ${i}.00m weighted of 10m (default) |`).join('\n')}

| Workflow | Runs | Agents (median) | Weighted per agent |
|---|---|---|---|
| wf-${BAD} | 3 | 12 | 50000 |
`,
  decisions: `${decisions.trim()}\n${[1, 2, 3, 4, 5].map((i) => `| 2026-02-0${i} | board-act-${i} | Board (owner instruction "Do ${i}", executed by CEO) | did ${i} ${BAD} | serial |`).join('\n')}\n`,
};
const bigBriefing = () => briefing(readNotebook(big), {
  onMain: new Map([['fix/clean-fix', { hash: 'abc1234', date: '2026-01-09' }]]), onGitHub: new Map(),
});

test('every page renders, marks its own tab and escapes notebook text', () => {
  const b = bigBriefing();
  for (const path of Object.keys(PAGES)) {
    const html = renderPage(path, b);
    assert.ok(html.includes(`<a href="${path}" aria-current="page">`), `${path} marks its tab`);
    assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1, `${path} marks one tab only`);
    assert.ok(!html.includes(BAD), `${path} escapes notebook text`);
    assert.ok(/<h1 id="page-h">/.test(html), `${path} has its headline`);
  }
  assert.equal(renderPage('/nope', b), null);
});

test('section pages show every row, not the overview slice', () => {
  const b = bigBriefing();
  const page = (p) => renderPage(p, b);
  for (const i of [1, 2, 3, 4, 5]) assert.ok(page('/minutes').includes(`Do ${i}`), `minute ${i}`);
  assert.equal((page('/minutes').match(/class="min"/g) ?? []).length, 7, 'all 7 board actions');
  assert.equal((page('/').match(/class="min"/g) ?? []).length, 5, 'the overview keeps five');
  assert.ok(page('/').includes('Latest 5 of 7'));
  for (const p of ['/spend', '/trust']) for (const i of [1, 2, 3, 4, 5]) assert.ok(page(p).includes(`cycle-${i}`), `${p} cycle ${i}`);
  assert.ok(page('/spend').includes('wf-&lt;img src=x&gt;') && page('/spend').includes('50,000'), 'the workflow rates table');
  assert.ok(page('/trust').includes('Up from 0%') && page('/trust').includes('Down from 50%'), 'each cycle compared with the one before');
  assert.ok(page('/release').includes('abc1234') && page('/release').includes('9 Jan'), 'merge commit and date');
  assert.ok(page('/tasks').includes('written above the board’s header row'), 'the stray row is a task');
  assert.ok(page('/tasks').includes('id="task-held-fix"') && page('/tasks').includes('Rolling back erases sign-in data'), 'decision-log entries per task');
  assert.ok(page('/agenda').includes('wf_ccc'), 'the full step reached, run id included');
  assert.ok(page('/follow-ups').includes('Not merged'));
  assert.ok(page('/departments').includes('Ops&lt;img src=x&gt;'));
});

test('every page handles an empty notebook', () => {
  const b = briefing(readNotebook({ board: '', scorecard: '', decisions: '' }), { onMain: new Set(), onGitHub: new Set() });
  const expected = {
    '/agenda': 'Nothing is waiting for the board.', '/release': 'No fix or feature branches on the board yet.', '/spend': 'No cycles recorded yet.',
    '/trust': 'No cycles recorded yet.', '/departments': 'No assignments yet.', '/minutes': 'No board actions recorded yet.',
    '/follow-ups': 'No open follow-ups.', '/tasks': 'No tasks on the board yet.',
  };
  for (const [path, text] of Object.entries(expected)) assert.ok(renderPage(path, b).includes(text), `${path}: ${text}`);
});

test('the server answers every page with 200, fonts with woff2 and anything else with 404', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'daybook-dash-'));
  for (const f of ['board', 'scorecard', 'decisions']) writeFileSync(join(dir, `${f}.md`), big[f]);
  const server = createDashboard(dir);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const path of Object.keys(PAGES)) {
      const res = await fetch(base + path);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get('content-type'), /text\/html/);
      assert.ok(!(await res.text()).includes(BAD), `${path} over HTTP is escaped`);
    }
    assert.equal((await fetch(`${base}/fonts/public-sans.woff2`)).headers.get('content-type'), 'font/woff2');
    for (const path of ['/nope', '/agenda/', '/fonts/../board.md', '/tasks.html']) assert.equal((await fetch(base + path)).status, 404, path);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('company-dashboard CLI refuses a dir without board.md', () => {
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'company-dashboard.mjs'), join(root, 'test')], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /no board\.md/);
});
