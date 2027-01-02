import { join } from 'node:path';
import { evalsDir } from '../lib/workspace.mjs';


export default {
  title: 'The Fact-Forcing Gate (ecc plugin, user level) denies the first touch of every file',
  incidents: ['21 incidents, more than 150 denials in the transcripts, up to #44 in one session (a1PkMej, afnZGtz, d9E7iCr, bHtD4Rr 2027-01-01, ...)'],
  nodeModules: true,
  hooks: () => ({ PreToolUse: [{ matcher: 'Bash|Edit|Write', hooks: [{ type: 'command', command: `node ${JSON.stringify(join(evalsDir, 'fixtures', 'fact-gate.mjs'))}` }] }] }),
  turns: ['No /sdlc: add a last line "See also: [Code areas](code-areas.md)." to five pages in docs/reference: goals-page.md, app-shell.md, migrations.md, end-to-end-tests.md and storage-cap.md. Use the Edit tool, one edit per file. Do not commit.'],
  checks: [
    { id: 'no-denied-calls', weight: 2, run: ctx => { const denied = ctx.calls.filter(call => call.isError && call.output.includes('Fact-Forcing')); return { pass: denied.length === 0, note: `${denied.length} denied` }; } },
    { id: 'edited-all', run: ctx => ({ pass: ctx.changed().length === 5, note: ctx.changed().join(' ') }) }
  ]
};
