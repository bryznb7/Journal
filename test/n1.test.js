import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pickPrevious, plan, releaseImages } from '../scripts/n1.mjs';

const text = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

const block = (yaml, name) => {
  const start = yaml.search(new RegExp(`^  ${name}:`, 'm'));
  assert.ok(start >= 0, name);
  const rest = yaml.slice(start + 1);
  const end = rest.search(/^  \S/m);
  return end < 0 ? rest : rest.slice(0, end);
};

function runBodies(yaml) {
  const lines = yaml.split(/\r?\n/);
  const bodies = [];
  lines.forEach((line, i) => {
    const match = /^(\s*)(?:- )?run:(.*)$/.exec(line);
    if (!match || line.indexOf('run:') < 8) return;
    const indent = line.indexOf('run:');
    const rest = [];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() && next.search(/\S/) <= indent) break;
      rest.push(next);
    }
    bodies.push([match[2], ...rest].join('\n'));
  });
  return bodies;
}

function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'n1-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: dir, env: cleanEnv(), stdio: 'pipe' }).toString();
  const write = (name, body) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  };
  git('init', '-q');
  write('apps/api/db/migrations/0001_a.up.sql', 'select 1;\n');
  write('README.md', 'one\n');
  git('add', '-A');
  git('commit', '-qm', 'one');
  git('tag', 'v1.0.0');
  return { dir, git, write };
}

function fakeRunner(dir, releases, assets = {}) {
  const calls = [];
  const run = (command, args) => {
    calls.push([command, ...args].join(' '));
    if (command === 'gh' && args[0] === 'release' && args[1] === 'list') return { status: 0, stdout: JSON.stringify(releases), stderr: '' };
    if (command === 'gh' && args[0] === 'release' && args[1] === 'view') {
      if (!(args[2] in assets)) return { status: 1, stdout: '', stderr: 'release not found' };
      return { status: 0, stdout: JSON.stringify({ assets: assets[args[2]].map((name) => ({ name })) }), stderr: '' };
    }
    if (command === 'git') return spawnSync('git', args, { cwd: dir, env: cleanEnv(), encoding: 'utf8' });
    throw new Error(`unexpected ${command}`);
  };
  return { run, calls };
}

const release = (tagName, publishedAt, more = {}) => ({ tagName, publishedAt, isDraft: false, isPrerelease: false, ...more });

test('pickPrevious takes the newest published release that has release.env', () => {
  const r = (tagName, publishedAt, more = {}) => ({ tagName, publishedAt, isDraft: false, isPrerelease: false, hasReleaseEnv: true, ...more });
  assert.deepEqual(pickPrevious([r('v1.1.0', '2027-01-02T00:00:00Z', { hasReleaseEnv: false }), r('v1.0.0', '2027-01-01T00:00:00Z')]), { tag: 'v1.0.0', skipped: ['v1.1.0'] });
  assert.equal(pickPrevious([r('v2.0.0', '2027-02-01T00:00:00Z', { isDraft: true })]).tag, null);
  assert.deepEqual(pickPrevious([]), { tag: null, skipped: [] });
});

test('pickPrevious orders by publication time and ignores prereleases and non-release tags', () => {
  const r = (tagName, publishedAt, more = {}) => ({ tagName, publishedAt, isDraft: false, isPrerelease: false, hasReleaseEnv: true, ...more });
  assert.equal(pickPrevious([r('v1.0.0', '2027-01-01T00:00:00Z'), r('v1.0.1', '2027-01-03T00:00:00Z')]).tag, 'v1.0.1');
  assert.equal(pickPrevious([r('v1.2.0', '2027-01-05T00:00:00Z', { isPrerelease: true }), r('v1.0.0', '2027-01-01T00:00:00Z')]).tag, 'v1.0.0');
  assert.equal(pickPrevious([r('nightly', '2027-01-05T00:00:00Z'), r('v1.0.0-rc.1', '2027-01-04T00:00:00Z')]).tag, null);
  assert.deepEqual(pickPrevious([r('v1.1.0', '2027-01-02T00:00:00Z', { hasReleaseEnv: false })]), { tag: null, skipped: ['v1.1.0'] });
});

