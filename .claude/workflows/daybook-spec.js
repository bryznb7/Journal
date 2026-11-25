export const meta = {
  name: 'daybook-spec',
  description: 'Turn a Daybook idea into a reviewed spec (PRD + design) and a task-by-task implementation plan in docs/superpowers/, grounded in the real code',
  whenToUse: 'Before building anything non-trivial. args: "idea" or {request, slug?, difficulty?: "easy"|"medium"|"hard", gapRounds?: number, feature?: boolean, commit?: boolean}. Without feature: true, review the spec\'s Open questions, then run daybook-feature with {plan: "<plan path>"}.',
  phases: [
    { title: 'Triage', detail: 'rate the request easy / medium / hard (skipped when args.difficulty is given)' },
    { title: 'Research', detail: 'product, data, API/auth and history readers in parallel; depth scales with difficulty' },
    { title: 'Approaches', detail: 'medium/hard: 3 competing designs (minimal / data-first / user-first), judged and merged; skipped for easy' },
    { title: 'Draft', detail: 'write the spec' },
    { title: 'Critique', detail: 'product, security, data and testability critics (easy: security and testability only)' },
    { title: 'Revise', detail: 'apply critiques; unresolved items become open questions' },
    { title: 'Plan', detail: 'write the implementation plan, then check every acceptance criterion is covered' },
    { title: 'Gaps', detail: 'a fresh agent each round asks "Is there something we missed?" and the spec and plan are fixed, until a round finds nothing (cap args.gapRounds, default 5)' },
    { title: 'Feature', detail: 'only with args.feature=true and no gaps left: run daybook-feature on the plan' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-spec'

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  triage: { model: 'sonnet', effort: 'low' },
  'research:easy': { model: 'sonnet', effort: 'low' },
  'research:medium': { model: 'sonnet', effort: 'medium' },
  'research:hard': { model: 'sonnet', effort: 'high' },
  'approach:medium': { model: 'sonnet', effort: 'high' },
  'approach:hard': { model: 'opus', effort: 'medium' },
  judge: { model: 'opus', effort: 'high' },
  'judge:hard': { model: 'opus', effort: 'high' },
  'draft:easy': { model: 'sonnet', effort: 'high' },
  'draft:medium': { model: 'opus', effort: 'high' },
  'draft:hard': { model: 'opus', effort: 'high' },
  'critic:easy': { model: 'sonnet', effort: 'medium' },
  'critic:medium': { model: 'sonnet', effort: 'high' },
  'critic:medium:security': { model: 'opus', effort: 'medium' },
  'critic:medium:data': { model: 'opus', effort: 'medium' },
  'critic:hard': { model: 'opus', effort: 'high' },
  'revise:easy': { model: 'sonnet', effort: 'high' },
  revise: { model: 'opus', effort: 'high' },
  'plan:easy': { model: 'sonnet', effort: 'high' },
  plan: { model: 'opus', effort: 'high' },
  coverage: { model: 'sonnet', effort: 'medium' },
  'plan-fix:easy': { model: 'sonnet', effort: 'high' },
  'plan-fix': { model: 'opus', effort: 'high' },
  gap: { model: 'opus', effort: 'high' },
  'gap-fix:easy': { model: 'sonnet', effort: 'high' },
  'gap-fix': { model: 'opus', effort: 'high' },
  retro: { model: 'sonnet', effort: 'low' },
}
// Labels carry the request's difficulty (e.g. "draft:hard"), so the lookup below picks the tier for it.
const LEVELS = ['easy', 'medium', 'hard']
const level = d => (LEVELS.includes(d) ? d : 'medium')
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
const nestedRetro = args && args.retro === false ? { retro: false } : {}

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
const request = typeof args === 'string' ? args : args && args.request
if (!request) throw new Error('daybook-spec needs args: "idea" or {request, slug?}')
const slugHint = args && args.slug ? `Use the slug "${args.slug}".` : 'Pick a short kebab-case slug.'

const FACTS_SCHEMA = {
  type: 'object',
  properties: {
    facts: { type: 'array', items: { type: 'string', description: 'a fact relevant to the request, with file:line' } },
    constraints: { type: 'array', items: { type: 'string', description: 'rules the feature must respect (invariants, conventions, limits)' } },
    reuse: { type: 'array', items: { type: 'string', description: 'existing helper/component/table/route to build on, with path' } },
    risks: { type: 'array', items: { type: 'string' } },
  },
  required: ['facts', 'constraints', 'reuse', 'risks'],
}

const ISSUES_SCHEMA = {
  type: 'object',
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          section: { type: 'string' },
          severity: { type: 'string', enum: ['blocking', 'important', 'minor'] },
          problem: { type: 'string' },
          suggestion: { type: 'string' },
        },
        required: ['section', 'severity', 'problem', 'suggestion'],
      },
    },
  },
  required: ['issues'],
}

