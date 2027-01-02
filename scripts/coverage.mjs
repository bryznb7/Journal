import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const floorFile = 'coverage-floor.json';
const reports = {
  go: { file: 'apps/api/coverage.out', percent: goPercent },
  web: { file: 'apps/web/coverage/lcov.info', percent: lcovPercent },
};

const share = (covered, total) => (total ? (100 * covered) / total : 0);

export function goPercent(profile) {
  const blocks = new Map();
  for (const line of profile.split('\n')) {
    const match = /^(.+:\d+\.\d+,\d+\.\d+) (\d+) (\d+)\r?$/.exec(line);
    if (!match) continue;
    const [block, statements, count] = match.slice(1);
    blocks.set(block, { statements: Number(statements), hit: Number(count) > 0 || blocks.get(block)?.hit === true });
  }
  let covered = 0;
  let total = 0;
  for (const { statements, hit } of blocks.values()) {
    total += statements;
    if (hit) covered += statements;
  }
  return share(covered, total);
}

export function lcovPercent(lcov) {
  const sum = (key) => [...lcov.matchAll(new RegExp(`^${key}:(\\d+)`, 'gm'))].reduce((total, match) => total + Number(match[1]), 0);
  return share(sum('LH'), sum('LF'));
}

export function compareFloor(floor, mainFloor) {
  return Object.entries(mainFloor ?? {})
    .filter(([suite, lowest]) => !(floor[suite] >= lowest))
    .map(([suite, lowest]) => `${suite} floor ${floor[suite] ?? 'missing'} is below the base's ${lowest}`);
}

function git(...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return spawnSync('git', args, { cwd: root, env, encoding: 'utf8' });
}

function baseFloor() {
  if (git('rev-parse', '--verify', '--quiet', 'origin/main').status !== 0) return { reason: 'origin/main is missing' };
  const base = git('merge-base', 'HEAD', 'origin/main');
  if (base.status !== 0) return { reason: 'HEAD has no merge base with origin/main' };
  const shown = git('show', `${base.stdout.trim()}:${floorFile}`);
  if (shown.status !== 0) return { reason: `the merge base with origin/main has no ${floorFile}` };
  return { floor: JSON.parse(shown.stdout) };
}

function measure(suite, floor, since) {
  const { file, percent } = reports[suite];
  const full = path.join(root, file);
  const summary = (result) => `${suite} ${result} (floor ${floor ?? 'missing'})`;
  const stats = statSync(full, { throwIfNoEntry: false });
  if (!stats) return { text: summary('missing'), problem: `${file} is missing` };
  if (since && !(stats.mtimeMs / 1000 >= Number(since))) return { text: summary('stale'), problem: `${file} is older than this run` };
  const value = percent(readFileSync(full, 'utf8'));
  const shown = `${(Math.floor(value * 10) / 10).toFixed(1)}%`;
  const text = summary(shown);
  if (typeof floor !== 'number') return { text, problem: `${suite} floor is missing from ${floorFile}` };
  if (value < floor) return { text, problem: `${suite} coverage ${shown} is below the floor ${floor}` };
  return { text };
}

function main(args) {
  const only = { '--web-only': 'web', '--go-only': 'go' }[args[0]];
  if (args.length > 1 || (args.length === 1 && !only)) {
    console.error('usage: node scripts/coverage.mjs [--web-only | --go-only]');
    return 2;
  }
  const floorPath = path.join(root, floorFile);
  const floor = statSync(floorPath, { throwIfNoEntry: false }) ? JSON.parse(readFileSync(floorPath, 'utf8')) : {};
  const suites = only ? [only] : ['go', 'web'];
  const measured = suites.map((suite) => measure(suite, floor[suite], process.env.COVERAGE_SINCE));
  console.log(`coverage: ${measured.map((m) => m.text).join(', ')}`);
  const base = baseFloor();
  if (base.reason) console.log(`not compared: ${base.reason}`);
  const problems = [...measured.flatMap((m) => m.problem ?? []), ...compareFloor(floor, base.floor)];
  for (const problem of problems) console.error(problem);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
