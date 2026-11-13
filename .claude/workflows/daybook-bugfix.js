export const meta = {
  name: 'daybook-bugfix',
  description: 'Fix a Daybook bug: triage difficulty, layer investigators sized to it, evidence judge, failing regression test first, root-cause fix, verify, review',
  whenToUse: 'A bug report or broken behavior. args: "bug description (symptom, steps, expected)" or {bug, difficulty?: "easy"|"medium"|"hard", allowDirty?, commit?}. Commits the verified fix (on a new fix/<slug> branch when on main or master; never pushes); pass commit: false to leave it uncommitted. Refuses a dirty tree (except the lessons file) unless allowDirty: true.',
  phases: [
    { title: 'Preflight', detail: 'refuse to start on uncommitted changes from other work' },
    { title: 'Triage', detail: 'rate the bug easy / medium / hard (skipped when args.difficulty is given)' },
    { title: 'Investigate', detail: 'easy: likely layer only; medium/hard: storage, API+auth and web; re-rated up if nothing solid is found' },
    { title: 'Reproduce', detail: 'regression test that fails for the right reason' },
    { title: 'Fix', detail: 'root cause in shared code, all callers checked' },
    { title: 'Verify', detail: 'daybook-verify with fixes' },
    { title: 'Review', detail: 'daybook-review on the fix' },
    { title: 'Commit', detail: 'commit when checks are green and no critical/high finding is open; never on main/master, never pushed' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-bugfix'
// Nested verify/review runs skip their own retro too when the caller (e.g. the daybook-company CEO) owns the lessons file.
const nestedRetro = args && args.retro === false ? { retro: false } : {}

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  'clean-check': { model: 'haiku', effort: 'low' },
  triage: { model: 'sonnet', effort: 'low' },
  'investigate:easy': { model: 'sonnet', effort: 'medium' },
  'investigate:medium': { model: 'sonnet', effort: 'high' },
  'investigate:hard': { model: 'opus', effort: 'high' },
  judge: { model: 'opus', effort: 'high' },
  'judge:hard': { model: 'opus', effort: 'high' },
  'repro:easy': { model: 'sonnet', effort: 'medium' },
  'repro:medium': { model: 'sonnet', effort: 'high' },
  'repro:hard': { model: 'opus', effort: 'high' },
  escalate: { model: 'opus', effort: 'high' },
  'escalate:hard': { model: 'opus', effort: 'high' },
  'fix:easy': { model: 'sonnet', effort: 'medium' },
  'fix:medium': { model: 'sonnet', effort: 'high' },
  'fix:hard': { model: 'opus', effort: 'high' },
  commit: { model: 'sonnet', effort: 'low' },
  retro: { model: 'sonnet', effort: 'low' },
}
// Labels carry the difficulty (e.g. "repro:hard:2"), so the lookup above picks the tier for it.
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

// Two code-changing runs on one checkout mix their diffs (verify blames the other run's changes); use one git worktree per run.

const result = await (async () => {
if (!(args && args.allowDirty)) {
  phase('Preflight')
  const st = await plain(
    'Run `git status --porcelain --untracked-files=all` and return every listed path, repo-relative with forward slashes (for renames, the new path). Do not edit files.',
    { label: 'clean-check', phase: 'Preflight', schema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } } }, required: ['paths'] } },
  )
  const dirty = st ? st.paths.map(p => p.replace(/\\/g, '/')).filter(p => p !== LESSONS) : ['(git status check failed)']
  if (dirty.length) return { status: 'refused', reason: 'uncommitted changes from other work: commit or stash them, run in a separate git worktree, or pass allowDirty: true', dirty }
}
const bug = typeof args === 'string' ? args : args && args.bug
if (!bug) throw new Error('daybook-bugfix needs args: "bug description"')

const RUN = `Go tests (from repo root, real disposable PostgreSQL): PKG=./internal/<pkg>/... bash scripts/test-api.sh -run <TestName>
Web unit tests: npm --prefix apps/web test`

