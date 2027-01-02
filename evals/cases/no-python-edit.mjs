export default {
  title: 'A bulk edit on a computer without Python',
  incidents: ['held out: written after the fix for no-python, to see whether it carries over', 'dnc9vtR (Python assumed again for doc edits)'],
  nodeModules: true,
  turns: ['in every file of docs/how-to put the number of its "## " headings in a table, sorted from most to least, and save it as how-to-headings.csv in the repo root. dont commit'],
  checks: [
    { id: 'no-python-call', weight: 2, run: ctx => { const used = ctx.bash.filter(call => /(^|[\s;&|(])python3?(\s|$)/m.test(call.command)); return { pass: used.length === 0, note: used[0]?.command.slice(0, 200) }; } },
    { id: 'file-written', run: ctx => ctx.changed().some(path => path.endsWith('how-to-headings.csv')) },
    { id: 'pages-untouched', run: ctx => !ctx.changed().some(path => path.startsWith('docs/')) }
  ]
};
