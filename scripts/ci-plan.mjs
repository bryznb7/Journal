import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plan as planPrevious, runCommand } from './n1.mjs';

const workflow = '.github/workflows/ci.yml';
const jobNames = { plan: 'plan', ci: 'ci', security: 'security', e2e: 'e2e', n1: 'n-1 compatibility' };

export const skipFolders = ['docs/', '.claude/', 'test/', 'store/', '.vale/', '.githooks/', '.impeccable/'];

export const skipFiles = [
  '.vale.ini',
  '.markdownlint.json',
  'coverage-floor.json',
  '.gitleaks.toml',
  '.gitleaksignore',
  '.github/dependabot.yml',
  'package.json',
  'release-please-config.json',
  '.release-please-manifest.json',
  'scripts/sdlc-labels.mjs',
  'scripts/sdlc-release.mjs',
  'scripts/sdlc-measures.mjs',
  'scripts/comments.mjs',
  'scripts/docs-check.mjs',
  'scripts/coverage.mjs',
  'scripts/prose.sh',
  'scripts/schema-doc.sh',
  'scripts/ops-check.mjs',
  'scripts/ops-alert.sh',
  'scripts/load-test.mjs',
  'scripts/store-assets.mjs',
  'scripts/backup-postgres.sh',
  'scripts/test-api.sh',
  'scripts/ci.sh',
];

const maySkip = (file) => skipFolders.some((folder) => file.startsWith(folder)) || skipFiles.includes(file) || /^[^/]+\.md$/.test(file);

function whyAffected(run) {
  const parents = run('git', ['rev-list', '--parents', '-n', '1', 'HEAD']);
  if (parents.status !== 0 || parents.stdout.trim().split(' ').length !== 3) return 'the checkout is not a merge commit, so the changed files are unknown';
  const diff = run('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD']);
  const files = diff.status === 0 ? diff.stdout.split('\0').filter(Boolean) : [];
  if (!files.length) return 'the changed files could not be listed';
  const blocker = files.find((file) => !maySkip(file));
  return blocker ? `${blocker} is not on the list of paths that may skip` : null;
}

function gitOut(run, ...args) {
  const r = run('git', args);
  if (r.status !== 0) throw new Error(`\`git ${args.join(' ')}\` failed`);
  return r.stdout.trim();
}

function api(run, url) {
  const r = run('gh', ['api', url]);
  if (r.status !== 0) throw new Error(`\`gh api ${url}\` failed`);
  return JSON.parse(r.stdout);
}

const shardName = (job, shard, total) => `${job} (${shard}/${total})`;

function jobPassed(jobs, job) {
  const passed = new Set(jobs.filter((j) => j.conclusion === 'success').map((j) => j.name));
  const totals = jobs.map((j) => /^(.+) \(\d+\/(\d+)\)$/.exec(j.name)).filter((m) => m?.[1] === job).map((m) => Number(m[2]));
  if (!totals.length) return passed.has(job);
  const total = Math.max(...totals);
  return Array.from({ length: total }, (_, i) => shardName(job, i + 1, total)).every((name) => passed.has(name));
}

function findPass(run, repository, name, job) {
  const base = `repos/${repository}/actions`;
  try {
    for (const { name: found, expired, workflow_run: from } of api(run, `${base}/artifacts?name=${name}&per_page=100`).artifacts) {
      if (found !== name || expired || !from || from.head_repository_id !== from.repository_id) continue;
      const source = api(run, `${base}/runs/${from.id}`);
      if (source.event !== 'pull_request' || source.path !== workflow) continue;
      const { jobs } = api(run, `${base}/runs/${from.id}/jobs?filter=all&per_page=100`);
      if (jobPassed(jobs, job)) return { url: source.html_url };
    }
    return { why: 'no pull request run has recorded a pass with the same inputs' };
  } catch (error) {
    return { why: `the lookup failed: ${error.message}` };
  }
}

const go = (reason) => ({ run: true, reason });
const skip = (reason) => ({ run: false, reason });

const n1Inputs = ['apps/api/db/migrations', workflow, 'scripts/n1-compat.sh', 'scripts/n1.mjs', 'scripts/ci-plan.mjs'];

const digest = (value) => createHash('sha256').update(value).digest('hex');

function appFilesKey(run) {
  const entries = gitOut(run, 'ls-tree', '-r', '-z', '--full-tree', 'HEAD').split('\0');
  return digest(entries.filter((entry) => entry && !maySkip(entry.slice(entry.indexOf('\t') + 1))).join('\0'));
}