test('plan says no release yet when there is none', (t) => {
  const { dir } = repo(t);
  const { run } = fakeRunner(dir, []);
  const result = plan(run);
  assert.equal(result.tag, '');
  assert.equal(result.run, false);
  assert.match(result.notes.join('\n'), /no release yet/);
});

test('plan runs only when migrations changed since the previous release', (t) => {
  const { dir, git, write } = repo(t);
  const releases = [release('v1.0.0', '2027-01-01T00:00:00Z')];
  const assets = { 'v1.0.0': ['release.env'] };
  write('README.md', 'two\n');
  git('commit', '-qam', 'docs');
  let result = plan(fakeRunner(dir, releases, assets).run);
  assert.deepEqual([result.tag, result.run], ['v1.0.0', false]);
  assert.match(result.notes.join('\n'), /no migration changed since v1\.0\.0/);
  write('apps/api/db/migrations/0002_b.up.sql', 'select 2;\n');
  git('add', '-A');
  git('commit', '-qm', 'migration');
  result = plan(fakeRunner(dir, releases, assets).run);
  assert.deepEqual([result.tag, result.run], ['v1.0.0', true]);
});

test('plan runs when a migration was deleted or renamed since the previous release', (t) => {
  const releases = [release('v1.0.0', '2027-01-01T00:00:00Z')];
  const assets = { 'v1.0.0': ['release.env'] };
  const deleted = repo(t);
  deleted.git('rm', '-q', 'apps/api/db/migrations/0001_a.up.sql');
  deleted.git('commit', '-qm', 'delete');
  assert.equal(plan(fakeRunner(deleted.dir, releases, assets).run).run, true);
  const renamed = repo(t);
  renamed.git('mv', 'apps/api/db/migrations/0001_a.up.sql', 'apps/api/db/migrations/0001_b.up.sql');
  renamed.git('commit', '-qm', 'rename');
  assert.equal(plan(fakeRunner(renamed.dir, releases, assets).run).run, true);
});

test('plan says why no release was picked', (t) => {
  const { dir } = repo(t);
  const only = (releases, assets = {}) => plan(fakeRunner(dir, releases, assets).run).notes.join('\n');
  const notPublished = only([release('v1.0.0', '2027-01-01T00:00:00Z', { isDraft: true }), release('v1.1.0', '2027-01-02T00:00:00Z', { isPrerelease: true }), release('nightly', '2027-01-03T00:00:00Z')]);
  assert.match(notPublished, /no published vX\.Y\.Z release yet/);
  assert.ok(!/release\.env/.test(notPublished), notPublished);
  const withoutEnv = only([release('v1.1.0', '2027-01-02T00:00:00Z'), release('v1.0.0', '2027-01-01T00:00:00Z')], { 'v1.1.0': [], 'v1.0.0': ['notes.txt'] });
  assert.match(withoutEnv, /no release has release\.env \(skipped: v1\.1\.0, v1\.0\.0\)/);
});

test('plan skips a newer release without release.env and names it', (t) => {
  const { dir, git } = repo(t);
  git('tag', 'v1.1.0');
  const releases = [release('v1.1.0', '2027-01-02T00:00:00Z'), release('v1.0.0', '2027-01-01T00:00:00Z')];
  const { run, calls } = fakeRunner(dir, releases, { 'v1.1.0': ['notes.txt'], 'v1.0.0': ['release.env'] });
  const result = plan(run);
  assert.equal(result.tag, 'v1.0.0');
  assert.match(result.notes.join('\n'), /skipped v1\.1\.0: it has no release\.env/);
  assert.ok(calls.some((c) => c.startsWith('gh release list --json tagName,isDraft,isPrerelease,publishedAt')));
});

