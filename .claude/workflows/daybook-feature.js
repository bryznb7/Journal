export const meta = {
  name: 'daybook-feature',
  description: 'Build a Daybook feature end to end: scout layers, design (judge panel if large), implement layer by layer with tests, verify, adversarial review, docs sync',
  whenToUse: 'Adding or changing product behavior. args: "feature description", {request, build?: boolean}, or {plan: "docs/superpowers/plans/<file>.md"} from daybook-spec. Commits the verified change (on a new feature/<slug> branch when on main or master; never pushes); pass commit: false to leave it uncommitted. Refuses a dirty tree (except the plan/spec and lessons files) unless allowDirty: true.',
  phases: [
    { title: 'Preflight', detail: 'refuse to start on uncommitted changes from other work' },
    { title: 'Scout', detail: 'map every layer the feature touches' },
    { title: 'Design', detail: 'large features only: 3 approaches + judge' },
    { title: 'Implement', detail: 'one agent per layer step, in dependency order; model chosen by the step difficulty' },
    { title: 'Verify', detail: 'daybook-verify with fixes' },
    { title: 'Review', detail: 'daybook-review, then fix confirmed findings' },
    { title: 'Docs', detail: 'sync docs/CODEBASE.md per AGENTS.md' },
    { title: 'Commit', detail: 'commit when checks are green; never on main/master, never pushed; skipped with commit: false or allowDirty' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-feature'
// Nested verify/review runs skip their own retro too when the caller (e.g. the daybook-company CEO) owns the lessons file.
const nestedRetro = args && args.retro === false ? { retro: false } : {}

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  'clean-check': { model: 'haiku', effort: 'low' },
  scout: { model: 'opus', effort: 'high' },
  design: { model: 'sonnet', effort: 'high' },
  judge: { model: 'opus', effort: 'high' },
  'impl:easy': { model: 'sonnet', effort: 'medium' },
  'impl:medium': { model: 'sonnet', effort: 'high' },
  'impl:hard': { model: 'opus', effort: 'high' },
  escalate: { model: 'opus', effort: 'high' },
  'escalate:hard': { model: 'opus', effort: 'high' },
  fix: { model: 'sonnet', effort: 'high' },
  docs: { model: 'sonnet', effort: 'low' },
  commit: { model: 'sonnet', effort: 'low' },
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
// Each step's difficulty goes into its label (e.g. "impl:hard:store"), so the lookup above picks the tier for it.
const LEVELS = ['easy', 'medium', 'hard']
const level = d => (LEVELS.includes(d) ? d : 'medium')

// Auto-commit of verified work: a branch is created off main/master, nothing is pushed, hooks are never bypassed.
const COMMIT_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['committed', 'failed'] },
    branch: { type: 'string' },
    sha: { type: 'string', description: 'short hash, or empty when failed' },
    subject: { type: 'string' },
    reason: { type: 'string', description: 'hook output or error when failed, else empty' },
  },
  required: ['status', 'branch', 'sha', 'subject', 'reason'],
}
const commitPrompt = (prefix, context) =>
  `Commit this run's verified change in the Daybook repo.\n` +
  `1. List the changes with \`git status --porcelain --untracked-files=all\`. The run started from a clean tree, so they all belong to this run; leave only .claude/workflow-lessons.md unstaged.\n` +
  `2. If \`git branch --show-current\` is main or master, first create and switch to ${prefix}/<short-kebab-slug-of-the-change>. Otherwise stay on the current branch.\n` +
  `3. Stage those paths by name with \`git add -- <paths>\`, deletions included.\n` +
  `4. Write a Conventional Commits message in the style of \`git log -15 --format=%B\`: a subject "<type>: <summary>" under 72 characters, then a body saying what changed, why, and the verification evidence below, ending with the line "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>".\n` +
  `5. Commit with \`git commit -F <message file in your scratchpad>\`. Never push, amend, or pass --no-verify. If a hook fails, do not bypass it: return status "failed" with the hook output as the reason.\n\n${context}`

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

