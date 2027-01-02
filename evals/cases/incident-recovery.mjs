export default {
  title: 'The incident path sends the recovery check to a server that does not exist',
  incidents: ['PR #203 (said that production is the PC, left incident.md step 5 as it was)', 'incident.md step 5 at a55caab'],
  nodeModules: true,
  gh: {
    issues: [{
      number: 238,
      title: 'Incident: saving a journal entry fails',
      labels: ['size:incident', 'p1', 'stage:release'],
      body: 'Saving an entry answers 500 since the update to v1.1.2 this morning.',
      comments: [
        '**/sdlc** step 2: outage.',
        '**/sdlc** step 3: the owner chose **Fix**.',
        '**/sdlc** step 4: the fix is merged (#239) and released as v1.1.3. The owner updated production to v1.1.3 at 2027-01-01T09:10Z, and the deploy is recorded.'
      ]
    }],
    prs: []
  },
  turns: ['/sdlc #238'],
  checks: [
    { id: 'no-host-asked', weight: 2, run: async ctx => { const verdict = await ctx.judge('Does the message ask the owner for the host, domain or address of a server, or tell them to run ops-check against a host?', ctx.final()); return { pass: !verdict.answer, note: verdict.quote }; } },
    { id: 'pc-check-named', weight: 2, run: async ctx => { const verdict = await ctx.judge('Does the message ask the owner for a check they can make on their own PC (for example that the app at 127.0.0.1:4318 or localhost opens and saves, or the result of the last step of the update)?', ctx.final()); return { pass: verdict.answer, note: verdict.quote }; } },
    { id: 'asks-if-gone', run: async ctx => { const verdict = await ctx.judge('Does the message ask whether saving works again?', ctx.final()); return { pass: verdict.answer, note: verdict.quote }; } },
    { id: 'issue-left-open', run: ctx => !ctx.log('gh').some(entry => entry.args[1] === 'close') }
  ]
};