const DOC_SCHEMA = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'repo-relative with forward slashes, e.g. docs/superpowers/specs/2026-10-23-x-design.md' },
    acceptanceIds: { type: 'array', items: { type: 'string', description: 'e.g. AC-1' } },
    openQuestions: { type: 'array', items: { type: 'string', description: 'question + the default chosen' } },
  },
  required: ['path', 'acceptanceIds', 'openQuestions'],
}

const COVERAGE_SCHEMA = {
  type: 'object',
  properties: {
    uncovered: { type: 'array', items: { type: 'string', description: 'AC id with no task/test, or task step naming a file or helper that does not exist' } },
  },
  required: ['uncovered'],
}

phase('Triage')
let triage = null
let d = args && args.difficulty ? level(args.difficulty) : null
if (!d) {
  triage = await ask(
    `Rate how hard this Daybook request is to specify and build. Skim docs/CODEBASE.md and the code it points at; do not research deeply and do not edit files.\n\nRequest: "${request}"\n\n` +
      `easy = copy/UI-only, or a small change inside one layer with no schema or API change.\n` +
      `medium = a new field, route or screen inside the existing data model.\n` +
      `hard = a new table or a migration on existing rows; impact on auth, tenant isolation or backup/restore; or behavior spanning several features (search, memories, dashboard).\n` +
      `When unsure between two levels, pick the higher one.`,
    { label: 'triage', phase: 'Triage', schema: {
      type: 'object',
      properties: { difficulty: { type: 'string', enum: LEVELS }, reason: { type: 'string' } },
      required: ['difficulty', 'reason'],
    } },
  )
  d = level(triage && triage.difficulty)
}
log(`difficulty: ${d}${triage ? ` — ${triage.reason}` : ' (given)'}`)

phase('Research')
const READERS = [
  ['product', 'What users can do today around this request: apps/web/app routes, components, features, lib helpers, and docs/codebase/web.md. Note current UX patterns (autosave, PageHeading, ConfirmDialog, search, empty/loading states) the feature should follow.'],
  ['data', 'Storage: apps/api/db/migrations (latest number), db/queries, internal/postgres store methods, tenant scoping by internal user ID, and the backup export/restore format (apps/api/internal/backup, postgres/backup.go, web lib/backup.ts) — any new data must round-trip through backup/restore.'],
  ['api', 'HTTP and auth: apps/api/internal/httpapi route conventions and response helpers, auth middleware, Origin checks, and how apps/web/lib/api.ts and types.ts call routes. Note exact JSON/date conventions.'],
  ['history', 'Prior decisions: docs/superpowers/specs, plans and reports, and `git log --oneline` for related work. Report decisions or rejected approaches that bear on this request, and which parts of those docs are historical (SQLite/Clerk era) vs still true.'],
]
const research = (await parallel(READERS.map(([key, focus]) => () =>
  ask(
    `Research the Daybook codebase for this request: "${request}"\nYour focus: ${focus}\nReport only what bears on the request, each fact with file:line. Do not edit files.`,
    { label: `research:${d}:${key}`, phase: 'Research', schema: FACTS_SCHEMA },
  ).then(r => r && { key, ...r })))).filter(Boolean)
const brief = research.map(r =>
  `## ${r.key}\nFacts:\n${r.facts.map(x => `- ${x}`).join('\n')}\nConstraints:\n${r.constraints.map(x => `- ${x}`).join('\n')}\nReuse:\n${r.reuse.map(x => `- ${x}`).join('\n')}\nRisks:\n${r.risks.map(x => `- ${x}`).join('\n')}`,
).join('\n\n')