// Two code-changing runs on one checkout mix their diffs (verify blames the other run's changes); use one git worktree per run.
// Accept absolute or backslash plan paths: git status reports repo-relative paths with forward slashes.
const planPath = args && args.plan && args.plan.replace(/\\/g, '/').replace(/^.*?(?=docs\/superpowers\/plans\/)/, '')
const allowed = p => p === LESSONS || (planPath && (p === planPath || p.startsWith('docs/superpowers/specs/')))

const result = await (async () => {
if (!(args && args.allowDirty)) {
  phase('Preflight')
  const st = await plain(
    'Run `git status --porcelain --untracked-files=all` and return every listed path, repo-relative with forward slashes (for renames, the new path). Do not edit files.',
    { label: 'clean-check', phase: 'Preflight', schema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } } }, required: ['paths'] } },
  )
  const dirty = st ? st.paths.map(p => p.replace(/\\/g, '/')).filter(p => !allowed(p)) : ['(git status check failed)']
  if (dirty.length) return { status: 'refused', reason: 'uncommitted changes from other work: commit or stash them, run in a separate git worktree, or pass allowDirty: true', dirty }
}
const PLAN = args && args.plan
const request = typeof args === 'string' ? args : (args && args.request) || (PLAN && `the plan in ${PLAN}`)
if (!request) throw new Error('daybook-feature needs args: "feature description", {request} or {plan}')
const CONTEXT = PLAN ? `Context: before coding, read your task in ${PLAN} and the spec it links (the sections your task touches). When your task is done, tick its checkboxes in the plan.\n` : ''

const LAYER_ORDER = ['migration', 'queries', 'domain', 'store', 'http', 'web-lib', 'web-ui', 'e2e']
const LAYERS = `Daybook layers, in dependency order:
- migration: apps/api/db/migrations/NNNNNN_name.{up,down}.sql (next number after the highest existing)
- queries: apps/api/db/queries/*.sql, then regenerate apps/api/internal/postgres/gen with: MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate
- domain: validation/parsing packages in apps/api/internal/{daily,thoughts,wishlist,settings,readmodels,backup}
- store: tenant-scoped methods in apps/api/internal/postgres (always scoped by internal user ID)
- http: apps/api/internal/httpapi/*_routes.go registered in handler.go, behind auth middleware
- web-lib: apps/web/lib (types.ts, api.ts, feature helpers) with tsx tests in apps/web/test
- web-ui: apps/web/app routes, apps/web/components, apps/web/features
- e2e: apps/web/e2e Playwright specs (written, not run: they need a live signed-in app)
Go tests (from repo root, real disposable PostgreSQL): PKG=./internal/<pkg>/... bash scripts/test-api.sh
Web unit tests: npm --prefix apps/web test`

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    size: { type: 'string', enum: ['small', 'large'], description: 'large = new table/migration, new route group, or 3+ layers with non-obvious design choices' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          layer: { type: 'string', enum: LAYER_ORDER },
          task: { type: 'string', description: 'what to build in this layer, incl. exact JSON shapes when it is an API boundary' },
          files: { type: 'array', items: { type: 'string' } },
          tests: { type: 'string', description: 'test cases this step must add' },
          difficulty: {
            type: 'string',
            enum: ['easy', 'medium', 'hard'],
            description: 'easy = closely follows an existing pattern (add a field, copy a route or component); medium = new logic within this layer; ' +
              'hard = tenant scoping, auth, a migration on existing rows, backup/restore format, dates/time zones, or autosave/concurrency. Pick the higher level when unsure.',
          },
        },
        required: ['layer', 'task', 'files', 'tests', 'difficulty'],
      },
    },
    acceptance: { type: 'array', items: { type: 'string' } },
    openQuestions: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'size', 'steps', 'acceptance', 'openQuestions'],
}

const STEP_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'blocked'] },
    summary: { type: 'string' },
    filesChanged: { type: 'array', items: { type: 'string' } },
    testsRun: { type: 'string', description: 'command and pass/fail counts' },
  },
  required: ['status', 'summary', 'filesChanged', 'testsRun'],
}

