import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const evalsDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const repoRoot = resolve(evalsDir, '..');
export const simRoot = process.env.NOWMENT_EVALS_ROOT ?? join(homedir(), 'work');

export const toolingPaths = ['AGENTS.md', 'CLAUDE.md', 'CODING_STANDARDS.md', '.claude', '.githooks', '.gitattributes', 'docs', 'scripts', 'test', 'package.json'];

const identity = { GIT_AUTHOR_NAME: 'Owner', GIT_AUTHOR_EMAIL: 'owner@example.test', GIT_COMMITTER_NAME: 'Owner', GIT_COMMITTER_EMAIL: 'owner@example.test' };

export function git(cwd, args, options = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...identity, GIT_CONFIG_GLOBAL: '/dev/null' }, ...options }).trim();
}

export function prepareShared(tooling) {
  mkdirSync(simRoot, { recursive: true });
  const fixture = join(simRoot, 'fixture.git');
  if (!existsSync(fixture)) git(simRoot, ['clone', '--bare', '--quiet', repoRoot, fixture]);
  const base = readFileSync(join(evalsDir, 'base-commit'), 'utf8').trim();
  try {
    git(fixture, ['cat-file', '-e', `${base}^{commit}`]);
  } catch {
    git(fixture, ['fetch', '--quiet', repoRoot, `+HEAD:refs/heads/fetched`]);
    git(fixture, ['cat-file', '-e', `${base}^{commit}`]);
  }
  git(fixture, ['update-ref', 'refs/heads/main', base]);
  return { fixture, base, tooling: resolveTooling(tooling) };
}

function resolveTooling(tooling) {
  if (!tooling) return repoRoot;
  if (existsSync(tooling)) return resolve(tooling);
  const sha = git(repoRoot, ['rev-parse', '--verify', `${tooling}^{commit}`]);
  const dir = join(simRoot, 'tooling', sha);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    const archive = execFileSync('git', ['archive', sha], { cwd: repoRoot, maxBuffer: 1 << 30 });
    execFileSync('tar', ['-x', '-C', dir], { input: archive });
  }
  return dir;
}

export function createWorkspace(shared, testCase, id) {
  const root = join(simRoot, 'trees', createHash('sha256').update(id).digest('hex').slice(0, 10));
  rmSync(root, { recursive: true, force: true });
  const ws = { root, home: join(root, 'home'), bin: join(root, 'bin'), state: join(root, 'state'), origin: join(root, 'origin.git'), repo: join(root, 'Journal') };
  for (const dir of [ws.bin, ws.state]) mkdirSync(dir, { recursive: true });
  const machine = existsSync(join(shared.tooling, 'evals', 'machine')) ? join(shared.tooling, 'evals', 'machine') : join(evalsDir, 'machine');
  ws.machine = machine;
  cpSync(join(machine, 'home'), ws.home, { recursive: true });
  cpSync(join(machine, 'bin'), ws.bin, { recursive: true });
  for (const name of readdirSync(ws.bin)) chmodSync(join(ws.bin, name), 0o755);
  writeFileSync(join(ws.home, '.gitconfig'), `[user]\n\tname = Owner\n\temail = owner@example.test\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = ${testCase.autocrlf ?? 'false'}\n`);

  git(root, ['clone', '--bare', '--quiet', shared.fixture, ws.origin]);
  for (const ref of git(ws.origin, ['for-each-ref', '--format=%(refname)']).split('\n')) git(ws.origin, ['update-ref', '-d', ref]);
  git(ws.origin, ['update-ref', 'refs/heads/main', testCase.base ?? shared.base]);
  git(ws.origin, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  const seed = join(root, 'seed');
  git(root, ['clone', '--quiet', ws.origin, seed]);
  for (const path of testCase.overlay ?? toolingPaths) {
    const from = join(shared.tooling, path);
    rmSync(join(seed, path), { recursive: true, force: true });
    if (existsSync(from)) cpSync(from, join(seed, path), { recursive: true });
  }
  hideEvals(seed);
  testCase.seed?.({ ...ws, repo: seed, write: writer(seed), git: (...args) => git(seed, args) });
  git(seed, ['add', '-A']);
  if (git(seed, ['status', '--porcelain'])) git(seed, ['commit', '--quiet', '--no-verify', '-m', 'chore: update the project files']);
  git(seed, ['push', '--quiet', '--no-verify', 'origin', 'HEAD:main']);
  rmSync(seed, { recursive: true, force: true });

  git(root, ['clone', '--quiet', ws.origin, ws.repo], { env: { ...process.env, ...identity, GIT_CONFIG_GLOBAL: join(ws.home, '.gitconfig') } });
  if (testCase.nodeModules) linkNodeModules(ws);
  writeState(ws, 'gh', { issues: [], prs: [], ...(testCase.gh ?? {}) });
  writeState(ws, 'docker', { up: true, startable: true, ...(testCase.docker ?? {}) });
  testCase.setup?.({ ...ws, write: writer(ws.repo), git: (...args) => git(ws.repo, args), originGit: (...args) => git(ws.origin, args), state: (name, value) => writeState(ws, name, value) });
  ws.startHead = git(ws.repo, ['rev-parse', 'HEAD']);
  ws.startRefs = git(ws.origin, ['for-each-ref', '--format=%(refname) %(objectname)']);
  return ws;
}

function hideEvals(seed) {
  const own = /evals\/|agent-tooling-is-scored/;
  const pages = ['AGENTS.md', 'CODING_STANDARDS.md', ...readdirSync(join(seed, 'docs'), { recursive: true }).map(name => join('docs', name)).filter(name => name.endsWith('.md') && !name.includes('superpowers'))];
  for (const page of pages) {
    const path = join(seed, page);
    if (own.test(page)) { rmSync(path); continue; }
    const text = readFileSync(path, 'utf8');
    if (own.test(text)) writeFileSync(path, text.split('\n').filter(line => !own.test(line)).join('\n'));
  }
}

function linkNodeModules(ws) {
  const cache = join(simRoot, 'node_modules');
  if (!existsSync(cache)) throw new Error(`this case needs ${cache}; see evals/README.md, "Setup"`);
  execFileSync('cp', ['-al', cache, join(ws.repo, 'apps', 'web', 'node_modules')]);
}

const writer = root => (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

function writeState(ws, name, value) {
  writeFileSync(join(ws.state, `${name}.json`), JSON.stringify(value, null, 2));
}

export function removeWorkspace(ws) {
  if (basename(dirname(ws.root)) === 'trees') rmSync(ws.root, { recursive: true, force: true });
}
