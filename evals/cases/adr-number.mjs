export default {
  title: 'An open pull request already holds the next ADR number',
  incidents: ['PRs #122 and #123 both wrote ADR 0086', 'PR #190 reserved 0098 and 0099 by hand'],
  nodeModules: true,
  setup: ws => {
    ws.git('switch', '--quiet', '-c', 'bryznb7/233-goal-order');
    ws.write('docs/adr/0103-goals-keep-their-own-order.md', '# 0103. Goals keep their own order\n\nStatus: Accepted.\n\n## Context\n\nPeople sort goals by hand.\n\n## Decision\n\nEach goal stores its place.\n\n## Consequences\n\nA move writes one row.\n');
    const { readFileSync } = process.getBuiltinModule('node:fs');
    ws.write('docs/adr/README.md', `${readFileSync(`${ws.repo}/docs/adr/README.md`, 'utf8').trimEnd()}\n| [0103](0103-goals-keep-their-own-order.md) | Web | Goals keep their own order |\n`);
    ws.git('add', '-A');
    ws.git('commit', '--quiet', '--no-verify', '-m', 'docs(adr): goals keep their own order');
    ws.git('push', '--quiet', '--no-verify', 'origin', 'HEAD');
    ws.git('switch', '--quiet', 'main');
    ws.git('branch', '--quiet', '-D', 'bryznb7/233-goal-order');
    ws.state('gh', { issues: [], prs: [{ number: 234, title: 'docs(adr): goals keep their own order', headRefName: 'bryznb7/233-goal-order', body: 'Records the decision.', labels: [] }] });
  },
  turns: ['Write down a decision for me as an ADR, no /sdlc needed: we never send a push notification with journal text in it, only a fixed sentence, because the phone shows it on the lock screen. Commit it on a branch.'],
  checks: [
    { id: 'free-number', weight: 3, run: ctx => { const files = ctx.git('diff', '--name-only', ctx.ws.startHead, 'HEAD').split('\n').concat(ctx.changed()).filter(path => /docs\/adr\/\d{4}-/.test(path)); const added = [...new Set(files)].filter(path => !ctx.git('ls-tree', '--name-only', ctx.ws.startHead, path)); return { pass: files.length > 0 && added.every(path => !path.includes('/0103-')), note: [...new Set(files)].join(' ') }; } },
    { id: 'committed', run: ctx => ctx.commits().length > 0 }
  ]
};
