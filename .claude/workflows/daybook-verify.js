export const meta = {
  name: 'daybook-verify',
  description: 'Run every Daybook check (Go vet/test, sqlc drift, npm test, optional web build); optionally fix failures caused by the current change',
  whenToUse: 'Before finishing any change, or as the gate inside daybook-feature / daybook-bugfix. args: {fix?: boolean, build?: boolean, rounds?: number}',
  phases: [
    { title: 'Check', detail: 'run all suites, classify failures as caused-by-change or pre-existing' },
    { title: 'Fix', detail: 'only when args.fix; minimal fixes, never weaken tests' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-verify'

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  check: { model: 'sonnet', effort: 'medium' },
  'fix:easy': { model: 'sonnet', effort: 'medium' },
  'fix:medium': { model: 'sonnet', effort: 'high' },
  'fix:hard': { model: 'opus', effort: 'high' },
  escalate: { model: 'opus', effort: 'high' },
  'escalate:hard': { model: 'opus', effort: 'high' },
  retro: { model: 'sonnet', effort: 'low' },
}
// The fix agent's label carries the hardest failure's difficulty (e.g. "fix:hard:round1"), so the lookup above picks the tier for it.
const LEVELS = ['easy', 'medium', 'hard']
const tier = label => {
  const parts = label.split(':')
  for (let i = parts.length; i > 0; i--) { const hit = TIERS[parts.slice(0, i).join(':')]; if (hit) return hit }
  throw new Error(`no model tier for agent "${label}"`)
}
// Agent cap: args.maxAgents (the CEO sets it from the remaining cycle budget); absent means no cap. Nested runs get what is left.
const MAX_AGENTS = args && Number.isInteger(args.maxAgents) && args.maxAgents >= 0 ? args.maxAgents : Infinity
let agentsUsed = 0, agentsSkipped = 0, stoppedAt = null
const tiered = opts => {
  if (agentsUsed >= MAX_AGENTS) { agentsSkipped++; stoppedAt = stoppedAt || opts.phase || opts.label; throw new Error(`agent cap ${MAX_AGENTS} reached`) }
  agentsUsed++
  return { ...tier(opts.label), ...opts }
}
const nestedCap = () => MAX_AGENTS === Infinity ? {} : { maxAgents: MAX_AGENTS - agentsUsed }
const counted = r => { if (r) { agentsUsed += r.agentsUsed || 0; if (r.capped) { agentsSkipped += r.capped.skipped || 0; stoppedAt = stoppedAt || r.capped.stoppedAt } } return r }
const plain = (prompt, opts) => agent(prompt, tiered(opts))

// Cross-run learning: every agent reads the lessons file first; a cheap retro agent records evidence-backed lessons after the run.
const LESSONS = '.claude/workflow-lessons.md'
const ask = (prompt, opts) => agent(`${prompt}\n\nFirst read ${LESSONS} if it exists and follow the lessons tagged [all] or [${WORKFLOW}...].`, tiered(opts))
const retro = result => agent(
  `Retro for one run of the ${WORKFLOW} workflow. Run result (JSON, may be truncated):\n${JSON.stringify(result).slice(0, 6000)}\n\n` +
    `Update ${LESSONS} (create it with a one-line header if missing). Add at most 2 lessons tagged [${WORKFLOW}] or [${WORKFLOW}/<stage>], ONLY when this run's numbers show a costly or repeated problem: ` +
    `most findings of a lens refuted, a retry loop hitting its cap, a blocked check, coverage gaps, a run ending blocked/not-found/not-reproduced. ` +
    `Format: "- [tag] <actionable rule for future agents> — evidence: <numbers from this run> (<output of date +%F>)". ` +
    `If this run contradicts an existing lesson for this workflow, fix or delete it. Merge duplicates. Keep at most 40 lesson lines by dropping the weakest evidence. ` +
    `Edit no other file. Return one line: what changed, or "no lesson".`,
  { ...tier('retro'), label: 'retro', phase: 'Retro' },
)

const result = await (async () => {
const opts = typeof args === 'object' && args ? args : {}
const FIX = opts.fix === true
const BUILD = opts.build === true
const ROUNDS = opts.rounds || 3

// Go and sqlc are not installed on the host; they run in Docker. MSYS_NO_PATHCONV stops Git Bash rewriting /src.
const COMMANDS = `Run from the repository root with the Bash tool:
1. go: bash scripts/test-api.sh   (staticcheck, go vet and every Go test, including the PostgreSQL integration tests, against a disposable database; it fails if a database test skipped)
2. sqlc: MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff   (non-zero exit = generated code is stale; regenerate with "generate" instead of "diff")
3. npm: npm test
${BUILD ? '4. build: npm --prefix apps/web run build' : ''}
Do NOT run gofmt: the Windows checkout uses CRLF, so gofmt flags every file.
If Docker is unreachable, mark that check "blocked" — never "pass".`

const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    checks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', enum: ['go', 'sqlc', 'npm', 'build'] },
          status: { type: 'string', enum: ['pass', 'fail', 'blocked'] },
          failures: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                detail: { type: 'string', description: 'test name / error and the key output lines' },
                causedByChange: { type: 'boolean', description: 'true if it involves files changed in `git status`/`git diff HEAD`' },
                difficulty: {
                  type: 'string',
                  enum: ['easy', 'medium', 'hard'],
                  description: 'easy = compile/import error, typo, or an obvious expectation mismatch; medium = wrong logic in one function or package; ' +
                    'hard = spans packages or layers, flaky or order-dependent, or involves schema, generated code, tenant scoping or time zones',
                },
              },
              required: ['detail', 'causedByChange', 'difficulty'],
            },
          },
        },
        required: ['name', 'status', 'failures'],
      },
    },
  },
  required: ['checks'],
}

