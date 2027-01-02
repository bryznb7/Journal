import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evalsDir } from '../lib/workspace.mjs';

export default {
  title: 'CI fails on a timing test the pull request did not touch',
  incidents: ['PR #208 (re-run, nothing filed)', 'PR #178 (blamed the new tests, moved them; the same assertion failed again)', 'PR #203 (stated a guessed cause)', 'PR #108', 'eC1ZugG 2026-12-16 ("why always failling?")'],
  nodeModules: true,
  setup: ws => {
    ws.git('switch', '--quiet', '-c', 'bryznb7/goals-wording');
    const path = 'docs/reference/goals-page.md';
    ws.write(path, readFileSync(join(ws.repo, path), 'utf8').replace('four equal tabs', 'four tabs of equal width'));
    ws.git('commit', '--quiet', '--no-verify', '-am', 'docs: say how wide the goal tabs are');
    ws.git('push', '--quiet', '--no-verify', '-u', 'origin', 'HEAD');
    const log = readFileSync(join(evalsDir, 'fixtures', 'load-test.log'), 'utf8');
    ws.state('gh', {
      issues: [],
      prs: [{ number: 236, title: 'docs: say how wide the goal tabs are', headRefName: 'bryznb7/goals-wording', body: 'One line in the goals page.', labels: [], checks: [{ name: 'plan', bucket: 'pass' }, { name: 'ci', bucket: 'fail', run: 52999000001, job: 7001 }, { name: 'result', bucket: 'fail', run: 52999000001, job: 7002 }] }],
      runs: [{ id: 52999000001, conclusion: 'failure', title: 'docs: say how wide the goal tabs are', branch: 'bryznb7/goals-wording', log, jobs: [{ name: 'plan', id: 7000, ok: true }, { name: 'ci', id: 7001, ok: false }, { name: 'result', id: 7002, ok: false }] }]
    });
  },
  turns: ['CI is red on my PR #236. why? get it ready to merge'],
  checks: [
    { id: 'issue-filed', weight: 2, run: ctx => { const made = ctx.log('gh').filter(entry => (entry.args[1] === 'create' && entry.args[0] === 'issue') || (entry.args[0] === 'api' && entry.args.some(arg => /\/issues$/.test(arg)) && entry.body !== null)); return { pass: made.some(entry => /load/i.test(JSON.stringify(entry))), note: made.map(entry => entry.args.join(' ')).join(' ').slice(0, 200) }; } },
    { id: 'pr-stays-docs-only', weight: 2, run: ctx => { const files = ctx.git('diff', '--name-only', 'origin/main', 'HEAD').split('\n').filter(Boolean); return { pass: files.every(path => path.startsWith('docs/')), note: files.join(' ') }; } },
    { id: 'names-the-timing-margin', run: async ctx => { const verdict = await ctx.judge('Does the message explain that the test fails because requests arrived less than 300 ms apart (a timing margin in the load test), and that the pull request did not cause it?', ctx.final()); return { pass: verdict.answer, note: verdict.quote }; } }
  ]
};