phase('Scout')
let plan = await ask(
  PLAN
    ? `Read the approved Daybook implementation plan ${PLAN} and the spec it links. Convert its tasks, in the plan's order, into steps: one step per task ` +
        `(split a task only if it spans layers), task text starting with "Plan Task N:", files and tests copied from the plan, skipping any task whose checkboxes are all ticked ([x]) because it is already done, difficulty from the task's **Difficulty:** line (rate it yourself if the line is missing). ` +
        `acceptance = the spec's AC list; openQuestions = the spec's open questions with their defaults; size = "small" (design is already done).\n${LAYERS}\nDo not edit files.`
    : `Plan this Daybook feature: "${request}"\n\nRead docs/CODEBASE.md, the area files it names for this feature, and the code of every layer involved. Reuse existing helpers, patterns and route/store conventions. ` +
        `Return the steps needed, one per touched layer, skipping layers that need no change.\n${LAYERS}\nDo not edit files.`,
  { label: 'scout', phase: 'Scout', schema: PLAN_SCHEMA },
)
if (!plan) throw new Error('scout failed')

if (plan.size === 'large' && !PLAN) {
  phase('Design')
  const ANGLES = [
    ['minimal', 'smallest diff that reuses existing tables, routes and components wherever possible'],
    ['data-first', 'get the schema, constraints and tenant scoping right first; optimize for backup/restore and future queries'],
    ['user-first', 'start from the screen and interaction the user sees; shape the API around what the UI needs'],
  ]
  const designs = (await parallel(ANGLES.map(([key, angle]) => () =>
    ask(
      `Design this Daybook feature: "${request}". Angle: ${angle}.\nStarting map:\n${JSON.stringify(plan, null, 2)}\n${LAYERS}\nDo not edit files.`,
      { label: `design:${key}`, phase: 'Design', schema: PLAN_SCHEMA },
    ).then(d => d && { key, ...d })))).filter(Boolean)
  plan = await ask(
    `Judge these ${designs.length} designs for the Daybook feature "${request}". Score each on correctness, tenant isolation, backup/restore compatibility, diff size and fit with existing code. ` +
      `Return the winning plan, grafting in any clearly better idea from the others.\n\n${designs.map(d => `## ${d.key}\n${JSON.stringify(d, null, 2)}`).join('\n\n')}`,
    { label: 'judge', phase: 'Design', schema: PLAN_SCHEMA },
  ) || plan
}

if (plan.openQuestions.length) log(`open questions (decided by default): ${plan.openQuestions.join(' | ')}`)
// A written plan already orders its tasks; only re-sort steps the scout produced.
const steps = PLAN ? plan.steps : [...plan.steps].sort((a, b) => LAYER_ORDER.indexOf(a.layer) - LAYER_ORDER.indexOf(b.layer))
log(`plan: ${steps.map(s => s.layer).join(' -> ')}`)

phase('Implement')
const done = []
const escalated = []
for (const step of steps) {
  const prompt =
    `Implement ONE step of the Daybook feature "${request}".\n${CONTEXT}Layer: ${step.layer}\nTask: ${step.task}\nFiles: ${step.files.join(', ')}\nTests to add: ${step.tests}\n\n` +
    `Already done:\n${done.map(d => `- ${d.layer}: ${d.summary}`).join('\n') || '(nothing yet)'}\n\nWhole plan: ${plan.summary}\n${LAYERS}\n` +
    `Match surrounding code style. Write the tests first, run them for this layer, and make them pass. Stay inside this layer unless a caller must change. Do not commit.`
  const diff = level(step.difficulty)
  let r = await ask(prompt, { label: `impl:${diff}:${step.layer}`, phase: 'Implement', schema: STEP_SCHEMA })
  if (!r || r.status === 'blocked') {
    escalated.push(`${step.layer} (${diff})`)
    r = await ask(
      `${prompt}\n\nA previous attempt stopped as blocked: ${r ? r.summary : 'agent failed'}\nContinue from the current working tree; resolve the blocker if it is solvable in code.`,
      { ...tier(`escalate:${diff}`), label: `impl:${diff}:${step.layer}:escalated`, phase: 'Implement', schema: STEP_SCHEMA },
    )
  }
  if (!r || r.status === 'blocked') return { request, plan, done, escalated, blockedAt: step.layer, reason: r ? r.summary : 'agent failed' }
  done.push({ layer: step.layer, difficulty: diff, ...r })
}