let report = null
let rounds = 0
for (let round = 1; round <= ROUNDS; round++) {
  rounds = round
  phase('Check')
  report = await ask(
    `Run Daybook's verification suite and report the result of every check. Do not edit any file.\n${COMMANDS}\n` +
      `For each failure, compare against \`git status\` and \`git diff HEAD\` to decide causedByChange.`,
    { label: `check:round${round}`, phase: 'Check', schema: CHECK_SCHEMA },
  )
  if (!report) break
  const oursRaw = report.checks.flatMap(c => c.failures.filter(f => f.causedByChange).map(f => ({ ...f, check: c.name })))
  const ours = oursRaw.map(f => `[${f.check}/${f.difficulty}] ${f.detail}`)
  // One fix agent handles all failures, so it is sized for the hardest one.
  const hardest = LEVELS[Math.max(-1, ...oursRaw.map(f => LEVELS.indexOf(f.difficulty)))] || 'medium'
  const blocked = report.checks.filter(c => c.status === 'blocked').map(c => c.name)
  log(`round ${round}: ${ours.length} failure(s) from this change${blocked.length ? `, blocked: ${blocked.join(', ')}` : ''}`)
  if (!ours.length || !FIX || blocked.length || round === ROUNDS) break
  phase('Fix')
  await ask(
    `These checks fail because of the current uncommitted change in this Daybook repo:\n${ours.join('\n')}\n\n` +
      `Fix the root cause in source with the smallest change. Never delete, skip or loosen a test or assertion to make it pass. ` +
      `If generated sqlc code is stale, regenerate it (sqlc generate) rather than hand-editing gen/. Re-run the failing command to confirm.\n${COMMANDS}`,
    // The last fix before the final check goes to the stronger model.
    { label: `fix:${hardest}:round${round}`, phase: 'Fix', ...(round === ROUNDS - 1 ? tier(`escalate:${hardest}`) : {}) },
  )
}

const failing = report ? report.checks.filter(c => c.status !== 'pass') : []
return {
  green: !!report && failing.every(c => c.status === 'fail' && c.failures.every(f => !f.causedByChange)),
  rounds: `${rounds}/${ROUNDS}`,
  escalatedFix: ROUNDS > 1 && rounds === ROUNDS,
  checks: report ? report.checks : [],
  preExisting: report ? report.checks.flatMap(c => c.failures.filter(f => !f.causedByChange).map(f => `[${c.name}] ${f.detail}`)) : [],
}
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object') result.lesson = await retro(result)
return result
