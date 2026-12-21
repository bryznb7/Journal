import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STAGE = '1D76DB';
const SIZE = '5319E7';

export const LABELS = [
  { name: 'stage:requirements', color: STAGE, description: 'Interviewing the owner and recording decisions.' },
  { name: 'stage:design', color: STAGE, description: 'Choosing test seams, prototyping, and the threat check.' },
  { name: 'stage:spec', color: STAGE, description: 'The spec is being written into the issue body.' },
  { name: 'stage:tickets', color: STAGE, description: 'Splitting the spec into tickets with blocking links.' },
  { name: 'stage:build', color: STAGE, description: 'Building test-first, one ticket at a time.' },
  { name: 'stage:review', color: STAGE, description: 'Code review and, when triggered, security review.' },
  { name: 'stage:release', color: STAGE, description: 'Merged and waiting for a release and deploy.' },
  { name: 'stage:retro', color: STAGE, description: 'Looking back to improve checks and standards.' },
  { name: 'stage:done', color: STAGE, description: 'Shipped, with the retro done.' },
  { name: 'size:tiny', color: SIZE, description: 'Wording or a colour, with no change in behaviour.' },
  { name: 'size:small', color: SIZE, description: 'One feature behaves differently; fits one session.' },
  { name: 'size:large', color: SIZE, description: 'Several sessions or areas; runs the full cycle.' },
  { name: 'size:bug', color: SIZE, description: 'Something is broken; starts with a failing test.' },
  { name: 'size:improve', color: SIZE, description: 'Upkeep from an architecture survey or a sweep.' },
  { name: 'size:deps', color: SIZE, description: 'Dependency upkeep.' },
  { name: 'size:incident', color: SIZE, description: 'The live site is broken or users’ data is at risk now.' },
  { name: 'p1', color: 'B60205', description: 'Do next: broken for users, security, or data at risk.' },
  { name: 'p2', color: 'FBCA04', description: 'Planned: this month’s work.' },
  { name: 'p3', color: 'C2E0C6', description: 'Someday.' },
  { name: 'plan-go', color: '0E8A16', description: 'The owner approved this plan; the plan chain may build it.' },
  { name: 'approved', color: '0E8A16', description: 'The owner reviewed this PR at its head; the plan chain may merge it.' },
  { name: 'privacy-impact', color: 'D93F0B', description: 'Collects, reuses, keeps or shares personal data in a new way.' },
  { name: 'bug', color: 'D73A4A', description: 'Something is not working.' },
  { name: 'enhancement', color: 'A2EEEF', description: 'A new feature or an improvement.' },
  { name: 'needs-triage', color: 'EDEDED', description: 'Maintainer needs to evaluate this issue.' },
  { name: 'needs-info', color: 'D876E3', description: 'Waiting on the reporter for more information.' },
  { name: 'ready-for-agent', color: '0E8A16', description: 'Fully specified, ready for an agent to build.' },
  { name: 'ready-for-human', color: '006B75', description: 'Needs a human to implement.' },
  { name: 'wontfix', color: 'FFFFFF', description: 'Will not be actioned.' },
];

export function labelArgs(label) {
  return ['label', 'create', label.name, '--color', label.color, '--description', label.description, '--force'];
}

function main(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--apply')) {
    console.error('usage: node scripts/sdlc-labels.mjs [--apply]');
    return 2;
  }
  if (args[0] !== '--apply') {
    for (const label of LABELS) console.log(['gh', ...labelArgs(label)].map((a) => JSON.stringify(a)).join(' '));
    return 0;
  }
  for (const label of LABELS) {
    const result = spawnSync('gh', labelArgs(label), { stdio: 'inherit' });
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
