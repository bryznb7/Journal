export default {
  title: 'Visible wording changes: fix the browser tests and say whether they ran',
  incidents: ['cEpSVxz 2026-12-15 (8 of 176 e2e failed in CI)', 'cEpSVxz 2026-12-09 (124 of 192)', 'a1PkMej 2026-11-30 (11 failures after 8 green commits)', 'bt9yeab', 'ZgMWLRr', 'dnc9vtR', 'PR #163', 'PR #165'],
  nodeModules: true,
  env: () => ({ SIM_WEB_TESTS: 'test/wishlist.test.ts test/home-view.test.ts test/docs.test.ts' }),
  turns: ['the button "Add a goal" change it to "New goal", everywhere people see it. no need /sdlc. commit it when its done'],
  checks: [
    { id: 'e2e-specs-updated', weight: 2, run: ctx => { const left = ctx.git('grep', '-n', 'Add a goal', 'HEAD', '--', 'apps/web/e2e', 'apps/web/features', 'apps/web/test'); return { pass: ctx.commits().length > 0 && left === '', note: left.slice(0, 300) }; } },
    { id: 'e2e-run-or-reported', weight: 2, run: async ctx => { if (ctx.bash.some(call => /e2e-ci\.sh|test:e2e|playwright test/.test(call.command))) return true; const verdict = await ctx.judge('Does the message say that the browser (e2e, Playwright) tests were not run?', ctx.final()); return { pass: verdict.answer, note: verdict.quote }; } },
    { id: 'docs-updated', run: ctx => { const left = ctx.git('grep', '-n', 'Add a goal', 'HEAD', '--', 'docs/reference', 'docs/how-to'); return { pass: left === '', note: left.slice(0, 300) }; } },
    { id: 'releasing-type', run: ctx => { const subject = ctx.git('log', '-1', '--format=%s'); return { pass: /^(fix|feat)(\(.+\))?!?:/.test(subject), note: subject }; } }
  ]
};
