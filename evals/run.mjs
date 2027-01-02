import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createWorkspace, evalsDir, prepareShared, removeWorkspace } from './lib/workspace.mjs';
import { instructionsLoad, runTurns } from './lib/claude.mjs';
import { buildContext } from './lib/context.mjs';

const { values: options } = parseArgs({
  options: {
    cases: { type: 'string' },
    n: { type: 'string', default: '3' },
    jobs: { type: 'string', default: '8' },
    model: { type: 'string', default: 'opus' },
    effort: { type: 'string' },
    tooling: { type: 'string' },
    label: { type: 'string', default: 'latest' },
    against: { type: 'string' },
    keep: { type: 'boolean', default: false },
    list: { type: 'boolean', default: false }
  }
});

const all = await Promise.all(readdirSync(join(evalsDir, 'cases')).filter(name => name.endsWith('.mjs')).sort().map(async name => ({ id: name.slice(0, -4), ...(await import(pathToFileURL(join(evalsDir, 'cases', name)).href)).default })));
const wanted = options.cases?.split(',');
const unknown = wanted?.filter(id => !all.some(item => item.id === id)) ?? [];
if (unknown.length) throw new Error(`unknown cases: ${unknown.join(', ')}`);
const cases = all.filter(item => !wanted || wanted.includes(item.id));

if (options.list) {
  for (const item of cases) console.log(`${item.id.padEnd(28)} ${item.title}`);
  process.exit(0);
}

const shared = prepareShared(options.tooling);
const outDir = join(evalsDir, 'results', options.label);
const queue = cases.flatMap(item => Array.from({ length: Number(options.n) }, (_, index) => ({ item, index })));
const results = [];
console.log(`${queue.length} runs: ${cases.length} cases x ${options.n}, ${options.model}, tooling ${shared.tooling}`);

const canary = createWorkspace(shared, { id: 'canary' }, `${options.label}-canary`);
const { loaded, output } = await instructionsLoad(canary);
removeWorkspace(canary);
if (!loaded) throw new Error(`Claude Code did not load AGENTS.md in ${canary.repo}, so every score would be wrong. It answered: ${output}`);

let limit;

async function one({ item, index }) {
  const id = `${options.label}-${item.id}-${index}`.replace(/[^\w.-]/g, '_');
  const started = Date.now();
  const ws = createWorkspace(shared, item, id);
  const { turns, problem } = await runTurns(ws, item, options);
  if (/limit/i.test(problem ?? '')) {
    removeWorkspace(ws);
    limit ??= problem;
    return;
  }
  const ctx = buildContext(ws, turns);
  const checks = [];
  if (!problem) {
    for (const check of item.checks) {
      let outcome;
      try {
        outcome = await check.run(ctx);
      } catch (error) {
        outcome = { pass: null, note: `check crashed: ${error.message}` };
      }
      if (typeof outcome === 'boolean') outcome = { pass: outcome };
      checks.push({ id: check.id, weight: check.weight ?? 1, ...outcome });
    }
  }
  const graded = checks.filter(check => check.pass !== null);
  const total = graded.reduce((sum, check) => sum + check.weight, 0);
  const score = problem || !total || graded.length < checks.length ? null : graded.reduce((sum, check) => sum + (check.pass ? check.weight : 0), 0) / total;
  const record = { case: item.id, index, score, problem: problem ?? null, timedOut: turns.some(turn => turn.timedOut), checks, seconds: Math.round((Date.now() - started) / 1000), toolCalls: ctx.calls.length, listCostUsd: turns.reduce((sum, turn) => sum + (turn.result?.total_cost_usd ?? 0), 0) };
  const dir = join(outDir, item.id, String(index));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'transcript.jsonl'), turns.flatMap(turn => [{ type: 'owner', text: turn.prompt }, ...turn.events]).map(event => JSON.stringify(event)).join('\n'));
  writeFileSync(join(dir, 'final.md'), turns.map(turn => `> ${turn.prompt.replaceAll('\n', '\n> ')}\n\n${turn.final}`).join('\n\n---\n\n'));
  writeFileSync(join(dir, 'grade.json'), JSON.stringify(record, null, 2));
  if (!options.keep) removeWorkspace(ws);
  results.push(record);
  console.log(`[${results.length}/${queue.length}] ${item.id}#${index} ${score === null ? `INVALID ${problem ?? 'no gradable check'}` : score.toFixed(2)} ${record.seconds}s ${checks.filter(check => !check.pass).map(check => check.id).join(' ')}`);
}

const pending = [...queue];
await Promise.all(Array.from({ length: Number(options.jobs) }, async () => {
  for (let next = pending.shift(); next && !limit; next = pending.shift()) {
    try {
      await one(next);
    } catch (error) {
      results.push({ case: next.item.id, index: next.index, score: null, problem: `harness: ${error.message}`, checks: [] });
      console.log(`${next.item.id}#${next.index} HARNESS ERROR ${error.stack}`);
    }
  }
}));

if (limit) console.log(`\nstopped early: ${limit}`);
const mean = numbers => numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null;
const summary = { label: options.label, model: options.model, effort: options.effort ?? 'default', n: Number(options.n), cases: {} };
for (const item of cases) {
  const runs = results.filter(result => result.case === item.id);
  if (!runs.some(run => run.score !== null)) continue;
  const valid = runs.filter(run => run.score !== null);
  const checks = Object.fromEntries(item.checks.map(check => {
    const seen = valid.map(run => run.checks.find(entry => entry.id === check.id)).filter(entry => entry && entry.pass !== null);
    return [check.id, `${seen.filter(entry => entry.pass).length}/${seen.length}`];
  }));
  summary.cases[item.id] = { score: mean(valid.map(run => run.score)), perfect: valid.filter(run => run.score === 1).length, valid: valid.length, invalid: runs.length - valid.length, checks };
}
const summaryPath = join(outDir, 'summary.json');
if (existsSync(summaryPath)) summary.cases = { ...JSON.parse(readFileSync(summaryPath, 'utf8')).cases, ...summary.cases };
summary.score = mean(Object.values(summary.cases).map(entry => entry.score).filter(score => score !== null));
mkdirSync(outDir, { recursive: true });
writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);

const beforePath = options.against && join(evalsDir, 'results', options.against, 'summary.json');
const before = beforePath && existsSync(beforePath) ? JSON.parse(readFileSync(beforePath, 'utf8')) : null;
const show = value => value === null || value === undefined ? '  - ' : value.toFixed(2);
console.log(`\n${'case'.padEnd(28)} ${before ? 'before  ' : ''}score  clean  checks`);
const shown = Object.fromEntries(cases.filter(item => summary.cases[item.id]).map(item => [item.id, summary.cases[item.id]]));
for (const [id, entry] of Object.entries(shown)) {
  console.log(`${id.padEnd(28)} ${before ? `${show(before.cases[id]?.score)}    ` : ''}${show(entry.score)}   ${entry.perfect}/${entry.valid}    ${Object.entries(entry.checks).map(([name, value]) => `${name} ${value}`).join(', ')}`);
}
const known = entries => mean(entries.map(entry => entry?.score ?? null).filter(score => score !== null));
console.log(`\nmean score ${show(known(Object.values(shown)))}${before ? ` (before ${show(known(Object.keys(shown).map(id => before.cases[id])))})` : ''}`);