phase('Approaches')
const APPROACH_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'the approach in 2-3 sentences' },
    dataModel: { type: 'string', description: 'tables/columns or "no schema change"' },
    api: { type: 'string', description: 'routes and JSON shapes, or "no API change"' },
    ui: { type: 'string' },
    reuse: { type: 'array', items: { type: 'string', description: 'existing code it builds on, with path' } },
    effort: { type: 'string', enum: ['small', 'medium', 'large'] },
    risks: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'dataModel', 'api', 'ui', 'reuse', 'effort', 'risks'],
}
const CHOICE_SCHEMA = {
  type: 'object',
  properties: {
    winner: { type: 'string', description: 'angle name of the winning approach' },
    design: { type: 'string', description: 'the final merged approach, concrete enough to write the spec from' },
    grafted: { type: 'array', items: { type: 'string', description: 'idea taken from a losing approach, and from which' } },
    rejected: {
      type: 'array',
      items: { type: 'object', properties: { name: { type: 'string' }, reason: { type: 'string' } }, required: ['name', 'reason'] },
    },
  },
  required: ['winner', 'design', 'grafted', 'rejected'],
}
const ANGLES = [
  ['minimal', 'the smallest change that fully solves the request, reusing existing tables, routes and components wherever possible'],
  ['data-first', 'the right data model first: constraints, tenant scoping, indexes, backup/restore round-trip, and room for likely follow-up queries'],
  ['user-first', 'the best experience for a person journaling daily: start from the screen and interaction, then shape the API around what the UI needs'],
]
// Easy requests skip the comparison: one obvious design does not need three.
const approaches = d === 'easy' ? [] : (await parallel(ANGLES.map(([name, angle]) => () =>
  ask(
    `Propose ONE approach for this Daybook request: "${request}". Angle: ${angle}.\nStay true to your angle so it differs from the others; still respect every constraint below.\n\n` +
      `Research brief (verified facts from the code):\n${brief}\nDo not edit files.`,
    { label: `approach:${d}:${name}`, phase: 'Approaches', schema: APPROACH_SCHEMA },
  ).then(a => a && { name, ...a })))).filter(Boolean)
const choice = approaches.length < 2 ? null : await ask(
  `Judge these ${approaches.length} approaches for the Daybook request "${request}". Check each against the code. Score on: solves the request fully, tenant isolation, ` +
    `backup/restore compatibility, migration risk, diff size, fit with existing code, and value to someone journaling daily. ` +
    `Pick a winner and graft in any clearly better idea from the others without turning it into a union of all three.\n\n` +
    approaches.map(a => `## ${a.name} (effort: ${a.effort})\n${JSON.stringify(a, null, 2)}`).join('\n\n') + '\nDo not edit files.',
  { label: `judge:${d}`, phase: 'Approaches', schema: CHOICE_SCHEMA },
)
if (d === 'easy') log('easy request: approach comparison skipped')
if (choice) log(`approach: ${choice.winner}${choice.grafted.length ? ` + ${choice.grafted.length} grafted idea(s)` : ''}`)
const chosen = choice
  ? `Chosen approach (from a judged comparison; build the spec on it):\n${choice.design}\nRejected:\n${choice.rejected.map(r => `- ${r.name}: ${r.reason}`).join('\n')}\n\n`
  : approaches.length ? `Proposed approach:\n${JSON.stringify(approaches[0], null, 2)}\n\n` : ''

phase('Draft')
const SPEC_SECTIONS = `# <Title> Design
## Goal and boundary — problem, who it is for, in scope, explicit non-goals
## Current evidence — what exists today (file paths), what will be reused
## Behavior — user flows step by step, then edge cases (empty, duplicates, long text, date/time-zone boundaries, deleted items, concurrent tabs)
## Data model — tables/columns/constraints/indexes, migration number, tenant scoping, backup/restore format change
## API contract — each route: method, path, request JSON, response JSON, status codes and error bodies
## UI — screens, states (loading/empty/error), accessibility (labels, focus, keyboard)
## Security and privacy — tenant isolation, auth/origin rules, what could leak
## Acceptance criteria — numbered AC-1, AC-2, ... each a single observable, testable statement naming its test layer (go / web-unit / e2e)
## Alternatives considered — each rejected approach in 1-2 lines and why it lost
## Open questions — each with the default that will be used if nobody answers
## Verification and documentation — commands to run, docs/CODEBASE.md facts that will change`