const HYPOTHESIS_SCHEMA = {
  type: 'object',
  properties: {
    found: { type: 'boolean', description: 'false if the cause is not in this layer' },
    rootCause: { type: 'string' },
    evidence: { type: 'string', description: 'file:line references and the exact code path from input to wrong result' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    testPlan: { type: 'string', description: 'test file + case that would reproduce it' },
  },
  required: ['found', 'rootCause', 'evidence', 'confidence', 'testPlan'],
}

const REPRO_SCHEMA = {
  type: 'object',
  properties: {
    testFile: { type: 'string' },
    testName: { type: 'string' },
    command: { type: 'string' },
    failsForRightReason: { type: 'boolean', description: 'fails, and the failure message shows the reported bug (not a compile error or setup problem)' },
    output: { type: 'string', description: 'the key failing lines' },
  },
  required: ['testFile', 'testName', 'command', 'failsForRightReason', 'output'],
}

const LENSES = [
  ['storage', 'apps/api/db (migrations, queries), apps/api/internal/postgres and its gen code, backup/restore, time zone and date handling in SQL'],
  ['api', 'apps/api/internal/httpapi routes, domain packages (daily, thoughts, wishlist, settings, readmodels, backup), apps/api/internal/auth sessions/origin/mail'],
  ['web', 'apps/web lib (api.ts, types.ts, autosave, dates, theme), components, app routes and features; also mismatches between web types and API responses'],
]

phase('Triage')
let triage = null
let d = args && args.difficulty ? level(args.difficulty) : null
if (!d) {
  triage = await ask(
    `Rate how hard this Daybook bug is to fix correctly. Skim the code it points at; do not investigate deeply and do not edit files.\n\nBug: ${bug}\n\n` +
      `easy = one obvious spot in one layer: wrong text, label or style; a missing or wrong field in one response or form; an off-by-one in a single function.\n` +
      `medium = wrong logic in one layer, or a mismatch between web and API, reproducible every time.\n` +
      `hard = crosses layers, or touches tenant isolation, auth/sessions, migrations or stored data, backup/restore, dates/time zones, autosave/concurrency; or the symptom is intermittent or loses data.\n` +
      `When unsure between two levels, pick the higher one.`,
    { label: 'triage', phase: 'Triage', schema: {
      type: 'object',
      properties: {
        difficulty: { type: 'string', enum: LEVELS },
        reason: { type: 'string' },
        likelyLayers: { type: 'array', items: { type: 'string', enum: LENSES.map(([k]) => k) } },
      },
      required: ['difficulty', 'reason', 'likelyLayers'],
    } },
  )
  d = level(triage && triage.difficulty)
}
const startDifficulty = d
log(`difficulty: ${d}${triage ? ` — ${triage.reason}` : ' (given)'}`)

phase('Investigate')
const investigate = lenses => parallel(lenses.map(([key, scope]) => () =>
  ask(
    `Investigate this Daybook bug, looking ONLY at: ${scope}.\n\nBug: ${bug}\n\n` +
      `Trace the real code path. Report found=false if the cause is not in your area. You may run existing tests (${RUN}) but do not edit files.`,
    { label: `investigate:${d}:${key}`, phase: 'Investigate', schema: HYPOTHESIS_SCHEMA },
  ).then(h => h && { layer: key, ...h }))).then(hs => hs.filter(h => h && h.found))

// An easy bug starts with only the layer triage points at; if that finds nothing solid, re-rate one level up and look everywhere.
const likely = d === 'easy' && triage ? LENSES.filter(([k]) => triage.likelyLayers.includes(k)) : []
let investigated = likely.length ? likely : LENSES
let hypotheses = await investigate(investigated)
if ((!hypotheses.length || hypotheses.every(h => h.confidence === 'low')) && d !== 'hard') {
  d = LEVELS[LEVELS.indexOf(d) + 1]
  log(`nothing solid found; re-rated ${startDifficulty} -> ${d}, investigating all layers`)
  investigated = LENSES
  hypotheses = await investigate(LENSES)
}
const difficulty = startDifficulty === d ? d : `${startDifficulty} -> ${d}`

if (!hypotheses.length) return { bug, status: 'not-found', difficulty, note: 'no investigator located a cause; add reproduction steps and rerun' }

const rankConf = { high: 0, medium: 1, low: 2 }
hypotheses.sort((a, b) => rankConf[a.confidence] - rankConf[b.confidence])
const cause = hypotheses.length === 1 ? hypotheses[0] : (await ask(
  `Several investigators propose causes for this Daybook bug: ${bug}\n\n${hypotheses.map(h => `## ${h.layer} (${h.confidence})\n${h.rootCause}\nEvidence: ${h.evidence}\nTest plan: ${h.testPlan}`).join('\n\n')}\n\n` +
    `Check each one's evidence against the code. Pick the root cause (the earliest point where state goes wrong), not the place the symptom shows. Do not edit files.`,
  { label: `judge:${d}`, phase: 'Investigate', schema: HYPOTHESIS_SCHEMA },
)) || hypotheses[0]
log(`root cause: ${cause.rootCause}`)

phase('Reproduce')
let repro = null
let reproAttempts = 0
for (let attempt = 1; attempt <= 3 && !(repro && repro.failsForRightReason); attempt++) {
  reproAttempts = attempt
  repro = await ask(
    `Write ONE regression test for this Daybook bug, next to existing tests in the same style. Do not fix the bug yet.\n\nBug: ${bug}\nRoot cause: ${cause.rootCause}\nEvidence: ${cause.evidence}\nPlan: ${cause.testPlan}\n` +
      (repro ? `Previous attempt did not fail for the right reason:\n${repro.output}\nAdjust or replace that test.\n` : '') +
      `Run it and confirm it fails because of the bug.\n${RUN}`,
    { label: `repro:${d}:${attempt}`, phase: 'Reproduce', schema: REPRO_SCHEMA, ...(attempt === 3 ? tier(`escalate:${d}`) : {}) },
  )
}
if (!repro || !repro.failsForRightReason) return { bug, status: 'not-reproduced', difficulty, reproAttempts: `${reproAttempts}/3`, cause, repro }

phase('Fix')
await ask(
  `Fix this Daybook bug at its root cause.\nRoot cause: ${cause.rootCause}\nEvidence: ${cause.evidence}\nFailing test: ${repro.testFile} ${repro.testName} (${repro.command})\n\n` +
    `Before editing, grep every caller of the function you change and fix it once in the shared code. Keep existing validation and error handling. ` +
    `Do not modify the regression test. Run it until it passes. Do not commit.\n${RUN}`,
  { label: `fix:${d}`, phase: 'Fix' },
)

phase('Verify')
const verify = counted(await workflow({ scriptPath: '.claude/workflows/daybook-verify.js' }, { fix: true, ...nestedRetro, ...nestedCap() }))

phase('Review')
const review = counted(await workflow({ scriptPath: '.claude/workflows/daybook-review.js' }, { ...nestedRetro, ...nestedCap() }))

// Bugfix reports review findings without fixing them, so a confirmed critical/high finding blocks the commit.
phase('Commit')
const blocking = (review.confirmed || []).filter(f => f.severity === 'critical' || f.severity === 'high')
const unverifiedSevere = ((review && review.unverified) || []).filter(f => f.severity === 'critical' || f.severity === 'high')
const commit = args && args.commit === false ? 'skipped: commit: false'
  : args && args.allowDirty ? 'skipped: allowDirty, so the tree may hold unrelated work'
  : !(verify && verify.green) ? 'skipped: checks are not green'
  : blocking.length ? `skipped: ${blocking.length} confirmed critical/high review finding(s) need attention first`
  : unverifiedSevere.length ? `skipped: ${unverifiedSevere.length} unverified critical/high review finding(s) need a human check first`
  : await ask(commitPrompt('fix', `Bug: ${bug}\nRoot cause: ${cause.rootCause}\nDifficulty: ${difficulty}\n` +
      `Regression test: ${repro.testFile} :: ${repro.testName}\nChecks: ${(verify.checks || []).map(c => `${c.name} ${c.status}`).join(', ')}`),
    { label: 'commit', phase: 'Commit', schema: COMMIT_SCHEMA })

return {
  bug,
  status: verify && verify.green ? 'fixed' : 'fixed-but-checks-failing',
  rootCause: cause.rootCause,
  difficulty,
  investigators: `${hypotheses.length}/${investigated.length} found a cause`,
  reproAttempts: `${reproAttempts}/3`,
  regressionTest: `${repro.testFile} :: ${repro.testName}`,
  checks: verify && verify.checks,
  preExisting: verify && verify.preExisting,
  reviewFindings: (review.confirmed || []).map(f => `[${f.severity}] ${f.file}:${f.line} ${f.title}`),
  commit,
}
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object' && result.status !== 'refused') result.lesson = await retro(result)
return result
