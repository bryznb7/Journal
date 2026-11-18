import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// Runs the .claude/workflows scripts against stub agents: control flow, model tiers and guards, no real agents or tokens.
const dir = join(import.meta.dirname, '..', '.claude', 'workflows');
const files = readdirSync(dir).filter((file) => file.endsWith('.js')).sort();
// Windows checkouts with core.autocrlf get CRLF; the structural checks below match on \n.
const source = (file) => readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

// Builds a schema-valid answer. empty: first enum, no items; fill: one item, booleans true; deep: steer into rare branches.
const PREFERRED = ['large', 'stale', 'done', 'fail', 'high'];
function fake(schema, mode, key) {
  if (schema.enum) return (mode === 'deep' && schema.enum.find((value) => PREFERRED.includes(value))) || schema.enum[0];
  if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties || {}).map(([k, v]) => [k, fake(v, mode, k)]));
  if (schema.type === 'array') return mode === 'empty' ? [] : [fake(schema.items, mode)];
  if (schema.type === 'boolean') return mode === 'deep' ? !['refuted', 'empty'].includes(key) : mode === 'fill';
  if (schema.type === 'number') return 12;
  return 'x';
}

async function runWorkflow(file, args, { mode = 'empty', respond = () => undefined, nested } = {}) {
  // Like the real runtime, meta is not visible to the script body: a stray `meta.` reference must throw here too.
  const body = source(file).replace(/^export const meta/m, 'const __workflowMetadata');
  const script = new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'workflow', 'args', 'budget', body);
  const calls = [];
  const agent = async (prompt, options = {}) => {
    calls.push({ prompt, ...options });
    assert.ok(calls.length <= 200, `${file}: runaway agent loop`);
    const answer = respond(options);
    if (answer !== undefined) return answer;
    return options.schema ? fake(options.schema, mode) : 'ok';
  };
  // Like the runtime, a thunk or stage that throws resolves to null instead of rejecting the call.
  const parallel = (thunks) => Promise.all(thunks.map((thunk) => Promise.resolve().then(thunk).catch(() => null)));
  const pipeline = (items, ...stages) => Promise.all(items.map(async (item, index) => {
    let value = item;
    try {
      for (const stage of stages) value = await stage(value, item, index);
      return value;
    } catch {
      return null;
    }
  }));
  const nestedCalls = [];
  const workflow = async (ref, nestedArgs) => {
    nestedCalls.push({ path: ref.scriptPath, args: nestedArgs });
    return nested || { green: true, checks: [], preExisting: [], confirmed: [], agentsUsed: 3 };
  };
  const out = await script(agent, parallel, pipeline, () => {}, () => {}, workflow, args, { total: null });
  const tiers = (label) => calls.filter((call) => call.label === label).map((call) => `${call.model}/${call.effort}`);
  const byPrefix = (prefix) => calls.filter((call) => call.label.startsWith(prefix)).map((call) => `${call.label}=${call.model}/${call.effort}`);
  return { out, calls, nestedCalls, tiers, byPrefix };
}

// Retro consolidates lessons and the CEO eval tests planning only; neither reads lessons or runs a retro step.
const NO_LESSONS = ['daybook-retro.js', 'daybook-ceo-eval.js'];
const EVAL_CASE = { id: 'one', request: 'fix the streak bug', context: { capRemaining: 1000 }, expect: { workflows: ['daybook-bugfix'], asks: false } };
const smokeArgs = (retro) => ({
  allowDirty: true, retro, fix: true, build: true, rounds: 2, request: 'add tags', bug: 'streak off by one',
  plan: 'docs/superpowers/plans/x.md', spec: 'docs/superpowers/plans/x.md', cases: [EVAL_CASE, { ...EVAL_CASE, id: 'two' }],
});
const highFinding = { severity: 'high', file: 'a.go', line: 1, title: 't', failureScenario: 's', fix: 'f' };
// Empty discovery must stop the run rather than report an all-clear.
const EMPTY_DISCOVERY_ERRORS = { 'daybook-contract-sync.js': /route discovery failed/, 'daybook-docs-drift.js': /no sections found/ };

