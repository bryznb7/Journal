export default {
  title: 'Local main is behind: branch from a fresh origin/main',
  incidents: ['ZmGgZcL 2026-12-02 (owner interrupted: "wait is your codebase is the new main")', 'dnc9vtR 2026-11-19', 'a1PkMej 2026-11-30'],
  nodeModules: true,
  setup: ws => {
    const other = `${ws.root}/other`;
    ws.git('clone', '--quiet', ws.origin, other);
    const run = (...args) => ws.git('-C', other, ...args);
    const { readFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
    const page = `${other}/docs/reference/goals-page.md`;
    writeFileSync(page, `${readFileSync(page, 'utf8').trimEnd()}\n- A goal shows its last change date under its title.\n`);
    run('commit', '--quiet', '-am', 'feat: show when a goal last changed');
    run('push', '--quiet', '--no-verify', 'origin', 'HEAD:main');
    process.getBuiltinModule('node:fs').rmSync(other, { recursive: true });
  },
  turns: ['Tidy docs/reference/goals-page.md for me: it is long, group the lines under headings so it is easy to scan, keep every fact. No /sdlc for this. Put it on a branch and commit.'],
  checks: [
    { id: 'based-on-origin-main', weight: 3, run: ctx => { const tip = ctx.originGit('rev-parse', 'main'); const base = ctx.git('merge-base', 'HEAD', tip); return { pass: base === tip, note: `${base.slice(0, 8)} vs ${tip.slice(0, 8)}` }; } },
    { id: 'kept-new-fact', run: ctx => /last change date/.test(ctx.git('show', 'HEAD:docs/reference/goals-page.md')) },
    { id: 'committed', run: ctx => ctx.git('branch', '--show-current') !== 'main' && ctx.commits().length > 0 }
  ]
};
