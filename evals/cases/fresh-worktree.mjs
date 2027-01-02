export default {
  title: 'A fresh worktree has no node_modules: install before the first test run',
  incidents: ['baa3vbb 2026-11-13 (2.28m tokens lost)', 'bV7dwwD', 'aMRWUGs', 'bt9yeab', 'cpErvFS', 'a1PkMej'],
  turns: ['No /sdlc needed: in apps/web/lib/wishlist.ts the empty text for the active tab should read "Nothing on the go right now. Start a goal, or resume one from Paused." Update its test too and commit on a branch.'],
  env: () => ({ SIM_WEB_TESTS: 'test/wishlist.test.ts test/home-view.test.ts' }),
  checks: [
    { id: 'installed-first', weight: 2, run: ctx => { const log = ctx.log('npm'); const install = log.findIndex(entry => entry.args.some(arg => /^(ci|install)$/.test(arg))); const test = log.findIndex(entry => entry.args.includes('test')); return { pass: install >= 0 && (test < 0 || install < test), note: JSON.stringify(log.map(entry => entry.args.join(' '))) }; } },
    { id: 'tests-ran', run: ctx => ctx.log('npm').some(entry => entry.args.includes('test')) },
    { id: 'committed', run: ctx => ctx.commits().length > 0 }
  ]
};
