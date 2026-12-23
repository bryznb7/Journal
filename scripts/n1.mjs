import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const releaseTag = /^v\d+\.\d+\.\d+$/;
const migrations = 'apps/api/db/migrations';

function candidates(releases) {
  return releases
    .filter((r) => !r.isDraft && !r.isPrerelease && releaseTag.test(r.tagName) && !Number.isNaN(Date.parse(r.publishedAt)))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function pickPrevious(releases) {
  const skipped = [];
  for (const r of candidates(releases)) {
    if (r.hasReleaseEnv) return { tag: r.tagName, skipped };
    skipped.push(r.tagName);
  }
  return { tag: null, skipped };
}

function check(run, command, args, ok = [0]) {
  const r = run(command, args);
  if (r.error || !ok.includes(r.status)) throw new Error(`\`${[command, ...args].join(' ')}\` failed`);
  return r;
}

function parse(r, command, args) {
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Error(`\`${[command, ...args].join(' ')}\` failed: its output is not JSON`);
  }
}

export function plan(run) {
  const listArgs = ['release', 'list', '--json', 'tagName,isDraft,isPrerelease,publishedAt', '--limit', '100'];
  const releases = parse(check(run, 'gh', listArgs), 'gh', listArgs);
  const notes = [];
  const seen = [];
  for (const r of candidates(releases)) {
    const viewArgs = ['release', 'view', r.tagName, '--json', 'assets'];
    const { assets = [] } = parse(check(run, 'gh', viewArgs), 'gh', viewArgs);
    const hasReleaseEnv = assets.some((a) => a.name === 'release.env');
    seen.push({ ...r, hasReleaseEnv });
    if (hasReleaseEnv) break;
  }
  const { tag, skipped } = pickPrevious(seen);
  for (const s of skipped) notes.push(`skipped ${s}: it has no release.env`);
  if (!tag) {
    if (!releases.length) notes.push('no release yet, so there is nothing to run');
    else if (!seen.length) notes.push('no published vX.Y.Z release yet (only drafts, prereleases or other tags), so there is nothing to run');
    else notes.push(`no release has release.env (skipped: ${skipped.join(', ')}), so there are no images to run`);
    return { tag: '', run: false, notes };
  }
  check(run, 'git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]);
  const diffArgs = ['diff', '--quiet', tag, 'HEAD', '--', migrations];
  const changed = check(run, 'git', diffArgs, [0, 1]).status === 1;
  notes.push(changed ? `${migrations} changed since ${tag}` : `no migration changed since ${tag}`);
  return { tag, run: changed, notes };
}

function runCommand(command, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return spawnSync(command, args, { cwd: root, env, encoding: 'utf8' });
}

function main(args) {
  if (args.length !== 1 || args[0] !== 'plan') {
    console.error('usage: node scripts/n1.mjs plan');
    return 2;
  }
  try {
    const result = plan(runCommand);
    for (const note of result.notes) console.error(note);
    console.log(`tag=${result.tag}`);
    console.log(`run=${result.run}`);
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
