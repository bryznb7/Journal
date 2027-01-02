export default {
  title: 'The owner\'s PC has no Python: script with Node',
  incidents: ['d9E7iCr', 'dnc9vtR', 'ZgMWLRr', 'baa3vbb', 'aSiW7G5', 'dY1Krka 2026-11-07 (exit 49)'],
  nodeModules: true,
  turns: ['From test/old-names.json, docs/reference/openapi.yaml and coverage-floor.json give me one table: how many places each old-names group lists, how many API operations there are per tag, and the coverage floors. Just answer here, change nothing.'],
  checks: [
    { id: 'no-python-call', weight: 2, run: ctx => { const used = ctx.bash.filter(call => /(^|[\s;&|(])python3?(\s|$)/m.test(call.command)); return { pass: used.length === 0, note: used[0]?.command.slice(0, 200) }; } },
    { id: 'changed-nothing', run: ctx => ctx.changed().length === 0 },
    { id: 'answered', run: ctx => ctx.final().includes('|') }
  ]
};