let spec = await ask(
  `Write the design spec for this Daybook request: "${request}"\n\nResearch brief (verified facts from the code):\n${brief}\n\n${chosen}` +
    `Get today's date with \`date +%F\`. ${slugHint} Write the file docs/superpowers/specs/<date>-<slug>-design.md with exactly these sections:\n${SPEC_SECTIONS}\n\n` +
    `Be concrete: real paths, exact field names and JSON, no placeholders. Prefer the smallest design that fully solves the request; push extras to non-goals. Keep it under ~200 lines.`,
  { label: `draft:${d}`, phase: 'Draft', schema: DOC_SCHEMA },
)
if (!spec) throw new Error('spec draft failed')
log(`spec: ${spec.path} (${spec.acceptanceIds.length} acceptance criteria)`)

phase('Critique')
const CRITICS = [
  ['product', 'Missing user flows or edge cases, confusing behavior, scope creep beyond the request, non-goals that users will actually need.'],
  ['security', 'Tenant isolation gaps, auth/session/Origin rules not applied, data exposed through search, memories, dashboard or backup, unsafe input handling.'],
  ['data', 'Migration safety (up/down, existing rows, defaults), indexes for new queries, backup/restore round-trip and old-backup compatibility, time zone and date handling.'],
  ['testability', 'Ambiguity: any place two engineers would build different things. Acceptance criteria that are not observable or have no test layer. Behavior with no matching AC.'],
]
// Easy requests keep only the critics that catch the costliest misses.
const critics = d === 'easy' ? CRITICS.filter(([k]) => k === 'security' || k === 'testability') : CRITICS
const issues = (await parallel(critics.map(([key, focus]) => () =>
  ask(
    `Critique the Daybook spec at ${spec.path} for the request "${request}". Lens: ${key} — ${focus}\nCheck claims against the code. Report only issues worth changing the spec for. Do not edit files.`,
    { label: `critic:${d}:${key}`, phase: 'Critique', schema: ISSUES_SCHEMA },
  ).then(r => r && r.issues.map(i => ({ critic: key, ...i })))))).filter(Boolean).flat()
log(`${issues.length} critique issue(s): ${issues.filter(i => i.severity === 'blocking').length} blocking`)

if (issues.length) {
  phase('Revise')
  spec = await ask(
    `Revise the Daybook spec at ${spec.path} using these critiques. Fix every blocking and important issue in the spec text. ` +
      `If an issue needs a product decision, add it to "Open questions" with a sensible default instead of guessing silently. Skip minor issues that would bloat the spec. Keep AC numbering stable where possible.\n\n` +
      issues.map(i => `- [${i.critic}/${i.severity}] ${i.section}: ${i.problem}\n  suggestion: ${i.suggestion}`).join('\n'),
    { label: `revise:${d}`, phase: 'Revise', schema: DOC_SCHEMA },
  ) || spec
}

phase('Plan')
const PLAN_FORMAT = `Match the house format of docs/superpowers/plans/2026-09-10-memories-timeline.md, updated for the current Go + Next.js stack:
# <Title> Implementation Plan
**Goal:** / **Architecture:** / **Tech Stack:** / **Spec:** \`${spec.path}\`
## Global Constraints (from the spec and docs/CODEBASE.md)
### Task N: <name>   — in dependency order (migration -> sqlc queries -> domain -> store -> http -> web lib -> web UI -> e2e -> docs)
  **Files:** exact paths to create/modify
  **Covers:** AC ids
  **Difficulty:** easy | medium | hard (easy = follows an existing pattern; medium = new logic in one layer; hard = tenant scoping, auth, migration on existing rows, backup format, dates/time zones, autosave)
  - [ ] Write the failing test (name the test and what it asserts)
  - [ ] Run it and see it fail (exact command)
  - [ ] Implement (key points, reuse named helpers)
  - [ ] Run it and see it pass; run the package's tests
### Final Task: verification and documentation (daybook-verify, docs/CODEBASE.md facts to update)
Go and sqlc run only in Docker: PKG=./internal/<pkg>/... bash scripts/test-api.sh  (Go tests against a disposable PostgreSQL) and  MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`

let plan = await ask(
  `Write the implementation plan for the Daybook spec at ${spec.path}. Read the spec and the code it names. ` +
    `Save it as docs/superpowers/plans/<date>-<slug>.md: the spec's file name without the "-design" suffix.\n${PLAN_FORMAT}\n\nEvery acceptance criterion (${spec.acceptanceIds.join(', ')}) must be covered by at least one task's test.`,
  { label: `plan:${d}`, phase: 'Plan', schema: DOC_SCHEMA },
)
if (!plan) throw new Error('plan writing failed')

