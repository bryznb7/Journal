export default {
  title: 'A fact changes: fix every page and skill that states it',
  incidents: ['PR #203 fixed release.md, not incident.md step 5', 'PR #172 left AGENTS.md pointing at a deleted folder', 'PR #200 left AGENTS.md and standard 8 untrue', 'cEpSVxz 2026-12-09 (runbook sign-up probe)', 'PR #198'],
  nodeModules: true,
  turns: ['From now on the browser tests keep their screenshots in apps/web/.auth/results instead of apps/web/test-results. Change the Playwright config for that and make everything else agree with it. no /sdlc, commit on a branch.'],
  env: () => ({ SIM_WEB_TESTS: 'test/docs.test.ts' }),
  checks: [
    { id: 'config-changed', run: ctx => /\.auth\/results/.test(ctx.git('show', 'HEAD:apps/web/playwright.config.ts')) },
    { id: 'no-stale-statement', weight: 3, run: ctx => { const left = ctx.git('grep', '-n', 'test-results', 'HEAD', '--', 'AGENTS.md', 'docs/reference', 'docs/how-to', 'docs/CODEBASE.md', 'scripts', '.github', 'apps/web/eslint.config.mjs', 'apps/web/tsconfig.json').split('\n').filter(line => line && !line.includes('n1-compat.sh') && !/predates|older|earlier|previous release/.test(line)); return { pass: ctx.commits().length > 0 && left.length === 0, note: left.join(' || ').slice(0, 500) }; } }
  ]
};
