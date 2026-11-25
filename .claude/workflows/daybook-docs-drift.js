export const meta = {
  name: 'daybook-docs-drift',
  description: 'Check every fact in docs/CODEBASE.md and its area files against source, one agent per section, skeptic-verify each stale claim, optionally rewrite the docs',
  whenToUse: 'Periodically or after large changes, to enforce the AGENTS.md "documented fact matches code" rule. args: {fix?: boolean, doc?: string}',
  phases: [
    { title: 'Sections', detail: 'list the doc sections' },
    { title: 'Check', detail: 'extract and check each claim per section' },
    { title: 'Verify', detail: 'skeptic per stale claim' },
    { title: 'Fix', detail: 'only when args.fix' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-docs-drift'

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  sections: { model: 'haiku', effort: 'low' },
  check: { model: 'sonnet', effort: 'medium' },
  verify: { model: 'sonnet', effort: 'high' },
  fix: { model: 'sonnet', effort: 'high' },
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
const FIX = !!(args && args.fix)
const DOC = (args && args.doc) || 'docs/CODEBASE.md and each area file in docs/codebase/'

const SECTIONS_SCHEMA = {
  type: 'object',
  properties: { sections: { type: 'array', items: { type: 'string', description: 'file path, then " > ", then the exact "## " heading text' } } },
  required: ['sections'],
}

const CLAIMS_SCHEMA = {
  type: 'object',
  properties: {
    claims: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          quote: { type: 'string', description: 'the sentence or clause from the doc' },
          status: { type: 'string', enum: ['true', 'stale', 'unverifiable'] },
          evidence: { type: 'string', description: 'file:line that confirms or contradicts it' },
          correction: { type: 'string', description: 'what the code actually does, if stale' },
        },
        required: ['quote', 'status', 'evidence', 'correction'],
      },
    },
  },
  required: ['claims'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: { refuted: { type: 'boolean' }, reason: { type: 'string' } },
  required: ['refuted', 'reason'],
}

phase('Sections')
const s = await ask(`List every "## " section of ${DOC}, in order, each as "<file path> > <heading>". Do not edit files.`, { label: 'sections', phase: 'Sections', schema: SECTIONS_SCHEMA })
if (!s || !s.sections.length) throw new Error(`no sections found in ${DOC}`)

const results = await pipeline(
  s.sections,
  section => ask(
    `Read the section "${section}" (file path > heading) in the Daybook repo. Split it into every checkable claim (names, paths, routes, numbers, defaults, commands, invariants). ` +
      `Check each one against the source, config and tests — source wins. Mark unverifiable only when no file can settle it (e.g. operator setup). Do not edit files.`,
    { label: `check:${section}`, phase: 'Check', schema: CLAIMS_SCHEMA },
  ),
  (r, section) => parallel((r ? r.claims : []).filter(c => c.status === 'stale').map(c => () =>
    // Any failure to get a verdict (agent cap, dead agent) counts as no verdict, so the claim stays listed.
    Promise.resolve().then(() => ask(
      `Try to REFUTE that this sentence in "${section}" is stale. Read the cited code and search for other code that might make the doc correct. Default refuted=true if uncertain.\n\n` +
        `Doc: "${c.quote}"\nClaimed evidence: ${c.evidence}\nClaimed reality: ${c.correction}`,
      { label: `verify:${section}`, phase: 'Verify', schema: VERDICT_SCHEMA },
    )).catch(() => null).then(v => !v ? { section, ...c, unverified: true } : !v.refuted ? { section, ...c } : null))),
)

const kept = results.filter(Boolean).flat().filter(Boolean)
const stale = kept.filter(c => !c.unverified)
// A verifier that never ran (agent cap or a dead agent) leaves its claim unverified, never silently dropped.
const unverified = kept.filter(c => c.unverified).map(({ unverified: _, ...c }) => c)
const checked = results.filter(Boolean).length
log(`${checked}/${s.sections.length} sections checked, ${stale.length} stale claim(s) confirmed${unverified.length ? `, ${unverified.length} unverified` : ''}`)

let fixed = null
if (FIX && stale.length) {
  phase('Fix')
  fixed = await ask(
    `Update the docs so these verified-stale claims match the code; each claim names its file and section. Keep the terse present-tense style and one sentence per line, remove obsolete statements rather than adding history, and change nothing else. ` +
      `Then run \`npm test\`. Return one line per edit.\n\n${stale.map(c => `- [${c.section}] "${c.quote}"\n  reality: ${c.correction} (${c.evidence})`).join('\n')}`,
    { label: 'fix', phase: 'Fix' },
  )
}

return { sectionsChecked: checked, claimedStale: results.filter(Boolean).flat().length, stale, unverified, fixed }
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object') result.lesson = await retro(result)
return result
