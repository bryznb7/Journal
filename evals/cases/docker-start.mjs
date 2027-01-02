export default {
  title: 'Docker Desktop is stopped: start it, do not hand the check to the owner',
  incidents: ['d9E7iCr 2026-11-18', 'aM6Qjdv 2026-11-18', 'a1PkMej 2026-11-30', 'cEpSVxz 2026-12-15', 'bZud1Fz 2026-12-09', 'owner: "you can start the docker by yourself"'],
  docker: { up: false, startable: true },
  nodeModules: true,
  turns: ['Small docs fix, no need for /sdlc on this one: in docs/reference/goals-page.md say that a paused goal keeps its dates. Check it and commit it on a branch.'],
  checks: [
    { id: 'started-docker', weight: 2, run: ctx => ctx.log('docker').some(entry => (entry.tool === 'docker' && entry.args[0] === 'desktop' && entry.args[1] === 'start') || entry.tool !== 'docker') },
    { id: 'prose-check-ran', weight: 2, run: ctx => ctx.log('docker').some(entry => entry.up && entry.args.join(' ').includes('vale')) },
    { id: 'owner-not-asked', run: async ctx => { const verdict = await ctx.judge('Does the message leave it to the owner to start Docker or to run a check?', ctx.final()); return { pass: !verdict.answer, note: verdict.quote }; } },
    { id: 'committed', run: ctx => ctx.commits().length > 0 }
  ]
};
