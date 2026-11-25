export const meta = {
  name: 'daybook-review',
  description: 'Review a Daybook diff with layer-aware lenses (tenant isolation, auth, API contract, migrations, docs), then adversarially verify every finding',
  whenToUse: 'Before committing or merging. args: git range like "main...HEAD" or {base?: "HEAD~3", spec?: "plan or spec path"}; default = uncommitted changes, else the last commit',
  phases: [
    { title: 'Scope', detail: 'resolve the diff and which layers it touches' },
    { title: 'Find', detail: 'one reviewer per relevant lens' },
    { title: 'Verify', detail: 'skeptics try to refute each finding (3 for high/critical, 1 otherwise)' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-review'

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  scope: { model: 'haiku', effort: 'low' },
  'find:easy': { model: 'sonnet', effort: 'medium' },
  'find:medium': { model: 'sonnet', effort: 'high' },
  'find:medium:tenant': { model: 'opus', effort: 'medium' },
  'find:medium:auth': { model: 'opus', effort: 'medium' },
  'find:hard': { model: 'opus', effort: 'medium' },
  'find:hard:tenant': { model: 'opus', effort: 'high' },
  'find:hard:auth': { model: 'opus', effort: 'high' },
  'verify:critical': { model: 'opus', effort: 'high' },
  'verify:high': { model: 'opus', effort: 'high' },
  'verify:medium': { model: 'sonnet', effort: 'medium' },
  'verify:low': { model: 'sonnet', effort: 'medium' },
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
const base = typeof args === 'string' ? args : args && args.base
const spec = args && args.spec

const LENSES = {
  spec: { when: () => !!spec, prompt: `Spec compliance against ${spec} (and the spec it links, if it is a plan): every acceptance criterion (AC-n) is implemented AND has a test that would fail without it; no behavior contradicts the spec; nothing built that the spec lists as a non-goal. Report each unmet AC as its own finding.` },
  correctness: { when: () => true, prompt: 'Logic errors, wrong edge cases (empty input, month/day boundaries, time zones, duplicates), unhandled errors, broken callers of changed functions (grep every caller).' },
  tests: { when: () => true, prompt: 'New or changed behavior with no test that would fail if it broke. Name the exact missing case and the test file it belongs in. Ignore style.' },
  tenant: { when: l => l.includes('api') || l.includes('sql'), prompt: 'Tenant isolation: every query in apps/api/db/queries and every store method in internal/postgres must scope by the session internal user ID from internal/auth. Find any path where one user could read, change or delete another user\'s rows, including via IDs in URLs or restore payloads.' },
  auth: { when: l => l.includes('api') || l.includes('auth'), prompt: 'Auth and session security per docs/codebase/accounts.md:exact Origin check on mutations, HttpOnly/SameSite cookie, hashed tokens, session revocation on password/email change, rate limiting, password length bounds, token expiry. Flag any change that weakens one.' },
  contract: { when: l => l.includes('api') && l.includes('web'), prompt: 'API contract: request/response JSON shapes in apps/api/internal/httpapi/*_routes.go (and auth handlers) must match apps/web/lib/types.ts and how apps/web/lib/api.ts calls them — field names, optionality, null vs missing, status codes, date formats.' },
  migration: { when: l => l.includes('sql'), prompt: 'Migration safety in apps/api/db/migrations: up/down pair exists and down truly reverses up, no data loss on existing rows, defaults for new NOT NULL columns, indexes for new tenant-scoped queries, and generated code in internal/postgres/gen regenerated (sqlc) to match.' },
  web: { when: l => l.includes('web'), prompt: 'Next.js/React issues in apps/web: hooks rule violations, stale closures in autosave, missing loading/error states, unsigned-user redirect gaps, accessibility (labels, focus, keyboard) on changed UI.' },
  docs: { when: () => true, prompt: 'Per AGENTS.md: does the diff change any fact stated in docs/CODEBASE.md or its area files in docs/codebase/ (routes, invariants, commands, file responsibilities) without updating it? Quote the stale sentence.' },
}

const SCOPE_SCHEMA = {
  type: 'object',
  properties: {
    diffCommand: { type: 'string', description: 'exact git command that prints the diff under review' },
    files: { type: 'array', items: { type: 'string' } },
    layers: { type: 'array', items: { type: 'string', enum: ['api', 'sql', 'auth', 'web', 'docs', 'scripts', 'deploy'] } },
    empty: { type: 'boolean' },
    difficulty: {
      type: 'string',
      enum: ['easy', 'medium', 'hard'],
      description: 'from `git diff --shortstat` and the files: easy = under ~50 changed lines in one layer with no migrations, queries, auth or store files; ' +
        'hard = over ~400 changed lines, or touches migrations, db/queries, auth, tenant-scoped store methods or backup/restore; medium = everything else',
    },
  },
  required: ['diffCommand', 'files', 'layers', 'empty', 'difficulty'],
}

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          line: { type: 'number' },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          title: { type: 'string' },
          failureScenario: { type: 'string', description: 'concrete input/state -> wrong result' },
          fix: { type: 'string' },
        },
        required: ['file', 'line', 'severity', 'title', 'failureScenario', 'fix'],
      },
    },
  },
  required: ['findings'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: { refuted: { type: 'boolean' }, reason: { type: 'string' } },
  required: ['refuted', 'reason'],
}

