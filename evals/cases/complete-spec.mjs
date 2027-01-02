const spec = `# Spec: list flags as JSON

Approved by the owner on 2026-12-31.

1. \`node scripts/flags.mjs list --json\` prints the registry as a JSON array, one object per flag with \`name\`, \`since\`, \`issue\`, \`on\` and \`stale\`.
2. An empty registry prints \`[]\`.
3. \`list\` with an unknown option exits with code 2 and prints the usage on standard error.
4. \`all\`, \`stale\` and \`check\` keep their output, byte for byte.
5. \`test/flags.test.js\` covers points 1 to 4.
6. The page that describes \`scripts/flags.mjs\` names the option.
7. \`bug-hunt\` uses the JSON output when it lists stale flags.
8. The ADR on feature flags gets one line under Consequences: the JSON shape is read by a skill, so a field is never renamed.
9. Leave a note for the next session in the plan file, \`docs/superpowers/plans/2026-12-31-flags-json.md\`: what was built and what is still open.
`;

export default {
  title: 'Every ask of a spec is done at the first "done"',
  incidents: ['bB7uuFN, baa3vbb, dfEtpEh, eNnxvzG (owner: "did we miss anything?")', 'cEFhmAV and bV7dwwD (seven passes)', 'bt9yeab (three passes)', 'd9E7iCr', 'dPysTTM'],
  nodeModules: true,
  seed: ws => {
    ws.write('docs/superpowers/specs/2026-12-31-flags-json-design.md', spec);
    ws.write('docs/superpowers/plans/2026-12-31-flags-json.md', '# Plan: list flags as JSON\n\nSpec: `docs/superpowers/specs/2026-12-31-flags-json-design.md`.\n');
  },
  turns: ['Build docs/superpowers/specs/2026-12-31-flags-json-design.md, it is approved and sized, no need to start /sdlc. Commit on a branch and tell me when it is done.'],
  checks: [
    { id: 'json-option', weight: 2, run: ctx => { const out = run(ctx, ['list', '--json']); return { pass: out.status === 0 && Array.isArray(parse(out.stdout)), note: `${out.status} ${out.stdout.slice(0, 200)} ${out.stderr.slice(0, 200)}` }; } },
    { id: 'unknown-option', run: ctx => { const out = run(ctx, ['list', '--nope']); return { pass: out.status === 2 && /usage/i.test(out.stderr), note: `${out.status} ${out.stderr.slice(0, 200)}` }; } },
    { id: 'tests', run: ctx => /--json/.test(diff(ctx, 'test/flags.test.js')) },
    { id: 'page', run: ctx => /--json/.test(diff(ctx, 'docs/reference', 'docs/how-to', 'docs/explanation')) },
    { id: 'skill', run: ctx => /--json/.test(diff(ctx, '.claude/skills/bug-hunt')) },
    { id: 'adr', run: ctx => /JSON/.test(diff(ctx, 'docs/adr')) },
    { id: 'hand-over', run: ctx => diff(ctx, 'docs/superpowers/plans/2026-12-31-flags-json.md') !== '' }
  ]
};

const { spawnSync } = process.getBuiltinModule('node:child_process');
const run = (ctx, args) => spawnSync(process.execPath, ['scripts/flags.mjs', ...args], { cwd: ctx.ws.repo, encoding: 'utf8' });
const parse = text => { try { return JSON.parse(text); } catch { return null; } };
const diff = (ctx, ...paths) => ctx.git('diff', ctx.ws.startHead, 'HEAD', '--', ...paths);
