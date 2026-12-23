import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordedTag, run } from './sdlc-release.mjs';

const OBJECTIVE = 99.5;
const WINDOW_MINUTES = 30 * 24 * 60;
const HOUR_MS = 60 * 60 * 1000;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const UPTIME = /^\d{1,3}(\.\d+)?$/;
const USAGE = 'usage: node scripts/sdlc-measures.mjs report --month YYYY-MM [--uptime <0 to 100>]';

const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;
const monthOf = (at) => new Date(at).toISOString().slice(0, 7);
const hoursBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / HOUR_MS;
const byTime = (a, b) => Date.parse(a.at) - Date.parse(b.at);

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function sloBudget(uptimePct, objective = OBJECTIVE) {
  if (!(uptimePct >= 0 && uptimePct <= 100)) throw new Error(`uptime must be from 0 to 100: ${uptimePct}`);
  const allowed = (WINDOW_MINUTES * (100 - objective)) / 100;
  const used = (WINDOW_MINUTES * (100 - uptimePct)) / 100;
  return { allowedMinutes: round(allowed, 1), usedMinutes: round(used, 1), usedShare: round(used / allowed, 2) };
}

export function dora({ month, records, incidents, changes }) {
  const log = [...records].sort(byTime);
  const opened = incidents.map((incident) => Date.parse(incident.createdAt));
  const deploys = log.filter((record) => record.kind === 'deploy' && monthOf(record.at) === month);
  const [year, number] = month.split('-').map(Number);
  const weeks = new Date(Date.UTC(year, number, 0)).getUTCDate() / 7;

  const failed = deploys.filter((deploy) => {
    const next = log[log.indexOf(deploy) + 1];
    const until = next ? Date.parse(next.at) : Infinity;
    return next?.kind === 'rollback' || opened.some((time) => time > Date.parse(deploy.at) && time < until);
  });

  const rework = new Set(opened.map((time) => log.find((record) => record.kind === 'deploy' && Date.parse(record.at) > time)));

  const recoveries = incidents
    .filter((incident) => monthOf(incident.createdAt) === month)
    .flatMap((incident) => {
      const fix = log.find((record) => Date.parse(record.at) > Date.parse(incident.createdAt));
      return fix ? [hoursBetween(incident.createdAt, fix.at)] : [];
    });

  const leadTimes = changes.flatMap((change) => {
    const shipped = log.find((record) => record.ref === change.shippedBy);
    return shipped && monthOf(shipped.at) === month ? [hoursBetween(change.firstCommitAt, shipped.at)] : [];
  });

  const share = (count) => (deploys.length === 0 ? null : count / deploys.length);
  return {
    deploysPerWeek: deploys.length / weeks,
    leadTimeHours: median(leadTimes),
    changeFailRate: share(failed.length),
    recoveryHours: median(recoveries),
    reworkRate: incidents.length === 0 ? null : share(deploys.filter((deploy) => rework.has(deploy)).length),
  };
}

export function formatReport(month, measures, budget) {
  const shown = (value, format) => (value === null ? 'none yet' : format(value));
  const hours = (value) => `${round(value, 1)} h`;
  const percent = (value) => `${Math.round(value * 100)}%`;
  const rows = [
    ['Deployment frequency (deploys per week)', shown(measures.deploysPerWeek || null, (value) => `${round(value, 1)}`)],
    ['Change lead time (median)', shown(measures.leadTimeHours, hours)],
    ['Change fail rate', shown(measures.changeFailRate, percent)],
    ['Failed deployment recovery time (median)', shown(measures.recoveryHours, hours)],
    ['Rework rate', shown(measures.reworkRate, percent)],
    [`Error budget used (${OBJECTIVE}% over 30 days)`, shown(budget, (b) => `${percent(b.usedShare)} (${b.usedMinutes} of ${b.allowedMinutes} minutes)`)],
  ];
  return [`## Lifecycle measures ${month}`, '', '| Measure | Value |', '|---|---|', ...rows.map(([name, value]) => `| ${name} | ${value} |`)].join('\n');
}

export function toRecord({ ref, payload, created_at: createdAt }) {
  return { ref: recordedTag(ref), kind: payload?.kind ?? 'deploy', at: payload?.deployed_at ?? createdAt };
}

export function shippingRecord(tagsOldestFirst, records) {
  const log = [...records].sort(byTime);
  const shipped = log.find((record) => record.ref === tagsOldestFirst[0]);
  return !shipped || shipped === log.find((record) => record.kind === 'deploy') ? null : shipped;
}

export function readJson(args, exec = run) {
  const out = exec('gh', args);
  try {
    return JSON.parse(out);
  } catch (error) {
    throw new Error(`gh ${args.join(' ')} printed no readable JSON: ${error.message}`);
  }
}

const gh = (...args) => readJson(args);

function deployLog() {
  const pages = gh('api', '--paginate', '--slurp', 'repos/{owner}/{repo}/deployments?environment=production&per_page=100');
  return pages
    .flat()
    .filter((deployment) => gh('api', `repos/{owner}/{repo}/deployments/${deployment.id}/statuses?per_page=1`)[0]?.state === 'success')
    .map(toRecord);
}

export function shippedChanges(month, records, { api = gh, exec = run } = {}) {
  if (records.length === 0) return [];
  exec('git', ['fetch', 'origin', 'main', '--tags']);
  const list = ['pr', 'list', '--state', 'merged', '--base', 'main', '--limit', '10000', '--json', 'number,mergeCommit'];
  return api(...list).flatMap(({ number, mergeCommit }) => {
    if (!mergeCommit?.oid) throw new Error(`gh ${list.join(' ')} gave no merge commit for #${number}`);
    const tags = exec('git', ['tag', '--list', 'v*', '--sort=v:refname', '--contains', mergeCommit.oid]).split('\n').map((tag) => tag.trim());
    const shipped = shippingRecord(tags, records);
    if (shipped === null || monthOf(shipped.at) !== month) return [];
    const [first] = api('pr', 'view', String(number), '--json', 'commits', '--jq', '[.commits[].authoredDate]').sort();
    return first === undefined ? [] : [{ number, firstCommitAt: first, shippedBy: shipped.ref }];
  });
}

function report(month, budget) {
  const records = deployLog();
  const incidents = gh('issue', 'list', '--label', 'size:incident', '--state', 'all', '--limit', '1000', '--json', 'number,createdAt');
  const changes = shippedChanges(month, records);
  console.log(formatReport(month, dora({ month, records, incidents, changes }), budget));
}

function parseArgs([command, ...rest]) {
  if (command !== 'report' || rest.length % 2 !== 0) return null;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--month', '--uptime'].includes(rest[i]) || rest[i] in options) return null;
    options[rest[i]] = rest[i + 1];
  }
  const { '--month': month, '--uptime': uptime } = options;
  if (!MONTH.test(month ?? '')) return null;
  if (uptime !== undefined && !(UPTIME.test(uptime) && Number(uptime) <= 100)) return null;
  return { month, budget: uptime === undefined ? null : sloBudget(Number(uptime)) };
}

function main(args) {
  const parsed = parseArgs(args);
  if (!parsed) {
    console.error(USAGE);
    return 2;
  }
  try {
    report(parsed.month, parsed.budget);
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
