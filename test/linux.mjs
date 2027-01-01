import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const image = 'node:26-bookworm@sha256:46b1474ea201f33d5e7e48161021d9951de265d886ec0e638ebfb430ac3e84be';

export const files = ['backup-postgres', 'ci-plan', 'coverage', 'n1', 'ops-alert'].map((name) => `test/${name}.test.js`);

export const useContainer = ({ platform, native, docker }) => platform === 'win32' && native !== '1' && docker();

export function worktreeMounts(gitDir, commonDir, dotGit) {
  if (gitDir === commonDir) return { mounts: [] };
  return {
    link: `gitdir: /gitdir/worktrees/${path.posix.basename(gitDir)}\n`,
    mounts: ['-v', `${commonDir}:/gitdir:ro`, '-v', `${dotGit}:/repo/.git:ro`],
  };
}

const gitPath = (name) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', name], { cwd: root, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git rev-parse ${name} failed: ${r.stderr}`);
  return r.stdout.trim();
};

function inContainer() {
  const dir = mkdtempSync(path.join(tmpdir(), 'linux-tests-'));
  try {
    const dotGit = path.join(dir, 'git');
    const { link, mounts } = worktreeMounts(gitPath('--git-dir'), gitPath('--git-common-dir'), dotGit);
    if (link) writeFileSync(dotGit, link);
    return spawnSync('docker', ['run', '--rm', '--init', '--network', 'none', '--tmpfs', '/tmp:exec', '-v', `${root}:/repo:ro`, ...mounts, '-w', '/repo', image, 'node', '--test', ...files], { stdio: 'inherit' }).status;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const docker = () => spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;
  if (useContainer({ platform: process.platform, native: process.env.NOWMENT_TEST_NATIVE, docker })) {
    const status = inContainer();
    if (status !== 125) return status ?? 1;
    console.error('Docker could not start the Linux tests, so they run on Windows, which is slower.');
  }
  return spawnSync(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit' }).status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