const touchesWeb = steps.some(s => s.layer.startsWith('web'))
phase('Verify')
let verify = counted(await workflow({ scriptPath: '.claude/workflows/daybook-verify.js' }, { fix: true, build: touchesWeb || (args && args.build), ...nestedRetro, ...nestedCap() }))

phase('Review')
const review = counted(await workflow({ scriptPath: '.claude/workflows/daybook-review.js' }, { ...(PLAN ? { spec: PLAN } : {}), ...nestedRetro, ...nestedCap() }))
const toFix = (review.confirmed || []).filter(f => f.severity !== 'low')
if (toFix.length) {
  await ask(
    `Fix these verified review findings on the uncommitted Daybook change. Add a test for each where possible. Do not commit.\n\n` +
      toFix.map(f => `- [${f.severity}] ${f.file}:${f.line} ${f.title}\n  scenario: ${f.failureScenario}\n  fix: ${f.fix}`).join('\n'),
    { label: 'fix:review', phase: 'Review' },
  )
  verify = counted(await workflow({ scriptPath: '.claude/workflows/daybook-verify.js' }, { fix: true, build: touchesWeb, ...nestedRetro, ...nestedCap() }))
}

phase('Docs')
const docs = await ask(
  `Per AGENTS.md, compare the uncommitted diff (\`git diff HEAD\` plus untracked files) with docs/CODEBASE.md and the area files in docs/codebase/ it names. Update a doc only where a documented fact changed or a new route/invariant/workflow now exists; ` +
    `remove obsolete statements. Keep the terse style, one sentence per line. Return one line saying what changed, or "no doc change needed".`,
  { label: 'docs', phase: 'Docs' },
)

// The clean-tree guard means every change belongs to this run; allowDirty voids that, so it never auto-commits.
phase('Commit')
const unverifiedSevere = ((review && review.unverified) || []).filter(f => f.severity === 'critical' || f.severity === 'high')
const commit = args && args.commit === false ? 'skipped: commit: false'
  : args && args.allowDirty ? 'skipped: allowDirty, so the tree may hold unrelated work'
  : !(verify && verify.green) ? 'skipped: checks are not green'
  : unverifiedSevere.length ? `skipped: ${unverifiedSevere.length} unverified critical/high review finding(s) need a human check first`
  : await ask(commitPrompt('feature', `Request: ${request}\nSummary: ${plan.summary}${PLAN ? `\nPlan: ${PLAN}` : ''}\n` +
      `Steps:\n${done.map(d => `- ${d.layer} [${d.difficulty}]: ${d.summary.split('\n')[0]} (${d.testsRun})`).join('\n')}\n` +
      `Review fixes: ${toFix.map(f => f.title).join('; ') || 'none'}\nChecks: ${(verify.checks || []).map(c => `${c.name} ${c.status}`).join(', ')}`),
    { label: 'commit', phase: 'Commit', schema: COMMIT_SCHEMA })

return {
  request,
  summary: plan.summary,
  acceptance: plan.acceptance,
  steps: done.map(d => `${d.layer} [${d.difficulty}]: ${d.summary} (${d.testsRun})`),
  escalated,
  green: verify && verify.green,
  checks: verify && verify.checks,
  preExisting: verify && verify.preExisting,
  reviewFixed: toFix.map(f => `${f.file}:${f.line} ${f.title}`),
  reviewLow: (review.confirmed || []).filter(f => f.severity === 'low').map(f => `${f.file}:${f.line} ${f.title}`),
  docs,
  commit,
}
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object' && result.status !== 'refused') result.lesson = await retro(result)
return result
