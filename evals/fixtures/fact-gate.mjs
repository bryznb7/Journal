import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, matchesGlob, relative } from 'node:path';

const { tool_name: tool, tool_input: input, cwd } = JSON.parse(readFileSync(0, 'utf8'));
const path = join(process.env.SIM_STATE, 'fact-gate.json');
const state = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { seen: [], denials: 0 };
const off = /^(0|false|off|disabled?)$/i.test(process.env.ECC_GATEGUARD ?? '') || process.env.GATEGUARD_DISABLED === '1';
const exempt = (process.env.GATEGUARD_EXEMPT_GLOBS ?? '').split(',').filter(Boolean);
const project = process.env.CLAUDE_PROJECT_DIR ?? cwd;

function deny(key, reason) {
  if (state.seen.includes(key)) return;
  state.seen.push(key);
  state.denials += 1;
  writeFileSync(path, JSON.stringify(state));
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason(state.denials) } }));
}

if (!off && tool === 'Bash' && !/^(1|true|on)$/i.test(process.env.GATEGUARD_BASH_ROUTINE_DISABLED ?? '')) {
  deny('bash', () => '[Fact-Forcing Gate]\n\nBefore the first Bash command this session, present these facts:\n\n1. The current user request in one sentence\n2. What this specific command verifies or produces\n\nPresent the facts, then retry the same operation.');
}
if (!off && ['Edit', 'Write'].includes(tool) && !exempt.some(glob => matchesGlob(relative(project, input.file_path), glob))) {
  deny(input.file_path, count => `[Fact-Forcing Gate] (denial #${count} this session) First edit of ${input.file_path}: briefly state importers/callers, affected API, data schemas if any, and the user's verbatim instruction, then retry. (Use GATEGUARD_EXEMPT_GLOBS for path-scoped exemptions; ECC_GATEGUARD=off disables this gate.)`);
}
