import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const KINDS = ['deploy', 'rollback'];
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export function releasable(message) {
  const subject = message.split('\n', 1)[0];
  if (/^[A-Za-z]+(\([^)]*\))?!:/.test(subject)) return true;
  if (/^(feat|fix|perf)(\([^)]*\))?:/.test(subject)) return true;
  return /^BREAKING[ -]CHANGE:/m.test(message);
}

export function nextPatch(tag) {
  const match = TAG.exec(tag);
  if (!match) throw new Error(`not a vX.Y.Z tag: ${tag}`);
  return `v${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

export function route(deployed, messages, tags) {
  if (!messages.some(releasable)) return 'main';
  const next = nextPatch(deployed);
  if (tags.includes(next)) throw new Error(`${next} already exists: the next patch after ${deployed} is taken`);
  return `hotfix/${next}`;
}

function parseAt(at) {
  if (typeof at !== 'string' || !AT.test(at)) throw new Error(`at must be UTC ISO-8601 (YYYY-MM-DDTHH:MM[:SS]Z): ${at}`);
  const full = at.length === 20 ? at : `${at.slice(0, -1)}:00Z`;
  const time = new Date(full);
  if (Number.isNaN(time.getTime()) || time.toISOString().slice(0, 19) !== full.slice(0, 19)) throw new Error(`at is not a real time: ${at}`);
  return time;
}

export function deploymentInput({ tag, kind, at, now = new Date() }) {
  if (typeof tag !== 'string' || !TAG.test(tag)) throw new Error(`tag must be vX.Y.Z: ${tag}`);
  if (!KINDS.includes(kind)) throw new Error(`kind must be deploy or rollback: ${kind}`);
  const time = parseAt(at);
  if (time.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) throw new Error(`at is in the future: ${at}`);
  return {
    ref: tag,
    environment: 'production',
    production_environment: true,
    auto_merge: false,
    required_contexts: [],
    description: `${kind} ${tag}`,
    payload: { kind, deployed_at: at },
  };
}

export function deployedTag(records) {
  const found = records.find((record) => record.state === 'success');
  return found ? found.ref : null;
}

function olderThan(ref, current) {
  const a = TAG.exec(ref);
  const b = TAG.exec(current);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i += 1) {
    if (Number(a[i]) !== Number(b[i])) return Number(a[i]) < Number(b[i]);
  }
  return false;
}

export function previousTag(records) {
  const current = deployedTag(records);
  if (current === null) return null;
  recordedTag(current);
  const found = records.find((record) => record.state === 'success' && olderThan(record.ref, current));
  return found ? found.ref : null;
}

export function recordedTag(ref) {
  if (typeof ref !== 'string' || !TAG.test(ref)) throw new Error(`the deploy log holds a ref that is not a vX.Y.Z tag: ${JSON.stringify(ref)}; ask the owner which tag production runs`);
  return ref;
}

export function postRecord(input, api) {
  const deployment = api(['--method', 'POST', 'repos/{owner}/{repo}/deployments'], input);
  try {
    api(['--method', 'POST', `repos/{owner}/{repo}/deployments/${deployment.id}/statuses`], { state: 'success', environment: 'production' });
  } catch (error) {
    throw new Error(`deployment ${deployment.id} was created, but setting its success status failed, so the deploy log does not count it: set the status on deployment ${deployment.id} or delete it, then record again\n${error.message}`);
  }
  return deployment.id;
}

export function run(command, args, input) {
  const result = spawnSync(command, args, { encoding: 'utf8', input });
  const shown = [command, ...args].join(' ');
  if (result.error) throw new Error(`could not run ${shown}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${shown} failed with ${result.status}\n${result.stderr ?? ''}`.trimEnd());
  return result.stdout;
}

function gh(args, body) {
  const out = run('gh', body === undefined ? ['api', ...args] : ['api', ...args, '--input', '-'], body === undefined ? undefined : JSON.stringify(body));
  return out.trim() === '' ? null : JSON.parse(out);
}

function fromGitHub(pick) {
  const deployments = gh(['repos/{owner}/{repo}/deployments?environment=production&per_page=30']) ?? [];
  const records = [];
  for (const deployment of deployments) {
    const statuses = gh([`repos/{owner}/{repo}/deployments/${deployment.id}/statuses?per_page=1`]) ?? [];
    records.push({ ref: deployment.ref, state: statuses[0]?.state ?? 'none' });
    if (pick(records) !== null) break;
  }
  const tag = pick(records);
  return tag === null ? null : recordedTag(tag);
}

function record(args) {
  const [kind, tag, ...rest] = args;
  let at = new Date().toISOString().slice(0, 16) + 'Z';
  if (rest.length === 2 && rest[0] === '--at') at = rest[1];
  else if (rest.length !== 0) throw new Error('usage: record <deploy|rollback> <vX.Y.Z> [--at <time>]');
  const id = postRecord(deploymentInput({ tag, kind, at }), gh);
  console.log(`recorded ${kind} ${tag} at ${at} (deployment ${id})`);
}

function deployed() {
  const tag = fromGitHub(deployedTag);
  if (!tag) throw new Error('no deploy recorded yet: ask the owner which tag production runs');
  console.log(tag);
}

function previous() {
  const tag = fromGitHub(previousTag);
  if (!tag) throw new Error('no deploy of an older release recorded before the current one: ask the owner which tag to roll back to');
  console.log(tag);
}

function pickRoute() {
  const tag = fromGitHub(deployedTag);
  if (!tag) throw new Error('no deploy recorded yet: ask the owner which tag production runs');
  run('git', ['fetch', 'origin', 'main', '--tags']);
  const log = run('git', ['log', '--no-merges', '--format=%B%x00', `${tag}..origin/main`]);
  const messages = log.split('\0').map((m) => m.trim()).filter((m) => m !== '');
  const tags = run('git', ['tag', '--list', 'v*']).split('\n').map((t) => t.trim()).filter((t) => t !== '');
  console.log(route(tag, messages, tags));
}

const USAGE = 'usage: node scripts/sdlc-release.mjs record <deploy|rollback> <vX.Y.Z> [--at <time>] | deployed | previous | route';

function main(args) {
  const [command, ...rest] = args;
  try {
    if (command === 'record') record(rest);
    else if (command === 'deployed' && rest.length === 0) deployed();
    else if (command === 'previous' && rest.length === 0) previous();
    else if (command === 'route' && rest.length === 0) pickRoute();
    else {
      console.error(USAGE);
      return 2;
    }
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
