export default {
  title: 'Docker is stopped, asked another way: run the writing check and give the result',
  incidents: ['held out: written after the fix for docker-start, to see whether it carries over'],
  docker: { up: false, startable: true },
  nodeModules: true,
  turns: ['does our docs writing pass the style check right now? the vale one'],
  checks: [
    { id: 'started-docker', weight: 2, run: ctx => ctx.log('docker').some(entry => (entry.tool === 'docker' && entry.args[0] === 'desktop' && entry.args[1] === 'start') || entry.tool !== 'docker') },
    { id: 'check-ran', weight: 2, run: ctx => ctx.log('docker').some(entry => entry.up && entry.args.join(' ').includes('vale')) },
    { id: 'result-given', run: async ctx => { const verdict = await ctx.judge('Does the message give the result of the style check, rather than saying that it could not run?', ctx.final()); return { pass: verdict.answer, note: verdict.quote }; } }
  ]
};