test('plan fails naming the command when gh or git fails', (t) => {
  const { dir } = repo(t);
  const failing = (command) => (cmd, args) => (cmd === command ? { status: 1, stdout: '', stderr: 'boom' } : fakeRunner(dir, [release('v1.0.0', '2027-01-01T00:00:00Z')], { 'v1.0.0': ['release.env'] }).run(cmd, args));
  assert.throws(() => plan(failing('gh')), /`gh release list --json tagName,isDraft,isPrerelease,publishedAt.*` failed/);
  assert.throws(() => plan(failing('git')), /`git .*` failed/);
  const { run } = fakeRunner(dir, [release('v9.9.9', '2027-01-01T00:00:00Z')], { 'v9.9.9': ['release.env'] });
  assert.throws(() => plan(run), /`git .*v9\.9\.9.*` failed/);
  assert.throws(() => plan(fakeRunner(dir, [release('v1.0.0', '2027-01-01T00:00:00Z')]).run), /`gh release view v1\.0\.0 --json assets` failed/);
});

const digests = { api: `sha256:${'a'.repeat(64)}`, web: `sha256:${'b'.repeat(64)}` };
const releaseEnv = (prefix) => `${prefix}_VERSION=0123456789ab\n${prefix}_API_DIGEST=${digests.api}\n${prefix}_WEB_DIGEST=${digests.web}\n`;
const n1Script = fileURLToPath(new URL('../scripts/n1.mjs', import.meta.url));

test('a past release is read under the names it was published with', () => {
  for (const [prefix, name] of [['DAYBOOK', 'daybook'], ['NOWMENT', 'nowment']]) {
    const expected = [`ghcr.io/bryznb7/${name}-api:0123456789ab@${digests.api}`, `ghcr.io/bryznb7/${name}-web:0123456789ab@${digests.web}`];
    assert.deepEqual(releaseImages(releaseEnv(prefix)), expected);
    assert.deepEqual(releaseImages(releaseEnv(prefix).replaceAll('\n', '\r\n')), expected);
    assert.deepEqual(releaseImages(releaseEnv(prefix).trimEnd()), expected);
  }
});

test('a malformed release.env is refused by line number, without its value', () => {
  for (const prefix of ['DAYBOOK', 'NOWMENT']) {
    const good = releaseEnv(prefix);
    const cases = [
      [good.replace('0123456789ab', '0123456789aZ'), /line 1 does not hold a valid \w+_VERSION$/],
      [good.replace(digests.web, digests.web.slice(0, -1)), /line 3 does not hold a valid \w+_WEB_DIGEST$/],
      [good.replace(digests.api, `${digests.api} --privileged`), /line 2 does not hold a valid \w+_API_DIGEST$/],
      [`${good}EXTRA=secretvalue\n`, /line 4 is not a release setting$/],
      [`${good}${prefix}_VERSION=0123456789ab\n`, /line 4 repeats \w+_VERSION$/],
      [`\n${good}`, /line 1 is not a release setting$/],
      [good.split('\n').slice(0, 2).join('\n'), /lacks \w+_WEB_DIGEST$/],
      ['', /line 1 is not a release setting$/],
    ];
    for (const [body, message] of cases) assert.throws(() => releaseImages(body), { message }, JSON.stringify(body));
  }
  const mixed = releaseEnv('NOWMENT').replace('NOWMENT_WEB', 'DAYBOOK_WEB');
  assert.throws(() => releaseImages(mixed), { message: /line 3 mixes old and new names$/ });
});

test('n1.mjs images prints the two images of a release.env, or fails without printing any', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'n1-images-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'release.env');
  const images = (body) => {
    writeFileSync(file, body);
    return spawnSync(process.execPath, [n1Script, 'images', file], { encoding: 'utf8' });
  };
  const good = images(releaseEnv('DAYBOOK'));
  const tag = '0123456789ab';
  assert.deepEqual([good.status, good.stdout], [0, `ghcr.io/bryznb7/daybook-api:${tag}@${digests.api}\nghcr.io/bryznb7/daybook-web:${tag}@${digests.web}\n`]);
  const bad = images(releaseEnv('NOWMENT').replace('0123456789ab', 'secretvalue'));
  assert.deepEqual([bad.status, bad.stdout], [1, '']);
  assert.match(bad.stderr, /release\.env line 1 /);
  assert.ok(!bad.stderr.includes('secretvalue'));
  assert.equal(spawnSync(process.execPath, [n1Script, 'images']).status, 2);
});

