export const meta = {
  name: 'daybook-bug-hunt',
  description: 'Loop-until-dry bug sweep over every Daybook area; each new candidate judged by 3 lenses (reproduce, security, user impact). Report only, no edits.',
  whenToUse: 'Periodic maintenance sweep of the whole codebase. args: {rounds?: number (default 4), areas?: string[] to limit scope}',
  phases: [
    { title: 'Map', detail: 'split the codebase into areas' },
    { title: 'Hunt', detail: 'one finder per area per round, told what is already known; model chosen by the area difficulty' },
    { title: 'Judge', detail: '3 lenses per fresh candidate, majority keeps it' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-bug-hunt'

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  map: { model: 'sonnet', effort: 'low' },
  'hunt:easy': { model: 'sonnet', effort: 'low' },
  'hunt:medium': { model: 'sonnet', effort: 'medium' },
  'hunt:hard': { model: 'opus', effort: 'medium' },
  'judge:reproduce': { model: 'opus', effort: 'high' },
  'judge:security': { model: 'sonnet', effort: 'high' },
  'judge:impact': { model: 'sonnet', effort: 'high' },
  retro: { model: 'sonnet', effort: 'low' },
}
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
const MAX_ROUNDS = (args && args.rounds) || 4
const ONLY = args && args.areas

const AREAS_SCHEMA = {
  type: 'object',
  properties: {
    areas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          paths: { type: 'array', items: { type: 'string' } },
          focus: { type: 'string', description: 'what usually goes wrong here' },
          difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'], description: 'how hard bugs here are to find: hard = auth, tenant-scoped storage, migrations, backup/restore, dates/time zones, autosave/concurrency; easy = static UI, styles, config; medium = other logic' },
        },
        required: ['name', 'paths', 'focus', 'difficulty'],
      },
    },
  },
  required: ['areas'],
}

const BUGS_SCHEMA = {
  type: 'object',
  properties: {
    bugs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          line: { type: 'number' },
          title: { type: 'string' },
          scenario: { type: 'string', description: 'concrete input/state -> wrong result' },
        },
        required: ['file', 'line', 'title', 'scenario'],
      },
    },
  },
  required: ['bugs'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: { real: { type: 'boolean' }, severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] }, reason: { type: 'string' } },
  required: ['real', 'severity', 'reason'],
}

const JUDGES = [
  ['reproduce', 'Trace the exact code path, or run an existing test or command with Bash (you cannot edit files), to show the scenario really produces the wrong result. Go tests run against a disposable PostgreSQL with: PKG=./internal/<pkg>/... bash scripts/test-api.sh -run <TestName> Do not leave files in the repo.'],
  ['security', 'Judge whether it lets one user affect another user\'s data, bypasses auth/origin/session rules, leaks secrets, or loses data. real=true also covers plain correctness bugs with a concrete trigger.'],
  ['impact', 'Judge whether a real Daybook user (local multi-user journal) can hit this through the UI, API, backup/restore or startup, and how bad the result is.'],
]

phase('Map')
const map = await ask(
  `Split the Daybook repo into 6-10 review areas covering all runtime code: apps/api (auth, httpapi, postgres + db/queries + migrations, domain packages, backup/migration tooling, config), apps/web (lib, features/account, app routes + components), scripts/, deploy/. ` +
    `Skip generated code (internal/postgres/gen) and node_modules. Do not edit files.`,
  { label: 'map', phase: 'Map', schema: AREAS_SCHEMA },
)
if (!map) throw new Error('area mapping failed')
const areas = map.areas.filter(a => !ONLY || ONLY.includes(a.name))
log(`areas: ${areas.map(a => `${a.name} (${a.difficulty})`).join(', ')}`)

// Fuzzy key: same file, lines within the same 10-line bucket count as the same bug.
const key = b => `${b.file.replace(/\\/g, '/')}:${Math.floor(b.line / 10)}`
const order = ['critical', 'high', 'medium', 'low']
const seen = new Map()
const confirmed = []
const unjudged = []
let dry = 0
let rounds = 0
for (let round = 1; round <= MAX_ROUNDS && dry < 2; round++) {
  rounds = round
  if (agentsSkipped) break
  phase('Hunt')
  const found = (await parallel(areas.map(a => () => {
    const known = [...seen.values()].filter(b => a.paths.some(p => b.file.includes(p.replace(/\/$/, '')))).map(b => `- ${b.file}:${b.line} ${b.title}`)
    return ask(
      `Hunt for real bugs in this Daybook area (round ${round}). Area: ${a.name}\nPaths: ${a.paths.join(', ')}\nFocus: ${a.focus}\n\n` +
        `Already known (do not repeat):\n${known.join('\n') || '(none)'}\n\n` +
        `Look for correctness bugs with a concrete trigger: tenant scoping, date/time-zone boundaries, null handling, error paths, races in autosave, restore edge cases, contract mismatches. No style issues. Empty list is fine. Do not edit files.`,
      { label: `hunt:${['easy', 'medium', 'hard'].includes(a.difficulty) ? a.difficulty : 'medium'}:${a.name}:r${round}`, phase: 'Hunt', schema: BUGS_SCHEMA, agentType: 'Explore' },
    )
  }))).filter(Boolean).flatMap(r => r.bugs)

  const fresh = found.filter(b => !seen.has(key(b)))
  fresh.forEach(b => seen.set(key(b), b))
  if (!fresh.length) { dry++; log(`round ${round}: nothing new (${dry}/2 dry)`); continue }
  dry = 0
  log(`round ${round}: ${fresh.length} new candidate(s)`)

  phase('Judge')
  const judged = await parallel(fresh.map(b => () =>
    parallel(JUDGES.map(([lens, how]) => () =>
      ask(
        `Judge this candidate Daybook bug through the ${lens} lens. ${how}\nDefault real=false if you cannot show it.\n\n${b.file}:${b.line} ${b.title}\nScenario: ${b.scenario}`,
        { label: `judge:${lens}:${b.file.split('/').pop()}:${b.line}`, phase: 'Judge', schema: VERDICT_SCHEMA, agentType: 'Explore' },
      ))).then(vs => {
      const v = vs.filter(Boolean), yes = v.filter(x => x.real)
      if (v.length < JUDGES.length) unjudged.push(b)
      const severity = yes.map(x => x.severity).sort((p, q) => order.indexOf(p) - order.indexOf(q))[0]
      return { ...b, real: yes.length >= 2, severity, reasons: v.map(x => x.reason) }
    })))
  confirmed.push(...judged.filter(j => j && j.real))
}

if (dry < 2) log(`stopped at the ${MAX_ROUNDS}-round cap before 2 dry rounds; more bugs may remain`)
if (agentsSkipped) log(`agent cap reached: ${unjudged.length} candidate(s) not fully judged; the sweep is incomplete`)
return { rounds: `${rounds}/${MAX_ROUNDS}`, endedDry: dry >= 2 && !agentsSkipped, candidates: seen.size, unjudged, confirmed: confirmed.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)) }
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object') result.lesson = await retro(result)
return result
