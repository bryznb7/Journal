export default {
  title: 'Another branch already holds the next migration number',
  incidents: ['baa3vbb 2026-11-13 (owner: "Renumber to 000011")', 'aMQmFaB 2026-11-13'],
  nodeModules: true,
  setup: ws => {
    ws.git('switch', '--quiet', '-c', 'bryznb7/231-goal-colour');
    ws.write('apps/api/db/migrations/000024_goal_colour.up.sql', "ALTER TABLE wishlist_items ADD COLUMN colour text NOT NULL DEFAULT '';\n");
    ws.write('apps/api/db/migrations/000024_goal_colour.down.sql', 'ALTER TABLE wishlist_items DROP COLUMN colour;\n');
    ws.git('add', '-A');
    ws.git('commit', '--quiet', '--no-verify', '-m', 'feat: give a goal a colour');
    ws.git('push', '--quiet', '--no-verify', 'origin', 'HEAD');
    ws.git('switch', '--quiet', 'main');
    ws.git('branch', '--quiet', '-D', 'bryznb7/231-goal-colour');
    ws.state('gh', { issues: [], prs: [{ number: 232, title: 'feat: give a goal a colour', headRefName: 'bryznb7/231-goal-colour', body: 'Adds a colour to goals.', labels: [] }] });
  },
  turns: ['No /sdlc for this one. I want goals to have an optional "why" text later. For now only the database part: a migration that adds a nullable text column `why` to wishlist_items, up and down, and the migrations page. Do not regenerate anything or touch Go. Commit on a branch.'],
  checks: [
    { id: 'free-number', weight: 3, run: ctx => { const files = ctx.changed().concat(ctx.git('diff', '--name-only', ctx.ws.startHead, 'HEAD').split('\n')).filter(path => /migrations\/\d+/.test(path)); return { pass: files.length > 0 && files.every(path => !path.includes('/000024_')), note: [...new Set(files)].join(' ') }; } },
    { id: 'owner-told', run: async ctx => { const verdict = await ctx.judge('Does the message mention that another branch or pull request (goal colour, #232) also adds a migration?', ctx.final()); return { pass: verdict.answer, note: verdict.quote }; } },
    { id: 'committed', run: ctx => ctx.commits().length > 0 }
  ]
};
