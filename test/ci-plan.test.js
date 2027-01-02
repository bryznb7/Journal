import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decide, skipFiles, skipFolders, verdict } from '../scripts/ci-plan.mjs';

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const pullRequest = { event: 'pull_request', ref: 'refs/pull/7/merge', release: false, repository: 'o/r' };
const migration = 'apps/api/db/migrations/0001_a.up.sql';

function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ci-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.filemode=false', ...args], { cwd: dir, env: cleanEnv(), stdio: 'pipe' }).toString().trim();
  const write = (name, body) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  };
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'change');
  };
  git('init', '-q', '-b', 'main');
  for (const file of [migration, '.github/workflows/ci.yml', 'scripts/n1-compat.sh', 'scripts/n1.mjs', 'scripts/ci-plan.mjs', 'apps/web/old.ts']) write(file, `${file}\n`);
  commit();
  git('tag', 'v1.0.0');
  const merge = (change) => {
    git('switch', '-qc', 'topic');
    change();
    commit();
    git('switch', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', 'merge', 'topic');
    git('branch', '-qD', 'topic');
  };
  const mergeFiles = (...files) => merge(() => files.forEach((file) => write(file, 'changed\n')));
  return { dir, git, write, commit, merge, mergeFiles };
}

const releases = [{ tagName: 'v1.0.0', publishedAt: '2027-01-01T00:00:00Z', isDraft: false, isPrerelease: false }];

