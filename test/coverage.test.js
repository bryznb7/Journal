import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareFloor, goPercent, lcovPercent } from '../scripts/coverage.mjs';

const script = fileURLToPath(new URL('../scripts/coverage.mjs', import.meta.url));

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

const gitIn = (dir, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, env: cleanEnv(), stdio: 'pipe' }).toString();

function temp(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'coverage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function repo(t, { floor = { go: 70, web: 40 }, mainFloor, raisedFloor, go = true, web = true } = {}) {
  const dir = temp(t);
  const write = (name, body) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  };
  const git = (...args) => gitIn(dir, ...args);
  mkdirSync(path.join(dir, 'scripts'));
  copyFileSync(script, path.join(dir, 'scripts/coverage.mjs'));
  git('init', '-q');
  if (mainFloor !== undefined) {
    if (mainFloor) write('coverage-floor.json', JSON.stringify(mainFloor));
    git('add', '-A');
    git('commit', '-qm', 'main');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  }
  if (raisedFloor) {
    const base = git('rev-parse', 'HEAD').trim();
    write('coverage-floor.json', JSON.stringify(raisedFloor));
    git('commit', '-qam', 'raised');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('reset', '-q', '--soft', base);
  }
  write('coverage-floor.json', JSON.stringify(floor));
  if (go) write('apps/api/coverage.out', 'mode: set\na.go:1.1,2.2 3 1\na.go:3.1,4.2 1 0\n');
  if (web) write('apps/web/coverage/lcov.info', 'SF:a.ts\nLF:2\nLH:1\nend_of_record\n');
  return dir;
}

function run(dir, args = [], since = '', extra = {}) {
  const env = { ...cleanEnv(), ...extra, COVERAGE_SINCE: since };
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts/coverage.mjs'), ...args], { cwd: dir, env, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
}

test('goPercent weighs statements and merges repeated blocks', () => {
  assert.equal(goPercent('mode: set\na.go:1.1,2.2 3 1\na.go:3.1,4.2 1 0\na.go:1.1,2.2 3 0\n'), 75);
});

test('lcovPercent sums lines hit over lines found', () => {
  assert.equal(lcovPercent('SF:a.ts\nLF:10\nLH:7\nend_of_record\nSF:b.ts\nLF:10\nLH:3\nend_of_record\n'), 50);
});

test('a report with nothing in it covers nothing', () => {
  assert.equal(goPercent('mode: set\n'), 0);
  assert.equal(lcovPercent(''), 0);
});

test('a floor may rise but never fall below the base', () => {
  assert.deepEqual(compareFloor({ go: 60, web: 70 }, { go: 60, web: 69 }), []);
  assert.match(compareFloor({ go: 59, web: 70 }, { go: 60, web: 70 })[0], /go floor 59 is below the base's 60/);
  assert.deepEqual(compareFloor({ go: 60 }, null), []);
  assert.match(compareFloor({ go: 60 }, { go: 60, web: 70 })[0], /web floor/);
});

test('it prints both suites and passes at or above the floors', (t) => {
  const r = run(repo(t));
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^coverage: go 75\.0% \(floor 70\), web 50\.0% \(floor 40\)$/m);
  assert.match(r.out, /^not compared: origin\/main is missing$/m);
});

test('it fails a suite below its floor, naming it', (t) => {
  const r = run(repo(t, { floor: { go: 70, web: 100 } }));
  assert.equal(r.status, 1);
  assert.match(r.out, /web coverage 50\.0% is below the floor 100/);
  assert.doesNotMatch(r.out, /go coverage/);
});

test('it fails a suite that has no floor', (t) => {
  const r = run(repo(t, { floor: { go: 70 } }));
  assert.equal(r.status, 1);
  assert.match(r.out, /web floor/);
});

test('it refuses a missing report', (t) => {
  for (const [options, file] of [[{ go: false }, 'apps/api/coverage.out'], [{ web: false }, 'apps/web/coverage/lcov.info']]) {
    const r = run(repo(t, options));
    assert.equal(r.status, 1);
    assert.match(r.out, new RegExp(`${file} is missing`));
    assert.match(r.out, options.go === false ? /^coverage: go missing \(floor 70\), web 50\.0% \(floor 40\)$/m : /^coverage: go 75\.0% \(floor 70\), web missing \(floor 40\)$/m);
  }
});

test('it refuses a report older than COVERAGE_SINCE', (t) => {
  const dir = repo(t);
  utimesSync(path.join(dir, 'apps/web/coverage/lcov.info'), 1000, 1000);
  const r = run(dir, [], String(Math.floor(Date.now() / 1000) - 60));
  assert.equal(r.status, 1);
  assert.match(r.out, /apps\/web\/coverage\/lcov\.info is older than this run/);
  assert.match(r.out, /^coverage: go 75\.0% \(floor 70\), web stale \(floor 40\)$/m);
});

test('--web-only never reads the go report', (t) => {
  const r = run(repo(t, { go: false }), ['--web-only']);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^coverage: web 50\.0% \(floor 40\)$/m);
});

test('--go-only never reads the web report', (t) => {
  const r = run(repo(t, { web: false }), ['--go-only']);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^coverage: go 75\.0% \(floor 70\)$/m);
});

test('it fails a floor lowered from the merge base', (t) => {
  const r = run(repo(t, { mainFloor: { go: 71, web: 40 } }));
  assert.equal(r.status, 1);
  assert.match(r.out, /go floor 70 is below the base's 71/);
});

test('a floor raised on origin/main after the branch point does not fail the branch', (t) => {
  const r = run(repo(t, { mainFloor: { go: 70, web: 40 }, raisedFloor: { go: 90, web: 90 } }));
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(r.out, /below|not compared/);
});

test('it says so when the merge base has no floor file', (t) => {
  const r = run(repo(t, { mainFloor: null }));
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^not compared: the merge base with origin\/main has no coverage-floor\.json$/m);
  assert.doesNotMatch(r.out, /fatal/);
});

test('an inherited GIT_DIR, as in a git hook, is never written or read', (t) => {
  const decoy = temp(t);
  gitIn(decoy, 'init', '-q');
  writeFileSync(path.join(decoy, 'kept.txt'), 'kept');
  gitIn(decoy, 'add', '-A');
  gitIn(decoy, 'commit', '-qm', 'decoy');
  gitIn(decoy, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const gitDir = path.join(decoy, '.git');
  const state = () => [gitIn(decoy, 'for-each-ref'), gitIn(decoy, 'rev-parse', 'HEAD'), readFileSync(path.join(gitDir, 'config'), 'utf8')];
  const before = state();
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = gitDir;
  try {
    const dir = repo(t, { mainFloor: { go: 71, web: 40 } });
    const r = run(dir, [], '', { GIT_DIR: gitDir });
    assert.match(r.out, /go floor 70 is below the base's 71/);
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved;
  }
  assert.deepEqual(state(), before);
});