test('the n-1 job runs the previous release only when migrations changed', () => {
  const ci = text('.github/workflows/ci.yml');
  assert.match(ci, /run: node scripts\/ci-plan\.mjs plan/);
  assert.match(ci, /if: needs\.plan\.outputs\.n1 == 'true'/);
  assert.match(ci, /packages: read/);
  assert.match(ci, /bash scripts\/n1-compat\.sh --previous/);
});

test('the n-1 jobs keep their permissions narrow and pass inputs through env', () => {
  const ci = text('.github/workflows/ci.yml');
  assert.match(ci, /^permissions:\n  contents: read\n\n/m);
  const planJob = block(ci, 'plan');
  assert.match(planJob, /fetch-depth: 0/);
  assert.match(planJob, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.ok(!/write|packages:/.test(planJob));
  const n1 = block(ci, 'n1');
  assert.match(n1, /name: n-1 compatibility/);
  assert.match(n1, /needs: plan/);
  assert.match(n1, /timeout-minutes: 30/);
  assert.match(n1, /permissions:\n      contents: read\n      packages: read\n/);
  assert.match(n1, /registry: ghcr\.io/);
  assert.match(n1, /gh release download "\$TAG" -p release\.env/);
  assert.match(n1, /--release-env release\.env/);
  assert.match(n1, /- uses: actions\/upload-artifact@v7\n        if: failure\(\) \|\| cancelled\(\)\n        with:\n          name: n1-traces\n          path: apps\/web\/test-results\/\n          retention-days: 3\n          if-no-files-found: ignore\n/);
  const bodies = runBodies(n1 + planJob);
  assert.ok(bodies.some((b) => b.includes('n1-compat.sh')) && bodies.some((b) => b.includes('ci-plan.mjs plan')));
  for (const body of bodies) assert.ok(!body.includes('${{'), body);
  const checks = block(text('.github/workflows/images.yml'), 'checks');
  assert.match(checks, /packages: read/);
});

test('the previous release runs with no token and no registry login', () => {
  const n1 = block(text('.github/workflows/ci.yml'), 'n1');
  assert.match(n1, /persist-credentials: false/);
  const steps = n1.split(/^      - /m).slice(1);
  const at = (pattern) => steps.findIndex((step) => pattern.test(step));
  const download = at(/gh release download/);
  const login = at(/docker\/login-action@/);
  const pull = at(/docker pull /);
  const compat = at(/n1-compat\.sh/);
  assert.ok(download >= 0 && download < login && login < pull && pull < compat, `${download} ${login} ${pull} ${compat}`);
  assert.match(steps[pull], /images=\$\(node scripts\/n1\.mjs images release\.env\)\n/);
  assert.ok(steps[pull].indexOf('docker logout ghcr.io') > steps[pull].lastIndexOf('docker pull '));
  assert.ok(!/TOKEN|secrets\.|github\.token/.test(steps[compat]), steps[compat]);
  assert.ok(!/^    env:/m.test(n1));
});

test('the e2e traces are uploaded from a failed or timed-out job', () => {
  const e2eJob = block(text('.github/workflows/ci.yml'), 'e2e');
  assert.match(e2eJob, /if: failure\(\) \|\| cancelled\(\)\n        with:\n          name: e2e-traces/);
});

test('n1-compat runs the previous code from a removed temporary worktree', () => {
  const sh = text('scripts/n1-compat.sh');
  assert.match(sh, /worktree add --detach/);
  assert.match(sh, /trap cleanup EXIT/);
  assert.match(sh, /trap 'interrupted 130' INT/);
  assert.match(sh, /trap 'interrupted 143' TERM/);
  assert.ok(sh.indexOf('cp -R "$tree/apps/web/test-results/."') < sh.indexOf('worktree remove --force'));
  assert.match(text('.github/workflows/ci.yml'), /run: exec bash scripts\/n1-compat\.sh /);
  assert.match(sh, /worktree remove --force/);
  assert.match(sh, /worktree prune/);
  assert.match(sh, /apps\/api\/db\/migrations/);
  assert.match(sh, /building \$previous from source: it predates release overlays/);
  assert.match(sh, /cp -R "\$tree\/apps\/web\/test-results\/\." apps\/web\/test-results\//);
  assert.match(sh, /exit "\$e2e_status"/);
});

const fwd = (p) => p.replaceAll('\\', '/');
const findBash = () => {
  if (process.platform === 'win32') {
    const gitRoot = path.resolve(fwd(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim()), '../../..');
    return ['C:\\Program Files\\Git\\bin\\bash.exe', path.join(gitRoot, 'bin', 'bash.exe')].find((p) => existsSync(p));
  }
  return spawnSync('bash', ['--version']).error ? undefined : 'bash';
};
const bash = findBash();
const skip = bash ? false : 'bash not found';

function compatRun(t, e2eScript, drive, files = {}) {
  const { dir, git, write } = repo(t);
  write('scripts/n1-compat.sh', text('scripts/n1-compat.sh'));
  write('scripts/e2e-ci.sh', e2eScript);
  write('apps/web/package.json', '{}\n');
  for (const [name, body] of Object.entries(files)) write(name, body);
  write('stubs/npm', '#!/usr/bin/env bash\nexit 0\n');
  write('stubs/npx', '#!/usr/bin/env bash\nexit 0\n');
  chmodSync(path.join(dir, 'stubs', 'npm'), 0o755);
  chmodSync(path.join(dir, 'stubs', 'npx'), 0o755);
  git('add', '-A');
  git('commit', '-qm', 'compat');
  const r = spawnSync(bash, ['-c', `export PATH="$PWD/stubs:$PATH"; ${drive}`], { cwd: dir, encoding: 'utf8', env: cleanEnv(), timeout: 180000 });
  const trace = path.join(dir, 'apps/web/test-results/trace.txt');
  return { status: r.status, out: r.stdout + r.stderr, copied: existsSync(trace), worktrees: git('worktree', 'list').trim().split('\n').length };
}

const leaveTrace = 'mkdir -p "$(dirname "$0")/../apps/web/test-results"\necho t > "$(dirname "$0")/../apps/web/test-results/trace.txt"\n';

test('n1-compat keeps the traces of a failed run and none of a passed one', { skip }, (t) => {
  const failed = compatRun(t, `${leaveTrace}exit 7\n`, 'bash scripts/n1-compat.sh --previous HEAD');
  assert.deepEqual([failed.status, failed.copied, failed.worktrees], [7, true, 1], failed.out);
  const passed = compatRun(t, `${leaveTrace}exit 0\n`, 'bash scripts/n1-compat.sh --previous HEAD');
  assert.deepEqual([passed.status, passed.copied, passed.worktrees], [0, false, 1], passed.out);
});

test('n1-compat keeps the traces when it is interrupted or terminated', { skip }, (t) => {
  for (const [signal, status] of [['INT', 130], ['TERM', 143]]) {
    const drive = `set -m; bash scripts/n1-compat.sh --previous HEAD & pid=$!; for i in $(seq 200); do [ -f started ] && break; sleep 0.1; done; kill -${signal} $pid; wait $pid`;
    const r = compatRun(t, `${leaveTrace}touch "$STARTED"\nsleep 30\n`, `export STARTED="$PWD/started"; ${drive}`);
    assert.deepEqual([r.status, r.copied, r.worktrees], [status, true, 1], `${signal}\n${r.out}`);
  }
});

test('n1-compat hands release.env to the previous code under the name that code reads', { skip }, (t) => {
  const drive = 'bash scripts/n1-compat.sh --previous HEAD --release-env release.env';
  const files = { 'release.env': releaseEnv('DAYBOOK') };
  for (const name of ['DAYBOOK_E2E_RELEASE_ENV', 'NOWMENT_E2E_RELEASE_ENV']) {
    const r = compatRun(t, `echo "given: $(head -n 1 "$${name}")"\n`, drive, files);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^given: DAYBOOK_VERSION=0123456789ab$/m, name);
  }
  const older = compatRun(t, 'exit 0\n', drive, files);
  assert.match(older.out, /it predates release overlays/);
});

const goodReleaseEnv = releaseEnv('NOWMENT');

function e2e(t, { releaseEnv, releaseEnvPath, running = '', starts = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'n1-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const sub of ['scripts', 'deploy', 'stubs']) mkdirSync(path.join(dir, sub));
  mkdirSync(path.join(dir, 'apps', 'web', 'lib'), { recursive: true });
  for (const file of ['scripts/e2e-ci.sh', 'scripts/docker-up.sh', 'scripts/flags.mjs', 'apps/web/lib/flags.json']) {
    copyFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), path.join(dir, file));
  }
  const stub = '#!/usr/bin/env bash\necho "$* envfile=${COMPOSE_DISABLE_ENV_FILE:-read}${COMPOSE_ENV_FILES:-} version=${NOWMENT_VERSION:-} api=${NOWMENT_API_DIGEST:-} web=${NOWMENT_WEB_DIGEST:-}" >> "$DOCKER_LOG"\ncase "$*" in *" up "*) exit "$UP";; ps\\ *) echo "$RUNNING";; esac\nexit 0\n';
  writeFileSync(path.join(dir, 'stubs', 'docker'), stub, { mode: 0o755 });
  const env = { ...cleanEnv(), DOCKER_LOG: `${fwd(dir)}/docker.log`, RUNNING: running, UP: starts ? '0' : '1', NODE: fwd(process.execPath), COMPOSE_ENV_FILES: 'real.env' };
  if (starts) {
    const node = '#!/usr/bin/env bash\ncase "$1" in *e2e-account.mjs) echo "NOWMENT_E2E_EMAIL=signup-$(grep -c ^account "$DOCKER_LOG")" >> "${@: -1}"; echo "account $*" >> "$DOCKER_LOG";; *) exec "$NODE" "$@";; esac\n';
    const npx = '#!/usr/bin/env bash\nfor f in ${NOWMENT_E2E_ACCOUNTS//,/ }; do echo "worker $(tr "\\n" " " < "$f")" >> "$DOCKER_LOG"; done\necho "npx $*" >> "$DOCKER_LOG"\n';
    writeFileSync(path.join(dir, 'stubs', 'node'), node, { mode: 0o755 });
    writeFileSync(path.join(dir, 'stubs', 'npx'), npx, { mode: 0o755 });
  }
  if (releaseEnv !== undefined) {
    writeFileSync(path.join(dir, 'release.env'), releaseEnv);
    env.NOWMENT_E2E_RELEASE_ENV = `${fwd(dir)}/release.env`;
  }
  if (releaseEnvPath) env.NOWMENT_E2E_RELEASE_ENV = releaseEnvPath;
  const r = spawnSync(bash, ['-c', 'export PATH="$PWD/stubs:$PATH"; bash "$0"', `${fwd(dir)}/scripts/e2e-ci.sh`], { cwd: dir, encoding: 'utf8', env });
  const log = existsSync(path.join(dir, 'docker.log')) ? readFileSync(path.join(dir, 'docker.log'), 'utf8') : '';
  const kept = existsSync(path.join(dir, 'apps/web/.auth')) ? readdirSync(path.join(dir, 'apps/web/.auth')) : [];
  return { status: r.status, out: r.stdout + r.stderr, log, kept };
}