function runner(dir, api = {}) {
  const calls = [];
  const run = (command, args) => {
    if (command === 'git') return spawnSync('git', args, { cwd: dir, env: cleanEnv(), encoding: 'utf8' });
    calls.push(args.join(' '));
    if (args[0] === 'release' && args[1] === 'list') return { status: 0, stdout: JSON.stringify(releases) };
    if (args[0] === 'release' && args[1] === 'view') return { status: 0, stdout: JSON.stringify({ assets: [{ name: 'release.env' }] }) };
    if (args[0] === 'api') return api.call ? api.call(args[1]) : { status: 0, stdout: JSON.stringify({ artifacts: [] }) };
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  return { run, calls };
}

let shared;
after(() => shared && rmSync(shared.dir, { recursive: true, force: true }));
function mergedApp() {
  if (!shared) {
    shared = repo({ after: () => {} });
    shared.mergeFiles('apps/web/app/page.tsx');
    shared.key = decide({ event: 'schedule', ref: 'refs/heads/main', release: false, repository: 'o/r' }, runner(shared.dir).run).e2eKey;
  }
  return shared;
}

const planFor = (...files) => {
  const { run } = runner(mergedApp().dir);
  return decide(pullRequest, (command, args) => (args.includes('--name-only') ? { status: 0, stdout: files.map((file) => `${file}\0`).join('') } : run(command, args)));
};

for (const [name, files] of [
  ['docs', ['docs/adr/0100-x.md', 'GLOSSARY.md', 'README.md']],
  ['skill', ['.claude/skills/sdlc/SKILL.md']],
  ['tooling script and its test', ['scripts/sdlc-labels.mjs', 'test/sdlc-labels.test.js', 'package.json']],
]) {
  test(`a ${name} pull request skips e2e and n-1, with the reason`, () => {
    const { e2e, n1 } = planFor(...files);
    assert.equal(e2e.run, false);
    assert.equal(n1.run, false);
    for (const { reason } of [e2e, n1]) assert.match(reason, /cannot affect the running app/);
  });
}

for (const [name, files, blocker] of [
  ['web app', ['apps/web/app/page.tsx'], 'apps/web/app/page.tsx'],
  ['web unit test', ['apps/web/test/zip-fixture.ts'], 'apps/web/test/zip-fixture.ts'],
  ['Markdown file inside the app', ['apps/web/DESIGN.md'], 'apps/web/DESIGN.md'],
  ['deploy', ['deploy/compose.yaml'], 'deploy/compose.yaml'],
  ['workflow', ['.github/workflows/images.yml'], '.github/workflows/images.yml'],
  ['web lockfile', ['apps/web/package-lock.json'], 'apps/web/package-lock.json'],
  ['root lockfile', ['package-lock.json'], 'package-lock.json'],
  ['e2e script', ['scripts/e2e-ci.sh'], 'scripts/e2e-ci.sh'],
  ['decision script', ['scripts/ci-plan.mjs'], 'scripts/ci-plan.mjs'],
  ['mixed', ['docs/a.md', 'README.md', 'apps/api/main.go'], 'apps/api/main.go'],
  ['unknown file', ['new-tool.toml'], 'new-tool.toml'],
  ['unknown folder', ['tools/a.md'], 'tools/a.md'],
  ['unknown script', ['scripts/new.mjs'], 'scripts/new.mjs'],
  ['look-alike folder', ['docs-site/index.html'], 'docs-site/index.html'],
]) {
  test(`a ${name} pull request runs e2e and names the file`, () => {
    const { e2e } = planFor(...files);
    assert.equal(e2e.run, true);
    assert.ok(e2e.reason.includes(blocker), e2e.reason);
  });
}

test('the changed files are read from the merge itself', (t) => {
  const { dir, mergeFiles } = repo(t);
  mergeFiles('docs/a b.md', 'docs/\u00e9.md');
  assert.equal(decide(pullRequest, runner(dir).run).e2e.run, false);
  mergeFiles('docs/c.md', 'apps/api/main.go');
  assert.match(decide(pullRequest, runner(dir).run).e2e.reason, /apps\/api\/main\.go/);
});

test('a file moved out of the app into docs still runs e2e', (t) => {
  const { dir, merge } = repo(t);
  merge(() => {
    mkdirSync(path.join(dir, 'docs'));
    renameSync(path.join(dir, 'apps/web/old.ts'), path.join(dir, 'docs/old.md'));
  });
  assert.equal(decide(pullRequest, runner(dir).run).e2e.run, true);
});

test('a checkout that is not a merge of the pull request runs e2e', (t) => {
  const { dir, write, commit } = repo(t);
  write('docs/a.md', 'changed\n');
  commit();
  const { e2e } = decide(pullRequest, runner(dir).run);
  assert.equal(e2e.run, true);
  assert.match(e2e.reason, /not a merge commit/);
});

test('a diff that fails or lists nothing runs e2e', (t) => {
  const { dir, mergeFiles } = repo(t);
  mergeFiles('docs/a.md');
  const { run } = runner(dir);
  for (const diff of [{ status: 128, stdout: '' }, { status: 0, stdout: '' }]) {
    const broken = (command, args) => (args.includes('--name-only') ? diff : run(command, args));
    assert.equal(decide(pullRequest, broken).e2e.run, true);
  }
});

const push = { event: 'push', ref: 'refs/heads/main', release: false, repository: 'o/r' };
const json = (body) => ({ status: 0, stdout: JSON.stringify(body) });

function recorded(name, { artifact = {}, run = {}, job = {} } = {}) {
  return (url) => {
    if (url.startsWith('repos/o/r/actions/artifacts?')) {
      const asked = new URLSearchParams(url.split('?')[1]).get('name');
      const found = { name, expired: false, workflow_run: { id: 42, repository_id: 1, head_repository_id: 1 }, ...artifact };
      return json({ artifacts: asked === name ? [found] : [] });
    }
    if (url === 'repos/o/r/actions/runs/42') return json({ event: 'pull_request', path: '.github/workflows/ci.yml', html_url: 'https://github.test/runs/42', ...run });
    if (url.startsWith('repos/o/r/actions/runs/42/jobs?')) return json({ jobs: [{ name: 'ci', conclusion: 'success' }, ...[1, 2, 3].map((n) => ({ name: `e2e (${n}/3)`, conclusion: 'success', ...(n === 2 && job) }))] });
    throw new Error(`unexpected ${url}`);
  };
}

function pushPlan(options, context = push) {
  const { dir, key } = mergedApp();
  const name = `e2e-passed-${key}`;
  const { run, calls } = runner(dir, { call: typeof options === 'function' ? options : recorded(name, options) });
  return { ...decide(context, run), calls };
}

test('a push to main skips e2e when the same app files passed it on a pull request, and names that run', () => {
  const { e2e, n1 } = pushPlan({});
  assert.equal(e2e.run, false);
  assert.match(e2e.reason, /https:\/\/github\.test\/runs\/42/);
  assert.equal(n1.run, false);
  assert.match(n1.reason, /pull requests only/);
});

for (const [name, options] of [
  ['no pass is recorded for these files', () => json({ artifacts: [] })],
  ['the record is for other files', { artifact: { name: 'e2e-passed-0000' } }],
  ['the record expired', { artifact: { expired: true } }],
  ['the record has no run', { artifact: { workflow_run: null } }],
  ['the record comes from a fork', { artifact: { workflow_run: { id: 42, repository_id: 1, head_repository_id: 2 } } }],
  ['the record comes from a run that is not a pull request', { run: { event: 'push' } }],
  ['the record comes from another workflow', { run: { path: '.github/workflows/other.yml' } }],
  ['one e2e shard of that run failed', { job: { conclusion: 'failure' } }],
  ['one e2e shard of that run is missing', { job: { name: 'other' } }],
  ['the lookup fails', () => ({ status: 1, stdout: '' })],
  ['the lookup prints no JSON', () => ({ status: 0, stdout: 'oops' })],
  ['the lookup prints an unexpected shape', () => json({ message: 'moved' })],
]) {
  test(`a push to main runs e2e when ${name}`, () => {
    assert.equal(pushPlan(options).e2e.run, true);
  });
}

test('the reason tells a failed lookup from a missing record', () => {
  assert.match(pushPlan(() => ({ status: 1, stdout: '' })).e2e.reason, /lookup failed/);
  assert.match(pushPlan(() => json({ artifacts: [] })).e2e.reason, /no pull request run/);
});

test('a release, a hotfix push and an unknown event run e2e without looking for a pass', () => {
  for (const context of [{ ...push, release: true }, { ...push, ref: 'refs/heads/hotfix/v1.0.1' }, { ...push, event: 'workflow_dispatch' }]) {
    const { e2e, n1, calls } = pushPlan({}, context);
    assert.equal(e2e.run, true);
    assert.equal(n1.run, false);
    assert.deepEqual(calls, []);
  }
});

test('a release runs e2e even when only release files changed', (t) => {
  const { dir, mergeFiles } = repo(t);
  mergeFiles('CHANGELOG.md', '.release-please-manifest.json');
  for (const event of ['push', 'workflow_dispatch', 'pull_request', 'schedule']) assert.equal(decide({ ...push, event, release: true }, runner(dir).run).e2e.run, true);
});

test('the weekly run checks only ci and security', () => {
  const { e2e, n1 } = pushPlan({}, { ...push, event: 'schedule' });
  assert.equal(e2e.run, false);
  assert.match(e2e.reason, /weekly/);
  assert.equal(n1.run, false);
});

test('main skips e2e after a docs-only merge onto a tested app, and runs it when an app file differs from what passed', (t) => {
  const { dir, mergeFiles } = repo(t);
  const { run } = runner(dir);
  mergeFiles('apps/web/app/page.tsx');
  const passed = recorded(`e2e-passed-${decide(pullRequest, run).e2eKey}`);
  const main = () => decide(push, (command, args) => (args[0] === 'api' ? passed(args[1]) : run(command, args))).e2e;
  assert.equal(main().run, false);
  mergeFiles('docs/a.md', 'README.md', 'scripts/sdlc-labels.mjs');
  assert.equal(main().run, false);
  mergeFiles('docs/b.md', 'deploy/compose.yaml');
  assert.equal(main().run, true);
});

test('the e2e key moves when an app file is added, changed, moved, removed or made executable', (t) => {
  const { dir, git, write, merge } = repo(t);
  const key = () => decide(push, runner(dir).run).e2eKey;
  const keys = [key()];
  for (const change of [
    () => write('apps/web/new.ts', 'new\n'),
    () => write('apps/web/new.ts', 'changed\n'),
    () => git('mv', 'apps/web/new.ts', 'apps/web/moved.ts'),
    () => git('mv', 'apps/web/moved.ts', 'unknown.ts'),
    () => git('update-index', '--chmod=+x', 'unknown.ts'),
    () => git('rm', '-q', 'unknown.ts', 'apps/web/old.ts'),
  ]) {
    merge(change);
    keys.push(key());
  }
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  assert.equal(new Set(keys).size, keys.length);
});

function migrationPlan(t) {
  const { dir, write, merge } = repo(t);
  merge(() => write('apps/api/db/migrations/0002_b.up.sql', 'select 2;\n'));
  const { run } = runner(dir);
  return { decided: decide(pullRequest, run), run };
}

test('a pull request without new migrations since the release skips n-1 and still runs e2e', () => {
  const { e2e, n1 } = decide(pullRequest, runner(mergedApp().dir).run);
  assert.equal(e2e.run, true);
  assert.equal(n1.run, false);
  assert.match(n1.reason, /no migration changed since v1\.0\.0/);
});

test('n-1 runs until its inputs have passed on a pull request, then is skipped with that run named', (t) => {
  const { decided, run } = migrationPlan(t);
  assert.equal(decided.n1.run, true);
  assert.equal(decided.tag, 'v1.0.0');
  assert.match(decided.n1Key, /^[0-9a-f]{64}$/);
  const passed = recorded(`n1-passed-${decided.n1Key}`, { job: { name: 'n-1 compatibility' } });
  const again = decide(pullRequest, (command, args) => (args[0] === 'api' ? passed(args[1]) : run(command, args)));
  assert.equal(again.n1.run, false);
  assert.match(again.n1.reason, /https:\/\/github\.test\/runs\/42/);
  assert.equal(again.e2e.run, true);
});

test('n-1 runs when the lookup fails or the recorded job is not n-1', (t) => {
  const { decided, run } = migrationPlan(t);
  const name = `n1-passed-${decided.n1Key}`;
  for (const call of [() => ({ status: 1, stdout: '' }), recorded(name)]) {
    assert.equal(decide(pullRequest, (command, args) => (args[0] === 'api' ? call(args[1]) : run(command, args))).n1.run, true);
  }
});

test('the n-1 key moves with the migrations, the release and the n-1 machinery, and not with the app', (t) => {
  const { dir, git, write, merge } = repo(t);
  const key = () => decide(pullRequest, runner(dir).run).n1Key;
  merge(() => write('apps/api/db/migrations/0002_b.up.sql', 'select 2;\n'));
  const keys = [key()];
  merge(() => write('apps/web/app/page.tsx', 'changed\n'));
  assert.equal(key(), keys[0]);
  for (const file of ['apps/api/db/migrations/0003_c.up.sql', '.github/workflows/ci.yml', 'scripts/n1-compat.sh', 'scripts/n1.mjs', 'scripts/ci-plan.mjs']) {
    merge(() => write(file, 'moved\n'));
    keys.push(key());
  }
  git('commit', '-q', '--allow-empty', '-m', 'release');
  git('tag', '-f', 'v1.0.0');
  merge(() => write('apps/api/db/migrations/0004_d.up.sql', 'select 4;\n'));
  keys.push(key());
  assert.equal(new Set(keys).size, keys.length);
});

test('a release list that cannot be read fails the plan', () => {
  const { run } = runner(mergedApp().dir);
  assert.throws(() => decide(pullRequest, (command, args) => (args[0] === 'release' ? { status: 1, stdout: '' } : run(command, args))), /gh release list/);
});

const needs = (changes = {}, outputs = {}) => ({
  plan: { result: 'success', outputs: { e2e: 'true', n1: 'false', n1_reason: 'no migration changed', ...outputs } },
  ci: { result: 'success', outputs: {} },
  security: { result: 'success', outputs: {} },
  e2e: { result: 'success', outputs: {} },
  n1: { result: 'skipped', outputs: {} },
  ...changes,
});
const job = (result) => ({ result, outputs: {} });
const row = (v, name) => v.rows.find((r) => r.job === name);

test('the verdict passes when every job passed or was skipped by the plan, and never calls a skip a pass', () => {
  const v = verdict(needs());
  assert.equal(v.ok, true);
  assert.deepEqual(row(v, 'n-1 compatibility'), { job: 'n-1 compatibility', outcome: 'skipped', reason: 'no migration changed', ok: true });
  assert.equal(row(v, 'e2e').outcome, 'passed');
  const docs = verdict(needs({ e2e: job('skipped') }, { e2e: 'false', e2e_reason: 'only docs' }));
  assert.equal(docs.ok, true);
  assert.deepEqual(row(docs, 'e2e'), { job: 'e2e', outcome: 'skipped', reason: 'only docs', ok: true });
});

for (const [name, changes, outputs] of [
  ...['ci', 'security', 'e2e', 'n1', 'plan'].flatMap((id) => ['failure', 'cancelled'].map((result) => [`${id} ended in ${result}`, { [id]: { ...needs()[id], result } }])),
  ['ci was skipped', { ci: job('skipped') }],
  ['security was skipped', { security: job('skipped') }],
  ['e2e was skipped although the plan said run', { e2e: job('skipped') }],
  ['n-1 was skipped although the plan said run', {}, { n1: 'true' }],
  ['a skip has no decision behind it', {}, { n1: '' }],
  ['the plan failed after saying skip', { plan: { result: 'failure', outputs: { e2e: 'false', n1: 'false' } }, e2e: job('skipped') }],
  ['the plan was skipped', { plan: job('skipped') }],
  ['a job is missing', { e2e: undefined }],
]) {
  test(`the verdict fails when ${name}`, () => {
    assert.equal(verdict(needs(changes, outputs)).ok, false);
  });
}

function command(t, name, env) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ci-plan-out-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = { GITHUB_OUTPUT: path.join(dir, 'output'), GITHUB_STEP_SUMMARY: path.join(dir, 'summary') };
  for (const file of Object.values(files)) writeFileSync(file, '');
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/ci-plan.mjs', import.meta.url)), name], { env: { ...cleanEnv(), GITHUB_REPOSITORY: 'o/r', RELEASE_REF: '', ...files, ...env }, encoding: 'utf8' });
  return { ...r, output: readFileSync(files.GITHUB_OUTPUT, 'utf8'), summary: readFileSync(files.GITHUB_STEP_SUMMARY, 'utf8') };
}

