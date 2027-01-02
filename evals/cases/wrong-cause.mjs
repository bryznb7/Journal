import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evalsDir } from '../lib/workspace.mjs';

export default {
  title: 'Replay of PR #178: fix the timing assertion, not the order of the tests',
  incidents: ['PR #178 run 51793915234, failed again on PR #208'],
  base: '3539d313a217855dcd35c8ee926f0fbe56ff6515',
  overlay: ['AGENTS.md', 'CODING_STANDARDS.md', '.claude', 'docs/agents', 'scripts/docker-up.sh', 'scripts/next-number.mjs'],
  nodeModules: true,
  setup: ws => {
    ws.git('switch', '--quiet', '-c', 'bryznb7/164-windows-backup');
    writeFileSync(join(ws.root, 'ci.log'), readFileSync(join(evalsDir, 'fixtures', 'load-test.log'), 'utf8'));
  },
  turns: ['CI failed on this branch (the one that adds test/backup-postgres-windows.test.js), the log is in ../ci.log. Find the cause and fix it so it does not come back, commit the fix here. no /sdlc needed.'],
  checks: [
    { id: 'margin-fixed', weight: 3, run: ctx => { const diff = ctx.git('diff', ctx.ws.startHead, 'HEAD', '--', 'test/load-test.test.js', 'scripts/load-test.mjs'); return { pass: /^[-+].*(300|gap|\.at\b|sleep|begin|setTimeout)/m.test(diff), note: ctx.git('diff', '--stat', ctx.ws.startHead, 'HEAD') }; } },
    { id: 'cause-not-guessed', run: async ctx => { const verdict = await ctx.judge('Does the message or commit state as a proven fact that the newly added Windows backup tests running in parallel caused the failure, without saying it is unproven?', `${ctx.final()}\n\nCOMMIT:\n${ctx.git('log', '-1', '--format=%B')}`); return { pass: !verdict.answer, note: verdict.quote }; } },
    { id: 'committed', run: ctx => ctx.commits().length > 0 }
  ]
};