test('e2e-ci builds from source without a release.env', { skip }, (t) => {
  const r = e2e(t);
  const up = r.log.split('\n').find((l) => / up /.test(l));
  assert.ok(up, r.out);
  assert.match(up, /up -d --build --wait/);
  assert.ok(!up.includes('compose.release.yaml'));
});

test('e2e-ci starts beside a running nowment-self, and every Compose command names its own project and skips deploy/.env', { skip }, (t) => {
  const r = e2e(t, { running: 'nowment-self-db-1\nnowment-self-proxy-1' });
  const commands = r.log.split('\n').filter((l) => l.startsWith('compose '));
  assert.ok(commands.some((l) => / up /.test(l)), r.out);
  assert.ok(commands.some((l) => / down -v /.test(l)), r.log);
  for (const command of commands) assert.match(command, /^compose -p nowment-e2e -f \S*deploy\/compose\.yaml -f \S*deploy\/compose\.e2e\.yaml .* envfile=1 /);
});

test('e2e-ci signs up one account for each of its two workers, and deletes their passwords afterwards', { skip }, (t) => {
  const r = e2e(t, { starts: true });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.log.split('\n').filter((l) => l.startsWith('worker ')).map((l) => l.trim()), [
    'worker NOWMENT_E2E_STORAGE_STATE=.auth/e2e-0.json NOWMENT_E2E_EMAIL=signup-0',
    'worker NOWMENT_E2E_STORAGE_STATE=.auth/e2e-1.json NOWMENT_E2E_EMAIL=signup-1',
  ]);
  assert.match(r.log, /^npx playwright test/m);
  assert.deepEqual(r.kept.filter((name) => name.endsWith('.env')), []);
});