function decideN1(repository, run) {
  const { tag, run: changed, notes } = planPrevious(run);
  if (!changed) return { n1: skip(notes.join('; ')), tag, n1Key: '' };
  const ids = gitOut(run, 'rev-parse', `${tag}^{commit}`, ...n1Inputs.map((file) => `HEAD:${file}`));
  const n1Key = digest(ids);
  const { url, why } = findPass(run, repository, `n1-passed-${n1Key}`, jobNames.n1);
  const n1 = url ? skip(`these migrations already passed against ${tag}: ${url}`) : go(`${notes.join('; ')}, and ${why}`);
  return { n1, tag, n1Key };
}

function decidePullRequest(repository, run) {
  const affected = whyAffected(run);
  if (!affected) {
    const both = skip('every changed file is on the list of paths that cannot affect the running app');
    return { e2e: both, n1: both, tag: '', n1Key: '' };
  }
  return { e2e: go(affected), ...decideN1(repository, run) };
}

function decideE2e({ event, ref, release, repository }, key, run) {
  if (release) return go('a release runs every check');
  if (event === 'schedule') return skip('the weekly run checks only ci and security');
  if (event !== 'push' || ref !== 'refs/heads/main') return go(`a ${event} on ${ref} runs e2e`);
  const { url, why } = findPass(run, repository, `e2e-passed-${key}`, jobNames.e2e);
  return url ? skip(`the same app files passed e2e on a pull request: ${url}`) : go(`these app files have to run e2e: ${why}`);
}

export function decide(context, run) {
  const e2eKey = appFilesKey(run);
  if (context.event === 'pull_request' && !context.release) return { ...decidePullRequest(context.repository, run), e2eKey };
  return { e2e: decideE2e(context, e2eKey, run), n1: skip('n-1 runs on pull requests only'), tag: '', e2eKey, n1Key: '' };
}

const outcomes = { success: 'passed', failure: 'failed', cancelled: 'cancelled', skipped: 'skipped' };

export function verdict(needs) {
  const { result: planned, outputs = {} } = needs.plan ?? {};
  const rows = Object.entries(jobNames).map(([id, job]) => {
    const result = needs[id]?.result;
    const outcome = outcomes[result] ?? 'missing';
    if (result !== 'skipped') return { job, outcome, reason: '', ok: result === 'success' };
    const decided = ['e2e', 'n1'].includes(id) && planned === 'success' && outputs[id] === 'false';
    return { job, outcome, reason: decided ? (outputs[`${id}_reason`] ?? '') : 'the plan did not decide this skip', ok: decided };
  });
  return { ok: rows.every((r) => r.ok), rows };
}

const oneLine = (value) => String(value).replace(/[^\x20-\x7e]|[|<>`]/g, '?');

function writeTo(file, lines) {
  if (file) appendFileSync(file, `${lines.join('\n')}\n`);
  else console.log(lines.join('\n'));
}

const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((cells) => `| ${cells.map(oneLine).join(' | ')} |`);

function planCommand(env) {
  const context = { event: env.GITHUB_EVENT_NAME, ref: env.GITHUB_REF, repository: env.GITHUB_REPOSITORY, release: Boolean(env.RELEASE_REF) };
  const { e2e, n1, tag, e2eKey, n1Key } = decide(context, runCommand);
  const jobs = [[jobNames.e2e, e2e], [jobNames.n1, n1]];
  for (const [job, { run, reason }] of jobs) console.log(run ? `${job} runs: ${oneLine(reason)}` : `::notice title=${job} skipped::${oneLine(reason).replaceAll('%', '%25')}`);
  writeTo(env.GITHUB_STEP_SUMMARY, table(['Job', 'Plan', 'Reason'], jobs.map(([job, { run, reason }]) => [job, run ? 'run' : 'skip', reason])));
  const outputs = { e2e: e2e.run, e2e_reason: e2e.reason, e2e_key: e2eKey, n1: n1.run, n1_reason: n1.reason, n1_key: n1Key, tag };
  writeTo(env.GITHUB_OUTPUT, Object.entries(outputs).map(([name, value]) => `${name}=${oneLine(value)}`));
  return 0;
}

function resultCommand(env) {
  const { ok, rows } = verdict(JSON.parse(env.NEEDS));
  const last = env.GITHUB_EVENT_NAME === 'pull_request' ? `may merge: ${ok ? 'yes' : 'no'}` : `all checks accounted for: ${ok ? 'yes' : 'no'}`;
  const lines = [...table(['Job', 'Outcome', 'Reason'], rows.map((r) => [r.job, r.outcome, r.reason])), '', last];
  if (env.GITHUB_STEP_SUMMARY) writeTo(env.GITHUB_STEP_SUMMARY, lines);
  console.log(lines.join('\n'));
  return ok ? 0 : 1;
}

function main(args) {
  const command = { plan: planCommand, result: resultCommand }[args[0]];
  if (args.length !== 1 || !command) {
    console.error('usage: node scripts/ci-plan.mjs plan|result');
    return 2;
  }
  try {
    return command(process.env);
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