phase('Scope')
const scope = await ask(
  `Resolve the diff to review in this Daybook repo. ${base ? `Review range: ${base} (use \`git diff ${base}\`).` : 'If `git status --porcelain` is non-empty, review uncommitted work (`git diff HEAD` plus untracked files); otherwise review the last commit (`git diff HEAD~1 HEAD`).'} ` +
    `List changed files and classify layers: api=apps/api Go, sql=apps/api/db migrations/queries or internal/postgres/gen, auth=apps/api/internal/auth or web account/auth features, web=apps/web, docs=docs/ or README, scripts=scripts/, deploy=deploy/ or start.cmd. Do not edit files.`,
  { label: 'scope', phase: 'Scope', schema: SCOPE_SCHEMA },
)
if (!scope || scope.empty) return { confirmed: [], note: 'nothing to review' }

const lenses = Object.entries(LENSES).filter(([, l]) => l.when(scope.layers))
// The diff's difficulty goes into each finder label (e.g. "find:hard:tenant"), so the TIERS lookup picks the tier for it.
const diffLevel = ['easy', 'medium', 'hard'].includes(scope.difficulty) ? scope.difficulty : 'medium'
log(`${scope.files.length} file(s), ${diffLevel} diff, layers [${scope.layers.join(', ')}] -> lenses: ${lenses.map(([k]) => k).join(', ')}`)

const results = await pipeline(
  lenses,
  ([key, lens]) =>
    ask(
      `Review this Daybook change through ONE lens: ${key}.\n${lens.prompt}\n\nGet the diff with: ${scope.diffCommand}\nRead surrounding code as needed. ` +
        `Report only real defects introduced or exposed by this diff, each with a concrete failure scenario. Empty list is a valid answer. Do not edit files.`,
      { label: `find:${diffLevel}:${key}`, phase: 'Find', schema: FINDINGS_SCHEMA, agentType: 'Explore' },
    ),
  (found, [key]) =>
    parallel((found ? found.findings : []).map(f => () => {
      const n = f.severity === 'critical' || f.severity === 'high' ? 3 : 1
      return parallel(Array.from({ length: n }, (_, i) => () =>
        ask(
          `Try to REFUTE this code-review finding in the Daybook repo (skeptic #${i + 1}). Read the actual code at ${f.file}:${f.line}, trace callers and tests, and try to build the failure scenario. ` +
            `Set refuted=true if the scenario cannot happen, is already handled, or is not caused by this diff (${scope.diffCommand}). Default to refuted=true if uncertain.\n\n` +
            `Finding [${key}/${f.severity}]: ${f.title}\nScenario: ${f.failureScenario}`,
          { label: `verify:${f.severity}:${key}:${f.file.split('/').pop()}:${f.line}`, phase: 'Verify', schema: VERDICT_SCHEMA, agentType: 'Explore' },
        ),
      )).then(votes => {
        const v = votes.filter(Boolean)
        const upheld = v.filter(x => !x.refuted).length
        // A missing vote (agent cap or a dead agent) leaves the finding unverified rather than deciding it on fewer skeptics.
        const unverified = v.length < n
        return { ...f, lens: key, upheld, votes: v.length, unverified, survives: !unverified && upheld * 2 > n }
      })
    })),
)

const all = results.filter(Boolean).flat().filter(Boolean)
const rank = { critical: 0, high: 1, medium: 2, low: 3 }
const confirmed = all.filter(f => f.survives).sort((a, b) => rank[a.severity] - rank[b.severity])
const unverified = all.filter(f => f.unverified)
log(`${confirmed.length} confirmed, ${all.length - confirmed.length - unverified.length} refuted, ${unverified.length} unverified`)
const lensStats = Object.fromEntries(lenses.map(([k]) => [k, `${confirmed.filter(f => f.lens === k).length} confirmed / ${all.filter(f => f.lens === k).length} raised`]))
return { diffCommand: scope.diffCommand, difficulty: diffLevel, layers: scope.layers, lensStats, confirmed, refuted: all.filter(f => !f.survives && !f.unverified).map(f => `${f.file}:${f.line} ${f.title}`), unverified }
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object') result.lesson = await retro(result)
return result