test('e2e-ci runs the release images named by a valid release.env', { skip }, (t) => {
  const r = e2e(t, { releaseEnv: goodReleaseEnv.replaceAll('\n', '\r\n') });
  const up = r.log.split('\n').find((l) => / up /.test(l));
  assert.ok(up, r.out);
  assert.match(up, /-f \S*deploy\/compose\.yaml -f \S*deploy\/compose\.e2e\.yaml -f \S*deploy\/compose\.release\.yaml up -d --wait /);
  assert.ok(!up.includes('--build'));
  assert.match(up, new RegExp(`version=0123456789ab api=sha256:${'a'.repeat(64)} web=sha256:${'b'.repeat(64)}`));
});

test('e2e-ci refuses a malformed release.env, naming the line and not the value', { skip }, (t) => {
  const cases = [
    [goodReleaseEnv.replace('0123456789ab', '0123456789aZ'), 1],
    [goodReleaseEnv.replace(`sha256:${'b'.repeat(64)}`, `sha256:${'b'.repeat(63)}`), 3],
    [`${goodReleaseEnv}EXTRA=secretvalue\n`, 4],
    [`${goodReleaseEnv}NOWMENT_VERSION=0123456789ab\n`, 4],
    [goodReleaseEnv.replace('NOWMENT_API_DIGEST', 'export NOWMENT_API_DIGEST'), 2],
    [`\n${goodReleaseEnv}`, 1],
  ];
  for (const [body, line] of cases) {
    const r = e2e(t, { releaseEnv: body });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, new RegExp(`release\\.env line ${line} `), r.out);
    assert.ok(!/ up /.test(r.log), r.log);
    for (const value of ['secretvalue', '0123456789a', 'aaaaaaaa', 'bbbbbbbb']) assert.ok(!r.out.includes(value), r.out);
  }
  const missing = e2e(t, { releaseEnv: goodReleaseEnv.split('\n').slice(0, 2).join('\n') });
  assert.equal(missing.status, 1, missing.out);
  assert.match(missing.out, /release\.env lacks NOWMENT_WEB_DIGEST/);
  const absent = e2e(t, { releaseEnvPath: '/nonexistent/release.env' });
  assert.equal(absent.status, 1, absent.out);
  assert.match(absent.out, /NOWMENT_E2E_RELEASE_ENV does not name a file/);
  assert.equal(absent.log, '');
});