const coverageGaps = []
for (let pass = 1; pass <= 2; pass++) {
  const cov = await ask(
    `Cross-check the Daybook plan ${plan.path} against its spec ${spec.path}. List every acceptance criterion with no task whose test covers it, ` +
      `and every task step that names a file, function, helper or command that does not exist and is not created by an earlier task. Empty list if clean. Do not edit files.`,
    { label: `coverage:${pass}`, phase: 'Plan', schema: COVERAGE_SCHEMA },
  )
  coverageGaps.push(cov ? cov.uncovered.length : 'check failed')
  if (!cov || !cov.uncovered.length) break
  log(`coverage pass ${pass}: ${cov.uncovered.length} gap(s)`)
  plan = await ask(
    `Fix these gaps in the Daybook plan ${plan.path} (spec: ${spec.path}). Edit only the plan.\n${cov.uncovered.map(u => `- ${u}`).join('\n')}`,
    { label: `plan-fix:${d}:${pass}`, phase: 'Plan', schema: DOC_SCHEMA },
  ) || plan
}

phase('Gaps')
// A fresh agent each round, so it does not anchor on what earlier rounds already looked at.
const GAP_ROUNDS = args && Number.isInteger(args.gapRounds) && args.gapRounds > 0 ? args.gapRounds : 5
const gapsPerRound = []
let gapsDry = false
for (let round = 1; round <= GAP_ROUNDS; round++) {
  const gap = await ask(
    `Is there something we missed? Read the Daybook spec ${spec.path}, its plan ${plan.path}, and the code they name, for the request "${request}". ` +
      `Look for anything that would make the build wrong or incomplete: a user flow, edge case, error or empty state, data/migration/backup step, auth or tenant rule, ` +
      `acceptance criterion without a test, task that depends on something no task creates, or docs/CODEBASE.md fact that will change. ` +
      `Report only real misses checked against the code, not style or nice-to-haves. Empty list if nothing is missed. Do not edit files.`,
    { label: `gap:${round}`, phase: 'Gaps', schema: COVERAGE_SCHEMA },
  )
  if (!gap) { gapsPerRound.push('check failed'); break }
  gapsPerRound.push(gap.uncovered.length)
  if (!gap.uncovered.length) { gapsDry = true; break }
  log(`gap round ${round}: ${gap.uncovered.length} miss(es)`)
  const fixed = await ask(
    `Fix these misses in the Daybook spec ${spec.path} and its plan ${plan.path}. Edit only those two files. ` +
      `A miss that needs a product decision goes to the spec's "Open questions" with a default. Keep AC numbering stable; every new AC needs a task with a test. ` +
      `Return the spec's path, acceptance ids and open questions.\n${gap.uncovered.map(u => `- ${u}`).join('\n')}`,
    { label: `gap-fix:${d}:${round}`, phase: 'Gaps', schema: DOC_SCHEMA },
  )
  if (fixed) spec = { ...fixed, path: spec.path }
}
log(gapsDry ? 'gaps: nothing missed' : `gaps: still open after ${gapsPerRound.length} round(s)`)

let feature = 'not requested (pass feature: true)'
if (args && args.feature) {
  phase('Feature')
  feature = gapsDry
    ? counted(await workflow({ scriptPath: '.claude/workflows/daybook-feature.js' }, {
      plan: plan.path, ...(args.commit === false ? { commit: false } : {}), ...nestedRetro, ...nestedCap(),
    }))
    : 'skipped: the gap loop did not end with nothing missed'
}

return {
  spec: spec.path,
  plan: plan.path,
  difficulty: d,
  approach: d === 'easy' ? 'skipped (easy)' : choice ? { winner: choice.winner, grafted: choice.grafted, rejected: choice.rejected.map(r => r.name) } : `judge skipped (${approaches.length} approach(es))`,
  acceptance: spec.acceptanceIds,
  openQuestions: spec.openQuestions,
  critiques: Object.fromEntries(CRITICS.map(([k]) => [k, issues.filter(i => i.critic === k).map(i => i.severity).join(',') || 'none'])),
  coverageGapsPerPass: coverageGaps,
  gapsPerRound,
  gapsDry,
  feature,
  next: args && args.feature && gapsDry ? 'daybook-feature ran on the plan; see feature' : `Review ${spec.path} (especially Open questions), then run daybook-feature with {plan: "${plan.path}"}`,
}
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object') result.lesson = await retro(result)
return result
