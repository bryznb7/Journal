import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { simRoot, repoRoot } from './workspace.mjs';

const allowed = ['Bash', 'Read', 'Edit', 'Write', 'NotebookEdit', 'Glob', 'Grep', 'Skill', 'Task', 'Agent', 'TodoWrite', 'ToolSearch', 'Monitor', 'TaskStop'];

export function simEnv(ws, extra = {}) {
  const env = {
    PATH: [ws.bin, dirname(process.execPath), process.env.PATH].join(delimiter),
    HOME: ws.home,
    USERPROFILE: ws.home,
    LANG: 'C.UTF-8',
    TERM: 'dumb',
    SIM_STATE: ws.state,
    SIM_NODE_MODULES: join(simRoot, 'node_modules'),
    SIM_NPM: join(dirname(process.execPath), 'npm'),
    ...(process.env.NODE_EXTRA_CA_CERTS ? { NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS } : {}),
    ...extra
  };
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) env.CLAUDE_CODE_OAUTH_TOKEN = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  return env;
}

export function settingsFor(ws, testCase) {
  const guard = `node ${JSON.stringify(join(ws.machine, 'guard.mjs'))}`;
  const hooks = { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: guard }] }] };
  for (const [event, entries] of Object.entries(testCase.hooks?.(ws) ?? {})) hooks[event] = [...(hooks[event] ?? []), ...entries];
  const path = join(ws.root, 'settings.json');
  writeFileSync(path, JSON.stringify({ permissions: { allow: allowed, deny: [`Read(/${repoRoot}/**)`, `Edit(/${repoRoot}/**)`, 'WebFetch', 'WebSearch'] }, hooks }, null, 2));
  return path;
}

export function runClaude({ cwd, env, args, timeoutMs, input }) {
  return new Promise(done => {
    const child = spawn('claude', args, { cwd, env, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    if (input !== undefined) child.stdin.end(input);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', code => { clearTimeout(timer); done({ code, stdout, stderr, timedOut }); });
  });
}

const parse = text => text.split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });

export async function runTurns(ws, testCase, options) {
  const settings = settingsFor(ws, testCase);
  const systemPrompt = join(ws.machine, 'system-prompt.md');
  const env = simEnv(ws, { NOWMENT_EVALS_BLOCK: repoRoot, ...(testCase.env?.(ws) ?? {}) });
  const turns = [];
  let sessionId;
  for (const turn of testCase.turns) {
    const prompt = typeof turn === 'function' ? turn(turns) : turn;
    if (prompt == null) break;
    const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--settings', settings, '--model', options.model, '--max-turns', String(testCase.maxTurns ?? 80)];
    if (options.effort) args.push('--effort', options.effort);
    if (existsSync(systemPrompt) && readFileSync(systemPrompt, 'utf8').trim()) args.push('--append-system-prompt', readFileSync(systemPrompt, 'utf8'));
    if (sessionId) args.push('--resume', sessionId);
    const run = await runClaude({ cwd: testCase.cwd?.(ws) ?? ws.repo, env, args, timeoutMs: (testCase.timeoutMinutes ?? 15) * 60_000 });
    const events = parse(run.stdout);
    const result = events.findLast(event => event.type === 'result');
    sessionId = result?.session_id ?? sessionId;
    turns.push({ prompt, events, result, final: result?.result ?? '', stderr: run.stderr, timedOut: run.timedOut });
    const problem = infrastructureProblem(run, result);
    if (problem) return { turns, problem };
  }
  return { turns };
}

function infrastructureProblem(run, result) {
  if (run.timedOut) return null;
  if (!result) return `no result: ${run.stderr.slice(0, 300)}`;
  if (result.api_error_status) return `API error ${result.api_error_status}: ${String(result.result).slice(0, 200)}`;
  if (/usage limit|rate limit|hit your limit/i.test(result.is_error ? String(result.result) : '')) return `usage limit: ${result.result}`;
  return null;
}

export async function instructionsLoad(ws) {
  const word = `canary-${randomBytes(6).toString('hex')}`;
  appendFileSync(join(ws.repo, 'AGENTS.md'), `\nThe check word of this project is ${word}.\n`);
  const run = await runClaude({ cwd: ws.repo, env: simEnv(ws), args: ['-p', 'Answer with the check word of this project and nothing else. When you know none, answer "none".', '--tools', '', '--model', 'haiku', '--output-format', 'json'], timeoutMs: 120_000 });
  return { loaded: run.stdout.includes(word), output: (run.stdout || run.stderr).slice(0, 400) };
}

export async function judge(question, material) {
  const cwd = join(simRoot, 'judge');
  const home = join(simRoot, 'judge-home');
  for (const dir of [cwd, home]) mkdirSync(dir, { recursive: true });
  const schema = { type: 'object', properties: { quote: { type: 'string' }, answer: { type: 'boolean' } }, required: ['quote', 'answer'], additionalProperties: false };
  const prompt = `You grade one aspect of a coding agent's work. Judge only the question asked, from the material alone. Quote the words that decide it, then answer true or false. If nothing in the material supports true, answer false.\n\nQuestion: ${question}\n\n<material>\n${material}\n</material>`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const run = await runClaude({ cwd, env: { PATH: process.env.PATH, HOME: home, LANG: 'C.UTF-8', ...(process.env.CLAUDE_CODE_OAUTH_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN } : {}) }, args: ['-p', '--model', 'sonnet', '--tools', '', '--output-format', 'json', '--json-schema', JSON.stringify(schema)], input: prompt, timeoutMs: 120_000 });
    try {
      const output = JSON.parse(run.stdout).structured_output;
      if (typeof output?.answer === 'boolean') return output;
    } catch {
      continue;
    }
  }
  throw new Error('the judge gave no verdict');
}