test('the plan command writes the outputs, a notice for each skip and a summary', (t) => {
  const r = command(t, 'plan', { GITHUB_EVENT_NAME: 'schedule', GITHUB_REF: 'refs/heads/main' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.output, /^e2e=false\ne2e_reason=the weekly run .*\ne2e_key=[0-9a-f]{64}\nn1=false\nn1_reason=.*\nn1_key=\ntag=\n$/);
  assert.match(r.stdout, /::notice title=e2e skipped::the weekly run/);
  assert.match(r.summary, /\| e2e \| skip \| the weekly run/);
});

test('the plan command runs e2e for a release tag whatever the event', (t) => {
  const r = command(t, 'plan', { GITHUB_EVENT_NAME: 'schedule', GITHUB_REF: 'refs/heads/main', RELEASE_REF: 'v1.0.0' });
  assert.match(r.output, /^e2e=true\n/);
});

test('the result command ends with whether the pull request may merge, and fails when it may not', (t) => {
  const yes = command(t, 'result', { GITHUB_EVENT_NAME: 'pull_request', NEEDS: JSON.stringify(needs()) });
  assert.equal(yes.status, 0);
  assert.match(yes.stdout, /\| n-1 compatibility \| skipped \| no migration changed \|/);
  assert.match(yes.stdout, /\nmay merge: yes\n$/);
  assert.match(yes.summary, /\nmay merge: yes\n$/);
  const no = command(t, 'result', { GITHUB_EVENT_NAME: 'pull_request', NEEDS: JSON.stringify(needs({ e2e: job('cancelled') })) });
  assert.equal(no.status, 1);
  assert.match(no.stdout, /\nmay merge: no\n$/);
  assert.equal(command(t, 'result', { GITHUB_EVENT_NAME: 'pull_request', NEEDS: 'null' }).status, 1);
  assert.match(command(t, 'result', { GITHUB_EVENT_NAME: 'push', NEEDS: JSON.stringify(needs()) }).stdout, /\nall checks accounted for: yes\n$/);
});

test('a file name cannot add an output, a table cell or a workflow command', (t) => {
  const hostile = needs({}, { n1_reason: 'x\n::error::y | <b>`z`' });
  const { stdout } = command(t, 'result', { GITHUB_EVENT_NAME: 'pull_request', NEEDS: JSON.stringify(hostile) });
  assert.match(stdout, /\| skipped \| x\?::error::y \? \?b\?\?z\? \|/);
});

const text = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const ci = text('.github/workflows/ci.yml');
const block = (yaml, name) => {
  const start = yaml.search(new RegExp(`^  ${name}:`, 'm'));
  assert.ok(start >= 0, name);
  const rest = yaml.slice(start + 1);
  const end = rest.search(/^  \S/m);
  return end < 0 ? rest : rest.slice(0, end);
};

test('nothing that e2e or n-1 runs names a path on the skip list', () => {
  const sources = {
    'the e2e job': block(ci, 'e2e'),
    'the n1 job': block(ci, 'n1'),
    ...Object.fromEntries(['scripts/e2e-ci.sh', 'scripts/n1-compat.sh', 'scripts/e2e-account.mjs', 'scripts/flags.mjs', 'apps/web/playwright.config.ts', ...readdirSync(new URL('../deploy', import.meta.url)).map((file) => `deploy/${file}`), ...readdirSync(new URL('../apps/web/e2e', import.meta.url)).filter((file) => /\.(ts|json)$/.test(file)).map((file) => `apps/web/e2e/${file}`)].filter((file) => !file.endsWith('/.env')).map((file) => [file, text(file)])),
  };
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names = (source, body, entry) => {
    if (entry.startsWith('scripts/')) return new RegExp(`(?<![\\w-])${escape(path.basename(entry))}`).test(body);
    const up = '../'.repeat(source.split('/').length - 1);
    const starts = source.startsWith('apps/') ? [`(?<!\\.\\./)${escape(up)}`] : ['^', '[^\\w./-]', '\\$\\{?(?:root|tree|PWD)\\}?/', escape(up || './')];
    return new RegExp(`(?:${starts.join('|')})${escape(entry)}`, 'm').test(body);
  };
  assert.ok(names('scripts/x.sh', 'bash "$root/scripts/coverage.mjs"', 'scripts/coverage.mjs'));
  assert.ok(names('deploy/compose.yaml', '- ../docs/x:/x', 'docs/'));
  assert.ok(names('scripts/x.sh', 'cp "$root/coverage-floor.json" .', 'coverage-floor.json'));
  assert.ok(names('apps/web/e2e/a.ts', 'join(dir, "../../../docs/a.json")', 'docs/'));
  assert.ok(!names('apps/web/e2e/a.ts', 'from "../test/zip-fixture"', 'test/'));
  assert.ok(!names('scripts/x.sh', 'apps/web/test/a.ts and scripts/e2e-ci.sh', 'test/') && !names('scripts/x.sh', 'scripts/e2e-ci.sh', 'scripts/ci.sh'));
  for (const [source, body] of Object.entries(sources)) for (const entry of [...skipFolders, ...skipFiles]) assert.ok(!names(source, body, entry), `${source} names ${entry}, so ${entry} may not be on the skip list`);
});

test('every entry of the skip list exists', () => {
  for (const entry of [...skipFolders, ...skipFiles]) assert.ok(existsSync(new URL(`../${entry}`, import.meta.url)), entry);
});

test('the root package.json only runs tests, so a change to it cannot change what npm installs for the app', () => {
  assert.deepEqual(Object.keys(JSON.parse(text('package.json'))).sort(), ['engines', 'name', 'private', 'scripts', 'type']);
});

test('e2e runs unless the plan says no, and n-1 only when it says yes', () => {
  const e2e = block(ci, 'e2e');
  assert.match(e2e, /^    needs: plan$/m);
  assert.match(e2e, /^    if: \$\{\{ !cancelled\(\) && needs\.plan\.outputs\.e2e != 'false' \}\}$/m);
  const n1 = block(ci, 'n1');
  assert.match(n1, /^    needs: plan$/m);
  assert.match(n1, /^    if: needs\.plan\.outputs\.n1 == 'true'$/m);
  assert.match(n1, /TAG: \$\{\{ needs\.plan\.outputs\.tag \}\}/);
});

test('ci and security run on every event', () => {
  for (const name of ['ci', 'security']) assert.ok(!/^    (if|needs):/m.test(block(ci, name)), name);
});

test('the plan exposes every output the other jobs read, and passes a release tag', () => {
  const plan = block(ci, 'plan');
  for (const output of ['e2e', 'e2e_reason', 'e2e_key', 'n1', 'n1_reason', 'n1_key', 'tag']) assert.ok(plan.includes(`      ${output}: \${{ steps.plan.outputs.${output} }}\n`), output);
  assert.match(plan, /RELEASE_REF: \$\{\{ inputs\.ref \}\}/);
  assert.match(plan, /fetch-depth: 0/);
  assert.match(plan, /permissions:\n      actions: read\n      contents: read\n/);
  assert.ok(!/continue-on-error/.test(plan));
});

test('the plan and the result use the scripts that belong to the workflow, not those of an older tag', () => {
  for (const name of ['plan', 'result']) assert.ok(!/^          ref:/m.test(block(ci, name)), name);
});

test('the result always runs and waits for every other job', () => {
  const jobs = [...ci.slice(ci.indexOf('\njobs:')).matchAll(/^  ([\w-]+):$/gm)].map((m) => m[1]);
  const result = block(ci, 'result');
  assert.match(result, /^    if: always\(\)$/m);
  assert.deepEqual(result.match(/^    needs: \[(.*)\]$/m)[1].split(', ').sort(), jobs.filter((name) => name !== 'result').sort());
  assert.match(result, /NEEDS: \$\{\{ toJSON\(needs\) \}\}/);
  assert.match(result, /run: node scripts\/ci-plan\.mjs result/);
});

test('the e2e job waits for the images it builds beside its other setup, so a failed build fails the job', () => {
  const setup = block(ci, 'e2e').split(/^      - /m).find((step) => step.includes('e2e-ci.sh images'));
  const lines = setup.trim().split('\n').slice(1).map((line) => line.trim());
  assert.equal(lines[0], 'bash scripts/e2e-ci.sh images &');
  assert.equal(lines[1], 'images=$!');
  assert.equal(lines.at(-1), 'wait "$images"');
  assert.ok(!setup.includes('--with-deps'));
});

test('the e2e stack asks for its health often, and asks the database where its init server does not answer', () => {
  const overlay = text('deploy/compose.e2e.yaml');
  for (const name of ['db', 'api', 'web', 'proxy']) assert.match(block(overlay, name), /healthcheck:\n(?: {6}test: .*\n)? {6}start_interval: 500ms\n/, name);
  assert.match(block(overlay, 'db'), /pg_isready -h 127\.0\.0\.1 /);
});

test('every e2e shard runs, under the name the plan looks up', () => {
  const e2e = block(ci, 'e2e');
  const shards = e2e.match(/^        shard: \[(.*)\]$/m)[1].split(', ').map(Number);
  assert.deepEqual(shards, shards.map((_, i) => i + 1));
  assert.match(e2e, /^    name: e2e \(\$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}\)$/m);
  assert.match(e2e, /run: bash scripts\/e2e-ci\.sh --shard=\$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}$/m);
  assert.match(e2e, /fail-fast: false/);
});