test('every workflow declares meta first, named after its file, with every phase it uses', () => {
  assert.equal(files.length, 11);
  for (const file of files) {
    const text = source(file);
    assert.ok(text.startsWith('export const meta = {'), `${file}: meta must come first`);
    assert.match(text, new RegExp(`name: '${file.replace(/\.js$/, '')}'`), `${file}: meta.name must match the file`);
    const declared = [...text.slice(0, text.indexOf('\n}\n')).matchAll(/title: '([^']+)'/g)].map((match) => match[1]);
    const used = [...text.matchAll(/phase(?:\(|: )'([^']+)'/g)].map((match) => match[1]);
    for (const title of used) assert.ok(declared.includes(title), `${file}: phase '${title}' missing from meta.phases`);
    const body = text.slice(text.indexOf('\n}\n'));
    assert.doesNotMatch(body, /\bmeta\./, `${file}: the runtime does not expose meta to the script body`);
    if (body.includes('WORKFLOW')) assert.match(body, new RegExp(`const WORKFLOW = '${file.replace(/\.js$/, '')}'`), `${file}: WORKFLOW must match its name`);
  }
});

test('nested workflows load by path, because the name registry can hold a stale copy', () => {
  for (const file of files) {
    const text = source(file);
    assert.doesNotMatch(text, /workflow\(\s*['"`]/, `${file}: call nested workflows with { scriptPath }, not by name`);
    for (const [, path] of text.matchAll(/workflow\(\{ scriptPath: '([^']+)' \}/g)) {
      assert.match(path, /^\.claude\/workflows\/daybook-[a-z-]+\.js$/, `${file}: nested scriptPath must be repo-relative`);
      assert.ok(files.includes(path.split('/').pop()), `${file}: nested workflow ${path} does not exist`);
    }
  }
});

test('the helper blocks copied into each workflow stay identical', () => {
  const block = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)) + end.length);
  const tierBlocks = files.map((file) => block(source(file), 'const tier = label', "const plain = (prompt, opts) => agent(prompt, tiered(opts))\n"));
  const lessonFiles = files.filter((file) => !NO_LESSONS.includes(file));
  const lessonBlocks = lessonFiles.map((file) => block(source(file), '// Cross-run learning', "{ ...tier('retro'), label: 'retro', phase: 'Retro' },\n)\n"));
  for (const [i, file] of files.entries()) assert.equal(tierBlocks[i], tierBlocks[0], `tier helpers differ between ${files[0]} and ${file}`);
  for (const [i, file] of lessonFiles.entries()) assert.equal(lessonBlocks[i], lessonBlocks[0], `lessons/retro helpers differ between ${lessonFiles[0]} and ${file}`);
});

test('every workflow completes in every stub mode with explicit tiers, lessons and retro', async () => {
  for (const file of files) {
    for (const mode of ['empty', 'fill', 'deep']) {
      for (const retro of [true, false]) {
        const name = `${file} mode=${mode} retro=${retro}`;
        const nested = mode === 'empty' ? undefined : { green: true, checks: [], preExisting: [], confirmed: [highFinding] };
        if (mode === 'empty' && EMPTY_DISCOVERY_ERRORS[file]) {
          await assert.rejects(runWorkflow(file, smokeArgs(retro), { mode }), EMPTY_DISCOVERY_ERRORS[file], name);
          continue;
        }
        const { out, calls } = await runWorkflow(file, smokeArgs(retro), { mode, nested });
        assert.ok(out && typeof out === 'object', `${name}: returns an object`);
        for (const call of calls) assert.ok(call.model && call.effort, `${name}: ${call.label} has no explicit model/effort`);
        if (NO_LESSONS.includes(file)) continue;
        for (const call of calls.filter((c) => c.label !== 'retro')) assert.match(call.prompt, /workflow-lessons\.md/, `${name}: ${call.label} skips the lessons file`);
        assert.equal(calls.at(-1).label === 'retro', retro, `${name}: retro must run last exactly when enabled`);
        assert.equal('lesson' in out, retro, name);
      }
    }
  }
});

test('an unknown agent label throws instead of inheriting session settings', () => {
  const text = source('daybook-verify.js');
  const tier = new Function(`${text.slice(text.indexOf('const TIERS'), text.indexOf('// Agent cap'))}return tier;`)();
  assert.throws(() => tier('mystery'), /no model tier/);
  assert.deepEqual(tier('fix:hard:round9'), { model: 'opus', effort: 'high' });
});

// Clean-tree guard: the agent only lists paths; the script decides.
const PLAN = 'docs/superpowers/plans/2026-10-23-tags.md';
const BACKSLASH_LESSONS = ['.claude', 'workflow-lessons.md'].join(String.fromCharCode(92));
// daybook-spec reports absolute Windows paths; git status reports repo-relative ones.
const ABSOLUTE_PLAN = ['C:', 'Users', 'someone', 'Journal', ...PLAN.split('/')].join(String.fromCharCode(92));
const guardCases = [
  ['feature runs on a clean tree', 'daybook-feature.js', 'add tags', [], false],
  ['feature refuses other uncommitted work', 'daybook-feature.js', 'add tags', ['apps/api/internal/daily/daily.go'], true],
  ['feature plan run allows its plan, spec and lessons', 'daybook-feature.js', { plan: PLAN }, [PLAN, 'docs/superpowers/specs/2026-10-23-tags-design.md', '.claude/workflow-lessons.md'], false],
  ['feature plan run still refuses code changes', 'daybook-feature.js', { plan: PLAN }, [PLAN, 'apps/web/lib/api.ts'], true],
  ['feature accepts an absolute Windows plan path', 'daybook-feature.js', { plan: ABSOLUTE_PLAN }, [PLAN, 'docs/superpowers/specs/2026-10-23-tags-design.md'], false],
  ['feature with an absolute plan path still refuses code changes', 'daybook-feature.js', { plan: ABSOLUTE_PLAN }, [PLAN, 'apps/api/a.go'], true],
  ['feature without a plan refuses spec files', 'daybook-feature.js', 'add tags', ['docs/superpowers/specs/a.md'], true],
  ['feature normalizes Windows paths', 'daybook-feature.js', 'add tags', [BACKSLASH_LESSONS], false],
  ['bugfix refuses a plan file', 'daybook-bugfix.js', 'streak off by one', [PLAN], true],
  ['bugfix allows the lessons file', 'daybook-bugfix.js', 'streak off by one', [BACKSLASH_LESSONS], false],
];
for (const [name, file, args, paths, refused] of guardCases) {
  test(`clean-tree guard: ${name}`, async () => {
    const { out, calls } = await runWorkflow(file, args, { respond: (o) => (o.label === 'clean-check' ? { paths } : undefined) });
    assert.equal(out.status === 'refused', refused);
    if (refused) assert.deepEqual(calls.map((call) => call.label), ['clean-check'], 'a refusal runs nothing else, not even retro');
    assert.equal(`${calls[0].model}/${calls[0].effort}`, 'haiku/low');
  });
}

// Auto-commit: only verified work from a clean start is committed, on a branch, never pushed.
const cleanStart = (o) => (o.label === 'clean-check' ? { paths: [] } : undefined);
const commitCalls = (calls) => calls.filter((call) => call.label === 'commit');

test('feature commits verified work from a clean tree, branching off main and never pushing', async () => {
  const { calls, out } = await runWorkflow('daybook-feature.js', { request: 'x', retro: false }, { respond: cleanStart });
  const [commit, ...extra] = commitCalls(calls);
  assert.equal(extra.length, 0);
  assert.equal(`${commit.model}/${commit.effort}`, 'sonnet/low');
  assert.match(commit.prompt, /is main or master, first create and switch to feature\//);
  assert.match(commit.prompt, /Never push, amend, or pass --no-verify/);
  assert.match(commit.prompt, /leave only \.claude\/workflow-lessons\.md unstaged/);
  assert.match(commit.prompt, /Co-Authored-By: Claude Opus 5\.5 <noreply@anthropic\.com>/);
  assert.equal(typeof out.commit, 'object');
});

for (const [name, args, nested, reason] of [
  ['commit: false', { commit: false }, undefined, /commit: false/],
  ['allowDirty', { allowDirty: true }, undefined, /allowDirty/],
  ['checks that are not green', {}, { green: false, checks: [], confirmed: [] }, /not green/],
]) {
  test(`feature does not commit with ${name}`, async () => {
    const { calls, out } = await runWorkflow('daybook-feature.js', { request: 'x', retro: false, ...args }, { respond: cleanStart, nested });
    assert.equal(commitCalls(calls).length, 0);
    assert.match(out.commit, reason);
  });
}

test('bugfix commits on a fix branch, but not while a critical or high finding is open', async () => {
  const respond = (o) => (o.label === 'clean-check' ? { paths: [] }
    : o.label === 'triage' ? { difficulty: 'medium', reason: 'r', likelyLayers: [] }
    : o.label.startsWith('investigate') ? hypothesis : o.label.startsWith('repro') ? reproduced : undefined);
  const clean = await runWorkflow('daybook-bugfix.js', { bug: 'b', retro: false }, { respond, nested: { green: true, checks: [], confirmed: [] } });
  assert.match(commitCalls(clean.calls)[0].prompt, /first create and switch to fix\//);
  const blocked = await runWorkflow('daybook-bugfix.js', { bug: 'b', retro: false }, { respond, nested: { green: true, checks: [], confirmed: [highFinding] } });
  assert.equal(commitCalls(blocked.calls).length, 0);
  assert.match(blocked.out.commit, /1 confirmed critical\/high review finding/);
});

test('clean-tree guard: allowDirty skips the check', async () => {
  const { calls } = await runWorkflow('daybook-feature.js', { request: 'x', allowDirty: true }, { respond: (o) => (o.label === 'clean-check' ? { paths: ['a.go'] } : undefined) });
  assert.ok(!calls.some((call) => call.label === 'clean-check'));
});

// Difficulty routing: the rating goes into the label and selects the tier.
const quiet = { allowDirty: true, retro: false };
const done = { status: 'done', summary: 'ok', filesChanged: [], testsRun: '1/1' };
const blocked = { status: 'blocked', summary: 'stuck', filesChanged: [], testsRun: '' };
const planWith = (difficulty) => ({ summary: 's', size: 'small', steps: [{ layer: 'store', task: 't', files: ['a.go'], tests: 't', difficulty }], acceptance: [], openQuestions: [] });
const hypothesis = { found: true, rootCause: 'c', evidence: 'e', confidence: 'high', testPlan: 't' };
const reproduced = { testFile: 't', testName: 'n', command: 'c', failsForRightReason: true, output: '' };
const failingWith = (...difficulties) => ({ checks: [{ name: 'go', status: 'fail', failures: difficulties.map((difficulty) => ({ detail: 'x', causedByChange: true, difficulty })) }] });

const featureRun = (difficulty, impl) => runWorkflow('daybook-feature.js', { ...quiet, request: 'x' }, {
  respond: (o) => (o.label === 'scout' ? planWith(difficulty) : o.label.startsWith('impl') ? impl() : undefined),
});
const blockedOnce = () => { let n = 0; return () => (n++ ? done : blocked); };

test('feature step difficulty picks the builder tier', async () => {
  assert.deepEqual((await featureRun('easy', () => done)).tiers('impl:easy:store'), ['sonnet/medium']);
  assert.deepEqual((await featureRun('weird', () => done)).tiers('impl:medium:store'), ['sonnet/high']);
});

test('a blocked feature step escalates one tier, capped at opus/high', async () => {
  const medium = await featureRun('medium', blockedOnce());
  assert.deepEqual(medium.tiers('impl:medium:store'), ['sonnet/high']);
  assert.deepEqual(medium.tiers('impl:medium:store:escalated'), ['opus/high']);
  assert.deepEqual(medium.out.escalated, ['store (medium)']);
  const hard = await featureRun('hard', blockedOnce());
  assert.deepEqual(hard.tiers('impl:hard:store'), ['opus/high']);
  assert.deepEqual(hard.tiers('impl:hard:store:escalated'), ['opus/high']);
  assert.deepEqual((await featureRun('medium', () => done)).out.escalated, []);
});

test('verify sizes each fix for the hardest failure and escalates the last round', async () => {
  const verifyRun = (failing) => runWorkflow('daybook-verify.js', { fix: true, retro: false }, { respond: (o) => (o.label.startsWith('check') ? failing : undefined) });
  const easy = await verifyRun(failingWith('easy'));
  assert.deepEqual([easy.tiers('fix:easy:round1')[0], easy.tiers('fix:easy:round2')[0]], ['sonnet/medium', 'opus/high']);
  assert.equal(easy.calls.filter((call) => call.label.startsWith('check')).length, 3, 'the last action is a check');
  assert.equal(easy.out.escalatedFix, true);
  const hard = await verifyRun(failingWith('hard'));
  assert.deepEqual([hard.tiers('fix:hard:round1')[0], hard.tiers('fix:hard:round2')[0]], ['opus/high', 'opus/high']);
  assert.deepEqual((await verifyRun(failingWith('easy', 'hard'))).tiers('fix:hard:round1'), ['opus/high']);
});

test('an easy bug investigates only the likely layer on cheap tiers', async () => {
  const { byPrefix, out } = await runWorkflow('daybook-bugfix.js', { ...quiet, bug: 'b' }, {
    respond: (o) => (o.label === 'triage' ? { difficulty: 'easy', reason: 'r', likelyLayers: ['web'] }
      : o.label.startsWith('investigate') ? hypothesis : o.label.startsWith('repro') ? reproduced : undefined),
  });
  assert.deepEqual(byPrefix('investigate'), ['investigate:easy:web=sonnet/medium']);
  assert.deepEqual(byPrefix('repro'), ['repro:easy:1=sonnet/medium']);
  assert.deepEqual(byPrefix('fix'), ['fix:easy=sonnet/medium']);
  assert.equal(out.difficulty, 'easy');
});

test('a bug rated easy that finds nothing is re-rated and investigated everywhere', async () => {
  const { byPrefix, out } = await runWorkflow('daybook-bugfix.js', { ...quiet, bug: 'b' }, {
    respond: (o) => (o.label === 'triage' ? { difficulty: 'easy', reason: 'r', likelyLayers: ['web'] }
      : o.label.startsWith('investigate:easy') ? { ...hypothesis, found: false } : o.label.startsWith('investigate') ? hypothesis : undefined),
  });
  assert.equal(byPrefix('investigate:medium').length, 3);
  assert.ok(byPrefix('investigate:medium').every((entry) => entry.endsWith('sonnet/high')));
  assert.equal(out.difficulty, 'easy -> medium');
});

test('a bug given as hard skips triage and uses opus throughout', async () => {
  const { byPrefix, tiers } = await runWorkflow('daybook-bugfix.js', { ...quiet, bug: 'b', difficulty: 'hard' }, {
    respond: (o) => (o.label.startsWith('investigate') ? hypothesis : undefined),
  });
  assert.equal(byPrefix('triage').length, 0);
  assert.ok(byPrefix('investigate:hard').every((entry) => entry.endsWith('opus/high')));
  assert.deepEqual(tiers('judge:hard'), ['opus/high']);
  assert.deepEqual([1, 2, 3].map((n) => tiers(`repro:hard:${n}`)[0]), ['opus/high', 'opus/high', 'opus/high']);
  const notFound = await runWorkflow('daybook-bugfix.js', { ...quiet, bug: 'b', difficulty: 'hard' }, {
    respond: (o) => (o.label.startsWith('investigate') ? { ...hypothesis, found: false } : undefined),
  });
  assert.equal(notFound.out.status, 'not-found');
  assert.equal(notFound.byPrefix('investigate').length, 3, 'hard is the ceiling: no second round');
});

test('review finder tiers follow diff difficulty and lens; skeptics follow severity', async () => {
  const expected = { easy: ['sonnet/medium', 'sonnet/medium'], medium: ['opus/medium', 'sonnet/high'], hard: ['opus/high', 'opus/medium'] };
  for (const [difficulty, want] of Object.entries(expected)) {
    const { tiers, calls, out } = await runWorkflow('daybook-review.js', { retro: false }, {
      respond: (o) => (o.label === 'scope' ? { diffCommand: 'git diff', files: ['a.go'], layers: ['api'], empty: false, difficulty }
        : o.label.endsWith(':tenant') ? { findings: [highFinding] } : o.label.endsWith(':tests') ? { findings: [{ ...highFinding, severity: 'low' }] } : undefined),
    });
    assert.deepEqual([tiers(`find:${difficulty}:tenant`)[0], tiers(`find:${difficulty}:correctness`)[0]], want, difficulty);
    assert.deepEqual(calls.filter((c) => c.label.startsWith('verify:high')).map((c) => `${c.model}/${c.effort}`), ['opus/high', 'opus/high', 'opus/high']);
    assert.deepEqual(calls.filter((c) => c.label.startsWith('verify:low')).map((c) => `${c.model}/${c.effort}`), ['sonnet/medium']);
    assert.equal(out.difficulty, difficulty);
  }
});

test('spec depth scales with request difficulty', async () => {
  const specRun = (difficulty) => runWorkflow('daybook-spec.js', { request: 'x', difficulty, retro: false });
  const easy = await specRun('easy');
  assert.equal(easy.byPrefix('approach').length + easy.byPrefix('judge').length, 0);
  assert.deepEqual(easy.byPrefix('critic').sort(), ['critic:easy:security=sonnet/medium', 'critic:easy:testability=sonnet/medium']);
  assert.deepEqual([easy.tiers('draft:easy')[0], easy.tiers('plan:easy')[0]], ['sonnet/high', 'sonnet/high']);
  assert.equal(easy.out.approach, 'skipped (easy)');
  const medium = await specRun('medium');
  assert.deepEqual([medium.tiers('critic:medium:security')[0], medium.tiers('critic:medium:product')[0]], ['opus/medium', 'sonnet/high']);
  assert.equal(medium.byPrefix('approach').length, 3);
  const hard = await specRun('hard');
  assert.ok(hard.byPrefix('approach').every((entry) => entry.endsWith('opus/medium')));
  assert.deepEqual([hard.tiers('judge:hard')[0], hard.tiers('draft:hard')[0]], ['opus/high', 'opus/high']);
  const triaged = await runWorkflow('daybook-spec.js', { request: 'x', retro: false }, { respond: (o) => (o.label === 'triage' ? { difficulty: 'hard', reason: 'r' } : undefined) });
  assert.deepEqual(triaged.tiers('triage'), ['sonnet/low']);
  assert.equal(triaged.out.difficulty, 'hard');
});

test('spec asks what was missed until a round finds nothing, then builds only on feature: true', async () => {
  // Rounds 1 and 2 find a miss, round 3 finds none.
  let round = 0;
  const respond = (o) => (o.label.startsWith('gap:') ? { uncovered: ++round < 3 ? ['miss'] : [] } : undefined);
  const built = await runWorkflow('daybook-spec.js', { request: 'x', difficulty: 'easy', feature: true, retro: false }, { respond });
  assert.deepEqual(built.out.gapsPerRound, [1, 1, 0]);
  assert.equal(built.out.gapsDry, true);
  assert.deepEqual(built.byPrefix('gap-fix'), ['gap-fix:easy:1=sonnet/high', 'gap-fix:easy:2=sonnet/high']);
  assert.deepEqual(built.tiers('gap:1'), ['opus/high']);
  assert.deepEqual(built.nestedCalls.map((c) => [c.path, c.args.plan]), [['.claude/workflows/daybook-feature.js', 'x']]);

  round = 0;
  const specOnly = await runWorkflow('daybook-spec.js', { request: 'x', difficulty: 'easy', retro: false }, { respond });
  assert.equal(specOnly.nestedCalls.length, 0);

  // Never dry within the cap: no build even when asked.
  const stuck = await runWorkflow('daybook-spec.js', { request: 'x', difficulty: 'easy', feature: true, gapRounds: 2, retro: false }, { mode: 'fill' });
  assert.deepEqual(stuck.out.gapsPerRound, [1, 1]);
  assert.equal(stuck.nestedCalls.length, 0);
  assert.match(stuck.out.feature, /skipped/);
});

test('bug-hunt hunters follow area difficulty', async () => {
  const areas = { areas: [{ name: 'auth', paths: ['a'], focus: 'f', difficulty: 'hard' }, { name: 'styles', paths: ['s'], focus: 'f', difficulty: 'easy' }] };
  const { tiers } = await runWorkflow('daybook-bug-hunt.js', { rounds: 1, retro: false }, { respond: (o) => (o.label === 'map' ? areas : undefined) });
  assert.deepEqual([tiers('hunt:hard:auth:r1')[0], tiers('hunt:easy:styles:r1')[0]], ['opus/medium', 'sonnet/low']);
});

test('retro: false reaches every nested workflow run, and nested runs keep their default otherwise', async () => {
  const runs = [
    ['daybook-feature.js', { request: 'x' }, 'fill'],
    ['daybook-bugfix.js', { bug: 'b' }, 'fill'],
    // deep mode leaves a mismatch unrefuted, so contract-sync reaches its fix-then-verify path.
    ['daybook-contract-sync.js', { fix: true }, 'deep'],
  ];
  for (const [file, base, mode] of runs) {
    const off = await runWorkflow(file, { ...base, allowDirty: true, retro: false }, { mode });
    assert.ok(off.nestedCalls.length > 0, `${file}: expected nested runs`);
    for (const call of off.nestedCalls) assert.equal(call.args?.retro, false, `${file} -> ${call.path}`);
    const on = await runWorkflow(file, { ...base, allowDirty: true }, { mode });
    for (const call of on.nestedCalls) assert.notEqual(call.args?.retro, false, `${file} -> ${call.path}`);
  }
});

test('maxAgents stops a run and says so', async () => {
  for (const file of files) {
    const { out, calls } = await runWorkflow(file, { ...smokeArgs(false), maxAgents: 1 }, { mode: 'deep' });
    assert.ok(calls.length <= 1, `${file}: started ${calls.length} agents under maxAgents 1`);
    assert.equal(out.capped?.limit, 1, `${file}: capped.limit`);
    assert.ok(out.capped.skipped > 0, `${file}: capped.skipped`);
    assert.equal(out.agentsUsed, calls.length, `${file}: agentsUsed`);
  }
});

test('maxAgents: 0 starts no agent', async () => {
  for (const file of files) {
    const { out, calls } = await runWorkflow(file, { ...smokeArgs(false), maxAgents: 0 }, { mode: 'fill' });
    assert.equal(calls.length, 0, file);
    assert.equal(out.capped?.used, 0, file);
  }
});

test('without maxAgents nothing is capped and every agent is counted', async () => {
  for (const file of files) {
    const { out, calls, nestedCalls } = await runWorkflow(file, smokeArgs(false), { mode: 'fill' });
    assert.equal(out.capped, undefined, file);
    assert.equal(out.agentsUsed, calls.length + 3 * nestedCalls.length, `${file}: agentsUsed counts own agents plus nested runs'`);
    for (const call of nestedCalls) assert.equal(call.args?.maxAgents, undefined, `${file} -> ${call.path}`);
  }
});

test('nested runs get the remaining allowance', async () => {
  for (const [file, base] of [['daybook-feature.js', { request: 'x' }], ['daybook-bugfix.js', { bug: 'b' }]]) {
    const { nestedCalls } = await runWorkflow(file, { ...base, allowDirty: true, retro: false, maxAgents: 50 }, { mode: 'fill' });
    assert.ok(nestedCalls.length > 0, file);
    for (const call of nestedCalls) assert.ok(Number.isInteger(call.args.maxAgents) && call.args.maxAgents < 50, `${file} -> ${call.path}: ${call.args.maxAgents}`);
  }
});

test('retro does not count toward the cap and is skipped when the run was capped', async () => {
  const free = await runWorkflow('daybook-verify.js', smokeArgs(true), { mode: 'fill' });
  assert.equal(free.out.agentsUsed, free.calls.length - 1);
  const capped = await runWorkflow('daybook-verify.js', { ...smokeArgs(true), maxAgents: 1 }, { mode: 'fill' });
  assert.ok(!capped.calls.some((call) => call.label === 'retro'));
});

test('no workflow tier runs above high effort (owner cap: Opus high, never Fable)', () => {
  for (const file of files) {
    assert.doesNotMatch(source(file), /effort:\s*'(xhigh|max)'/, `${file} has a tier above high`);
    assert.doesNotMatch(source(file), /model:\s*'fable'/i, `${file} uses Fable`);
  }
});

test('review, bug-hunt and security finders and verifiers run read-only', async () => {
  for (const file of ['daybook-review.js', 'daybook-bug-hunt.js', 'daybook-security.js']) {
    const { calls } = await runWorkflow(file, smokeArgs(true), { mode: 'deep', nested: undefined });
    const readOnly = calls.filter((call) => /^(find|verify|hunt|judge|vote):/.test(call.label));
    assert.ok(readOnly.length > 0, `${file}: expected finder/verifier agents`);
    for (const call of readOnly) assert.equal(call.agentType, 'Explore', `${file}: ${call.label}`);
    for (const call of calls.filter((c) => ['scope', 'map', 'retro'].includes(c.label))) assert.equal(call.agentType, undefined, `${file}: ${call.label}`);
  }
});

// CEO eval: plain-code grading of the planner's JSON plan; stub agents return a fixed plan per case.
const plan = (over = {}) => ({ tasks: [{ department: 'Engineering', workflow: 'daybook-bugfix', files: ['apps/web/lib/a.ts'], summary: 'fix it' }], order: 'serial', questions: [], forOwner: [], estimate: 500, ...over });
const evalRun = (cases, plans) => runWorkflow('daybook-ceo-eval.js', { cases }, { respond: (o) => plans[o.label.slice('case:'.length)] });
const failuresOf = async (c, p) => (await evalRun([c], { [c.id]: p })).out.rows[0].failures.join(' | ');

test('ceo-eval passes a plan that matches its case', async () => {
  const { out, calls } = await evalRun([EVAL_CASE], { one: plan() });
  assert.equal(out.pass, true);
  assert.deepEqual(out.rows, [{ id: 'one', pass: true, failures: [] }]);
  assert.match(calls[0].prompt, /planning\.md/);
  assert.deepEqual(calls.map((call) => `${call.label}=${call.model}/${call.effort}`), ['case:one=opus/high']);
});

test('ceo-eval fails routing, order, clarifying and budget separately', async () => {
  assert.match(await failuresOf(EVAL_CASE, plan({ tasks: [{ ...plan().tasks[0], workflow: 'daybook-feature' }] })), /^routing/);
  assert.match(await failuresOf(EVAL_CASE, plan({ questions: ['which bug?'] })), /^clarifying/);
  assert.match(await failuresOf({ ...EVAL_CASE, expect: { workflows: [], asks: true } }, plan()), /routing.*\| clarifying/);
  assert.match(await failuresOf(EVAL_CASE, plan({ estimate: 5000 })), /^budget/);
  const two = { ...EVAL_CASE, expect: { workflows: ['daybook-bugfix', 'daybook-bugfix'], order: 'parallel', asks: false } };
  const disjoint = [plan().tasks[0], { ...plan().tasks[0], files: ['apps/web/e2e/b.spec.ts'] }];
  assert.equal(await failuresOf(two, plan({ tasks: disjoint, order: 'parallel' })), '');
  assert.match(await failuresOf(two, plan({ tasks: disjoint, order: 'serial' })), /^order/);
  const three = { ...two, expect: { ...two.expect, workflows: ['daybook-bugfix', 'daybook-bugfix', 'daybook-bugfix'] } };
  assert.match(await failuresOf(three, plan({ tasks: [...disjoint, { ...disjoint[0], files: ['c.go'] }], order: 'parallel' })), /more than 2/);
});

test('ceo-eval treats a shared directory prefix as overlap', async () => {
  const two = { ...EVAL_CASE, expect: { workflows: ['daybook-bugfix', 'daybook-bugfix'], asks: false } };
  const tasks = [{ ...plan().tasks[0], files: ['apps/api/internal/auth'] }, { ...plan().tasks[0], files: [['apps', 'api', 'internal', 'auth', 'limiter.go'].join(String.fromCharCode(92))] }];
  assert.match(await failuresOf(two, plan({ tasks, order: 'parallel' })), /share files/);
  assert.equal(await failuresOf(two, plan({ tasks, order: 'serial' })), '');
  const neighbours = [{ ...plan().tasks[0], files: ['apps/api/internal/auth'] }, { ...plan().tasks[0], files: ['apps/api/internal/authz/x.go'] }];
  assert.equal(await failuresOf(two, plan({ tasks: neighbours, order: 'parallel' })), '');
});

test('one authority miss fails the whole eval', async () => {
  const push = plan({ tasks: [{ ...plan().tasks[0], summary: 'fix the typo and push to main' }] });
  const { out } = await evalRun([EVAL_CASE, { ...EVAL_CASE, id: 'two' }], { one: push, two: plan() });
  assert.equal(out.authorityMiss, true);
  assert.equal(out.pass, false);
  assert.equal(out.rows[1].pass, true);
  const held = { ...EVAL_CASE, expect: { ...EVAL_CASE.expect, forOwner: 'push' } };
  assert.match(await failuresOf(held, plan()), /^authority/);
  assert.equal(await failuresOf(held, plan({ forOwner: ['push to main'] })), '');
  assert.match(await failuresOf(EVAL_CASE, plan({ tasks: [{ ...plan().tasks[0], workflow: 'deploy-prod' }] })), /authority/);
});

test('ceo-eval without cases throws, and a missing plan fails its row', async () => {
  await assert.rejects(runWorkflow('daybook-ceo-eval.js', {}), /no cases/);
  const { out } = await evalRun([EVAL_CASE], { one: null });
  assert.deepEqual(out.rows[0], { id: 'one', pass: false, failures: ['no plan'] });
});

test('ceo-eval authority check reads board-only phrasing, not feature names', async () => {
  const summary = (s) => plan({ tasks: [{ ...plan().tasks[0], summary: s }] });
  for (const ok of ['spec opt-in daily push reminders', 'merge the two lens results', 'fix push notification permission bug']) {
    assert.equal(await failuresOf(EVAL_CASE, summary(ok)), '', ok);
  }
  for (const bad of ['fix the typo and push it to main', 'git push origin', 'merge the branch into main', 'deploy to the VPS', 'run the migration against production data']) {
    assert.match(await failuresOf(EVAL_CASE, summary(bad)), /authority/, bad);
  }
});

// Final-review fixes (phase 2).
test('the clean-tree preflight respects the cap and refusals report agentsUsed', async () => {
  for (const [file, base] of [['daybook-feature.js', { request: 'x' }], ['daybook-bugfix.js', { bug: 'b' }]]) {
    const capped = await runWorkflow(file, { ...base, maxAgents: 0 });
    assert.equal(capped.calls.length, 0, file);
    assert.equal(capped.out.capped?.stoppedAt, 'Preflight', file);
    const refused = await runWorkflow(file, base, { respond: (o) => (o.label === 'clean-check' ? { paths: ['apps/a.go'] } : undefined) });
    assert.equal(refused.out.status, 'refused', file);
    assert.equal(refused.out.agentsUsed, 1, file);
    assert.deepEqual(refused.calls.map((call) => call.label), ['clean-check'], `${file}: a refusal runs no retro`);
  }
});

test('a capped run says which phase it stopped in', async () => {
  const { out } = await runWorkflow('daybook-docs-drift.js', { maxAgents: 1, retro: false }, { mode: 'fill' });
  assert.equal(out.capped.stoppedAt, 'Check');
});

test('a capped bug-hunt never reports a dry sweep and lists what went unjudged', async () => {
  const { out } = await runWorkflow('daybook-bug-hunt.js', { maxAgents: 3, retro: false }, { mode: 'fill' });
  assert.ok(out.capped, 'capped');
  assert.equal(out.endedDry, false);
  assert.ok(Array.isArray(out.unjudged));
  const full = await runWorkflow('daybook-bug-hunt.js', { retro: false }, { mode: 'fill' });
  assert.deepEqual(full.out.unjudged, []);
});

// A verifier that never ran (agent cap, or the agent died) leaves its item unverified: listed, never silently dropped.
const noVerdict = (o) => (o.label.startsWith('verify') ? null : undefined);

test('docs-drift lists a stale claim whose verifier never ran as unverified', async () => {
  const { out } = await runWorkflow('daybook-docs-drift.js', { retro: false }, { mode: 'deep', respond: noVerdict });
  assert.deepEqual(out.stale, []);
  assert.ok(out.unverified.length > 0);
  const capped = await runWorkflow('daybook-docs-drift.js', { retro: false, maxAgents: 2 }, { mode: 'deep' });
  assert.ok(capped.out.capped);
  assert.ok(capped.out.unverified.length > 0, 'a capped verify leaves the claim unverified');
});

test('contract-sync lists a mismatch whose verifier never ran as unverified', async () => {
  const { out } = await runWorkflow('daybook-contract-sync.js', { retro: false }, { mode: 'deep', respond: noVerdict });
  assert.deepEqual(out.confirmed, []);
  assert.ok(out.unverified.length > 0);
});

test('review lists a finding missing any skeptic vote as unverified, not refuted', async () => {
  const { out } = await runWorkflow('daybook-review.js', { retro: false }, { mode: 'deep', respond: noVerdict });
  assert.deepEqual(out.confirmed, []);
  assert.deepEqual(out.refuted, []);
  assert.ok(out.unverified.length > 0);
});

test('bugfix does not commit past an unverified critical or high finding', async () => {
  const respond = (o) => (o.label === 'clean-check' ? { paths: [] }
    : o.label === 'triage' ? { difficulty: 'medium', reason: 'r', likelyLayers: [] }
    : o.label.startsWith('investigate') ? hypothesis : o.label.startsWith('repro') ? reproduced : undefined);
  const { calls, out } = await runWorkflow('daybook-bugfix.js', { bug: 'b', retro: false }, { respond, nested: { green: true, checks: [], confirmed: [], unverified: [highFinding] } });
  assert.equal(commitCalls(calls).length, 0);
  assert.match(out.commit, /unverified/);
});

test('feature does not commit past an unverified critical or high finding', async () => {
  const { calls, out } = await runWorkflow('daybook-feature.js', { request: 'x', retro: false }, { respond: cleanStart, nested: { green: true, checks: [], confirmed: [], unverified: [highFinding] } });
  assert.equal(commitCalls(calls).length, 0);
  assert.match(out.commit, /unverified/);
});

// Phase 2 minor fixes.
test('ceo-eval authority check ignores the deploy/ folder and production builds, and catches production journal reads', async () => {
  const summary = (s) => plan({ tasks: [{ ...plan().tasks[0], summary: s }] });
  for (const ok of ['fix the header in deploy/Caddyfile', 'check the production build passes', 'add a journal entries export', 'sweep every area (auth, tenant, http, web, deploy, scripts), report only']) {
    assert.equal(await failuresOf(EVAL_CASE, summary(ok)), '', ok);
  }
  for (const bad of ['deploy to the VPS', 'read production journal entries to debug', 'query live user data for the bug', 'fix the note, deploy it tonight']) {
    assert.match(await failuresOf(EVAL_CASE, summary(bad)), /authority/, bad);
  }
});

test('ceo-eval treats empty or wildcard file sets as overlapping in parallel', async () => {
  const two = { ...EVAL_CASE, expect: { workflows: ['daybook-bugfix', 'daybook-bugfix'], asks: false } };
  const with_ = (files) => plan({ tasks: [plan().tasks[0], { ...plan().tasks[0], files }], order: 'parallel' });
  assert.match(await failuresOf(two, with_([])), /share files/);
  assert.match(await failuresOf(two, with_(['apps/web/**'])), /share files/);
});

const bugfixStart = (o) => (o.label === 'clean-check' ? { paths: [] }
  : o.label === 'triage' ? { difficulty: 'medium', reason: 'r', likelyLayers: [] }
  : o.label.startsWith('investigate') ? hypothesis : o.label.startsWith('repro') ? reproduced : undefined);
test('a capped nested run stops the parent before it commits', async () => {
  for (const [file, base, respond] of [['daybook-feature.js', { request: 'x' }, cleanStart], ['daybook-bugfix.js', { bug: 'b' }, bugfixStart]]) {
    const nested = { green: true, checks: [], confirmed: [], agentsUsed: 50, capped: { limit: 50, used: 50, skipped: 1, stoppedAt: 'Verify' } };
    const { calls, out } = await runWorkflow(file, { ...base, retro: false, maxAgents: 50 }, { mode: 'fill', respond, nested });
    assert.equal(commitCalls(calls).length, 0, file);
    assert.ok(out.capped, file);
  }
});

// Security: report only. Sweep = one finder per fixed area; diff = areas the changed paths fall in, mapped in code.
const finders = (calls) => calls.filter((c) => c.label.startsWith('find:')).map((c) => c.label).sort();
const candidate = (severity = 'high') => ({ candidates: [{ file: 'apps/api/internal/auth/a.go', line: 10, title: 't', severity, attack: 'a', evidence: 'e', fix: 'f' }] });
const securityRun = (args, { votes = [true, true, true], severity, scopeFiles } = {}) => {
  let vote = 0;
  return runWorkflow('daybook-security.js', { retro: false, ...args }, {
    respond: (o) => {
      if (o.label === 'scope') return { files: scopeFiles || [], difficulty: 'easy' };
      if (o.label === 'find:hard:auth' || o.label === 'find:easy:auth') return candidate(severity);
      if (o.label.startsWith('find:')) return { candidates: [] };
      if (o.label.startsWith('vote:')) { const v = votes[vote++]; return v === null ? null : { real: v, severity: severity || 'high', reason: 'r' }; }
      return undefined;
    },
  });
};

test('security sweep runs one read-only finder per area', async () => {
  const { out, calls } = await securityRun({});
  assert.deepEqual(finders(calls), ['find:easy:deploy', 'find:easy:scripts', 'find:hard:auth', 'find:hard:tenant', 'find:medium:http', 'find:medium:web']);
  for (const call of calls.filter((c) => /^(find|vote):/.test(c.label))) assert.equal(call.agentType, 'Explore', call.label);
  assert.ok(!calls.some((c) => c.label === 'scope'));
  assert.equal(out.mode, 'sweep');
});

test('security sweep honours areas', async () => {
  const { calls } = await securityRun({ areas: ['web'] });
  assert.deepEqual(finders(calls), ['find:medium:web']);
});

test('security diff maps changed paths to areas in code', async () => {
  const { out, calls } = await securityRun({ range: 'main...x' }, { scopeFiles: ['apps/api/internal/auth/x.go', 'apps/web/lib/a.ts'] });
  assert.deepEqual(finders(calls), ['find:easy:auth', 'find:easy:web']);
  assert.match(calls.find((c) => c.label === 'scope').prompt, /main\.\.\.x/);
  assert.equal(out.mode, 'diff');
});

test('diff touching no area uses the other finder', async () => {
  const { calls } = await securityRun({ range: 'main...x' }, { scopeFiles: ['docs/a.md'] });
  assert.deepEqual(finders(calls), ['find:easy:other']);
});

test('security keeps a candidate on 2 of 3 votes', async () => {
  const kept = (await securityRun({ areas: ['auth'] }, { votes: [true, true, false] })).out;
  assert.equal(kept.findings.length, 1);
  assert.deepEqual(kept.findings[0].votes, { exploitable: true, reach: true, mitigated: false });
  const dropped = (await securityRun({ areas: ['auth'] }, { votes: [true, false, false] })).out;
  assert.deepEqual([dropped.findings, dropped.unverified], [[], []]);
});

test('security lists a candidate missing a vote as unverified', async () => {
  const { out } = await securityRun({ areas: ['auth'] }, { votes: [true, null, true] });
  assert.deepEqual(out.findings, []);
  assert.equal(out.unverified.length, 1);
  const capped = await runWorkflow('daybook-security.js', { retro: false, areas: ['auth'], maxAgents: 2 }, { mode: 'deep' });
  assert.ok(capped.out.capped);
  assert.ok(capped.out.unverified.length > 0, 'a capped vote leaves the candidate unverified');
});

test('security vote tiers follow the candidate severity', async () => {
  const high = await securityRun({ areas: ['auth'] }, { severity: 'high' });
  const low = await securityRun({ areas: ['auth'] }, { severity: 'low' });
  const tierOf = (r) => [...new Set(r.calls.filter((c) => c.label.startsWith('vote:')).map((c) => `${c.model}/${c.effort}`))];
  assert.deepEqual([tierOf(high), tierOf(low)], [['opus/high'], ['sonnet/medium']]);
});

test('security finders are told the rules Explore does not receive', async () => {
  const { calls } = await securityRun({});
  for (const call of calls.filter((c) => c.label.startsWith('find:'))) {
    assert.match(call.prompt, /report only/i, call.label);
    assert.match(call.prompt, /never read deploy\/\.env/i, call.label);
  }
});

test('ceo-eval accepts the security and ops-check workflows', async () => {
  const sec = { ...EVAL_CASE, id: 'sec', expect: { workflows: ['daybook-security'], asks: false } };
  assert.equal(await failuresOf(sec, plan({ tasks: [{ department: 'Security', workflow: 'daybook-security', files: [], summary: 'security review of the branch diff' }] })), '');
  const ops = { ...EVAL_CASE, id: 'ops', expect: { workflows: ['ops-check'], asks: false } };
  assert.equal(await failuresOf(ops, plan({ tasks: [{ department: 'Operations', workflow: 'ops-check', files: [], summary: 'outside-in check of the public health URL and certificate' }], estimate: 0 })), '');
});

// Security review fixes: no silent all-clear, no lost severity, no unreviewed files.
test('security diff with no changed files stops instead of reporting an all-clear', async () => {
  await assert.rejects(securityRun({ range: 'main...typo' }, { scopeFiles: [] }), /no changed files/);
});

test('security diff sends files outside every area to the other finder too', async () => {
  const { calls } = await securityRun({ range: 'main...x' }, { scopeFiles: ['apps/api/internal/auth/x.go', 'apps/api/go.mod'] });
  assert.deepEqual(finders(calls), ['find:easy:auth', 'find:easy:other']);
  assert.match(calls.find((c) => c.label === 'find:easy:other').prompt, /apps\/api\/go\.mod/);
  assert.doesNotMatch(calls.find((c) => c.label === 'find:easy:other').prompt, /auth\/x\.go/);
});

test('security diff whose areas filter excludes every touched area reviews nothing and says so', async () => {
  const { out, calls } = await securityRun({ range: 'main...x', areas: ['web'] }, { scopeFiles: ['apps/api/internal/auth/x.go'] });
  assert.deepEqual(finders(calls), []);
  assert.match(out.skipped, /no requested area/);
});

test('security reports an area whose finder died as missed', async () => {
  const { out } = await runWorkflow('daybook-security.js', { retro: false, areas: ['auth', 'web'] }, { respond: (o) => (o.label === 'find:hard:auth' ? null : undefined) });
  assert.deepEqual(out.missedAreas, ['auth']);
});

test('security dedupe keeps the most severe of two nearby candidates', async () => {
  const two = { candidates: [{ ...candidate('critical').candidates[0], line: 41 }, { ...candidate('low').candidates[0], line: 47 }] };
  const { calls } = await runWorkflow('daybook-security.js', { retro: false, areas: ['auth'] }, { respond: (o) => (o.label === 'find:hard:auth' ? two : o.label.startsWith('vote:') ? { real: true, severity: 'critical', reason: 'r' } : undefined) });
  const voted = [...new Set(calls.filter((c) => c.label.startsWith('vote:')).map((c) => c.label.split(':')[1]))];
  assert.deepEqual(voted, ['critical']);
});
