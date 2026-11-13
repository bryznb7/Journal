export const meta = {
  name: 'daybook-retro',
  description: 'Consolidate .claude/workflow-lessons.md, then propose (never apply) evidence-backed edits to the daybook-* workflow scripts, each checked by a skeptic',
  whenToUse: 'Every ~10 workflow runs, or when lessons pile up. No args. Review the returned proposals and ask Claude to apply the ones you accept.',
  phases: [
    { title: 'Consolidate', detail: 'merge, prune and rank lessons; edits only the lessons file' },
    { title: 'Propose', detail: 'one agent per workflow with strong lessons, exact old/new text' },
    { title: 'Verify', detail: 'skeptic per proposal: applies cleanly, fixes the evidence, breaks nothing' },
  ],
}

const LESSONS = '.claude/workflow-lessons.md'

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  consolidate: { model: 'sonnet', effort: 'medium' },
  propose: { model: 'opus', effort: 'high' },
  verify: { model: 'opus', effort: 'high' },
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

const result = await (async () => {
const GROUPS_SCHEMA = {
  type: 'object',
  properties: {
    workflows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'e.g. daybook-review' },
          lessons: { type: 'array', items: { type: 'string', description: 'lesson line with its evidence' } },
          strength: { type: 'string', enum: ['strong', 'weak'], description: 'strong = same problem seen in 2+ runs, or one run with a clear costly failure' },
        },
        required: ['name', 'lessons', 'strength'],
      },
    },
    changes: { type: 'string', description: 'what consolidation changed in the lessons file' },
  },
  required: ['workflows', 'changes'],
}

const PROPOSALS_SCHEMA = {
  type: 'object',
  properties: {
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          lesson: { type: 'string' },
          oldText: { type: 'string', description: 'exact text currently in the file, unique' },
          newText: { type: 'string' },
          why: { type: 'string', description: 'how this prevents the problem in the evidence' },
        },
        required: ['file', 'lesson', 'oldText', 'newText', 'why'],
      },
    },
  },
  required: ['proposals'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: { refuted: { type: 'boolean' }, reason: { type: 'string' } },
  required: ['refuted', 'reason'],
}

phase('Consolidate')
const groups = await plain(
  `Consolidate ${LESSONS} (if it does not exist, return an empty workflows list). Use \`git log -p --follow ${LESSONS}\` to see how lessons evolved. ` +
    `Merge duplicates (combine their evidence), delete lessons later runs contradicted, keep at most 40 lesson lines. Edit only ${LESSONS}. ` +
    `Then group the remaining lessons by workflow tag and rate each group's strength.`,
  { label: 'consolidate', phase: 'Consolidate', schema: GROUPS_SCHEMA },
)
if (!groups) throw new Error('consolidation failed')
log(groups.changes)
const strong = groups.workflows.filter(w => w.strength === 'strong')
if (!strong.length) return { consolidated: groups.changes, proposals: [], note: 'no strong lessons yet; keep running workflows' }
log(`proposing changes for: ${strong.map(w => w.name).join(', ')}`)

const results = await pipeline(
  strong,
  w => plain(
    `Propose edits to .claude/workflows/${w.name}.js so future runs stop hitting these lessons:\n${w.lessons.map(l => `- ${l}`).join('\n')}\n\n` +
      `Read the script first. Prefer sharpening an existing prompt, schema description or loop limit over adding agents or phases. ` +
      `Each proposal must be an exact, unique oldText from the file and its replacement. Plain JavaScript only (no TypeScript); meta must stay a pure literal. ` +
      `Propose nothing for a lesson that a prompt change cannot fix (e.g. missing infrastructure) — say so in why instead. Do not edit files.`,
    { label: `propose:${w.name}`, phase: 'Propose', schema: PROPOSALS_SCHEMA },
  ),
  r => parallel((r ? r.proposals : []).map(p => () =>
    plain(
      `Try to REFUTE this proposed workflow edit. Refuted if: oldText is not found exactly once in ${p.file}; the result would be invalid JavaScript or break the script's control flow or schemas; ` +
        `or it would not plausibly prevent the problem in the lesson. Default refuted=true if uncertain. Do not edit files.\n\n` +
        `Lesson: ${p.lesson}\nWhy: ${p.why}\n--- oldText\n${p.oldText}\n--- newText\n${p.newText}`,
      { label: `verify:${p.file.split('/').pop()}`, phase: 'Verify', schema: VERDICT_SCHEMA },
    ).then(v => v && !v.refuted ? p : null))),
)

const proposals = results.filter(Boolean).flat().filter(Boolean)
log(`${proposals.length} proposal(s) survived review`)
return { consolidated: groups.changes, proposals, next: 'Nothing was applied. Ask Claude to apply the proposals you accept, then run the smoke check.' }
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
return result