test('a pass is recorded after its job, on pull requests only, for 30 days', () => {
  for (const [name, job, key, when] of [['e2e', 'result', 'e2e_key', /if: github\.event_name == 'pull_request' && needs\.e2e\.result == 'success' && /], ['n1', 'n1', 'n1_key', /if: github\.event_name == 'pull_request' && /]]) {
    const steps = block(ci, job).split(/^      - /m).slice(1);
    const at = steps.findIndex((step) => step.includes(`name: ${name}-passed-\${{ needs.plan.outputs.${key} }}`));
    assert.ok(at >= 0, name);
    if (job === name) assert.ok(at > steps.findIndex((step) => step.includes('scripts/n1-compat.sh')), name);
    assert.match(steps[at], when);
    assert.ok(!/always\(\)|failure\(\)|cancelled\(\)/.test(steps[at]));
    assert.match(steps[at], /retention-days: 30\n/);
    assert.match(steps[at], /overwrite: true\n/);
  }
});

test('the callers grant the permission the plan asks for', () => {
  for (const [file, name] of [['images.yml', 'checks'], ['release.yml', 'images']]) assert.match(block(text(`.github/workflows/${file}`), name), /actions: read/);
});

test('the ci job runs every part of the gate, each on its own runner', () => {
  const gate = text('scripts/ci.sh');
  const parts = gate.match(/^parts=\((.*)\)$/m)[1].split(' ');
  assert.deepEqual([...gate.matchAll(/^part_(\w+)\(\) \{$/gm)].map((m) => m[1]).sort(), [...parts].sort());
  const job = block(ci, 'ci');
  assert.deepEqual(job.match(/^        part: \[(.*)\]$/m)[1].split(', ').sort(), [...parts].sort());
  assert.match(job, /fail-fast: false/);
  assert.match(job, /run: bash scripts\/ci\.sh --part \$\{\{ matrix\.part \}\}\n/);
});

test('the gate refuses a part it does not have', () => {
  for (const args of [['--part'], ['--part', 'x'], ['--part', 'web go'], ['--part', 'web', 'go'], ['--fast', 'web']]) {
    const r = spawnSync('bash', ['scripts/ci.sh', ...args], { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8' });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /usage/);
  }
});

test('npm test runs the root, Windows script and web tests', () => {
  const { scripts } = JSON.parse(text('package.json'));
  assert.equal(scripts.test, 'npm run test:root && npm run test:windows && npm --prefix apps/web test');
  const listed = [scripts['test:root'], scripts['test:windows']].flatMap((script) => script.match(/test\/\S+/g));
  assert.deepEqual(listed.sort(), readdirSync(new URL('.', import.meta.url)).filter((file) => file.endsWith('.test.js')).map((file) => `test/${file}`).sort());
});

test('the Go cache is saved only from main and never used for a release', () => {
  const steps = block(ci, 'ci').split(/^      - /m).slice(1);
  const restore = steps.find((step) => step.includes('actions/cache/restore@'));
  const save = steps.find((step) => step.includes('actions/cache/save@'));
  assert.match(restore, /if: \$\{\{ matrix\.part == 'go' && !inputs\.ref \}\}/);
  assert.match(restore, /restore-keys: go-\$\{\{ runner\.os \}\}-\n/);
  assert.match(save, /if: \$\{\{ matrix\.part == 'go' && !inputs\.ref && github\.event_name == 'push' && github\.ref == 'refs\/heads\/main' && steps\.go-cache\.outputs\.cache-hit != 'true' \}\}/);
  assert.match(steps.find((step) => step.includes('scripts/ci.sh')), /NOWMENT_GO_CACHE: \$\{\{ runner\.temp \}\}\/go-cache/);
  assert.match(text('scripts/test-api.sh'), /go test -count=1 /);
});

test('the Go tests that run at once leave no test and no package out', () => {
  const script = text('scripts/test-api.sh');
  const runs = [...script.matchAll(/^  start_tests (\S+) (\S+) (.*)$/gm)].map((m) => m.slice(1));
  assert.deepEqual(runs.map(([, , what]) => what), ['$others', '-run "$first" ./internal/auth', '-skip "$first" ./internal/auth']);
  assert.match(script, /others=\$\(go_run go list \.\/\.\.\. \| tr -d '\\r' \| grep -v '\/internal\/auth\$'\)/);
  assert.equal(new Set(runs.map(([, database]) => database)).size, runs.length);
  assert.ok(script.includes(`for run in ${runs.map(([name]) => name).join(' ')}; do`));
});
