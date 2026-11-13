export const meta = {
  name: 'daybook-contract-sync',
  description: 'Discover every Daybook API route, compare Go JSON shapes with apps/web types and callers per route group, verify each mismatch, optionally fix',
  whenToUse: 'After API or web type changes, or periodically. args: {fix?: boolean}',
  phases: [
    { title: 'Discover', detail: 'list routes grouped by Go source file' },
    { title: 'Compare', detail: 'one agent per route group' },
    { title: 'Verify', detail: 'skeptic per mismatch' },
    { title: 'Fix', detail: 'only when args.fix' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-contract-sync'
// Nested verify/review runs skip their own retro too when the caller (e.g. the daybook-company CEO) owns the lessons file.
const nestedRetro = args && args.retro === false ? { retro: false } : {}

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  discover: { model: 'haiku', effort: 'low' },
  compare: { model: 'sonnet', effort: 'medium' },
  verify: { model: 'opus', effort: 'high' },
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

const ROUTES_SCHEMA = {
  type: 'object',
  properties: {
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          goFile: { type: 'string' },
          routes: { type: 'array', items: { type: 'string', description: 'e.g. "PUT /api/settings"' } },
          webFiles: { type: 'array', items: { type: 'string', description: 'apps/web files that call or type these routes' } },
        },
        required: ['goFile', 'routes', 'webFiles'],
      },
    },
  },
  required: ['groups'],
}

const MISMATCH_SCHEMA = {
  type: 'object',
  properties: {
    mismatches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          route: { type: 'string' },
          goSide: { type: 'string', description: 'file:line and the JSON the API actually sends/accepts' },
          webSide: { type: 'string', description: 'file:line and what the web code expects/sends' },
          impact: { type: 'string', description: 'what breaks for the user' },
        },
        required: ['route', 'goSide', 'webSide', 'impact'],
      },
    },
  },
  required: ['mismatches'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: { refuted: { type: 'boolean' }, reason: { type: 'string' } },
  required: ['refuted', 'reason'],
}

phase('Discover')
const found = await ask(
  `List every HTTP route of the Daybook Go API: apps/api/internal/httpapi/handler.go and *_routes.go, plus account routes in apps/api/internal/auth. ` +
    `Group them by the Go file that implements them, and for each group list the apps/web files (lib/api.ts, lib/types.ts, lib/*.ts, features/, app/) that call or type them. Do not edit files.`,
  { label: 'discover', phase: 'Discover', schema: ROUTES_SCHEMA },
)
if (!found || !found.groups.length) throw new Error('route discovery failed')
log(`${found.groups.length} route group(s), ${found.groups.reduce((n, g) => n + g.routes.length, 0)} routes`)

const results = await pipeline(
  found.groups,
  g => ask(
    `Compare the API contract for these Daybook routes, Go vs web.\nGo: ${g.goFile}\nRoutes: ${g.routes.join(', ')}\nWeb: ${g.webFiles.join(', ')}\n\n` +
      `For each route, derive the exact JSON the Go handler decodes and encodes (struct json tags, omitempty, null vs missing, time/date formats, status codes, error body) ` +
      `and compare with the TypeScript types and the fetch calls. Report only mismatches that can break at runtime or mislead callers. Do not edit files.`,
    { label: `compare:${g.goFile.split('/').pop()}`, phase: 'Compare', schema: MISMATCH_SCHEMA },
  ),
  (r, g) => parallel((r ? r.mismatches : []).map(m => () =>
    // Any failure to get a verdict (agent cap, dead agent) counts as no verdict, so the mismatch stays listed.
    Promise.resolve().then(() => ask(
      `Try to REFUTE this claimed Go/web API contract mismatch in Daybook. Read both sides. Refuted if the shapes actually agree at runtime or the field is never used. Default refuted=true if uncertain.\n\n` +
        `Route: ${m.route}\nGo: ${m.goSide}\nWeb: ${m.webSide}\nImpact: ${m.impact}`,
      { label: `verify:${m.route}`, phase: 'Verify', schema: VERDICT_SCHEMA },
    )).catch(() => null).then(v => !v ? { ...m, goFile: g.goFile, unverified: true } : !v.refuted ? { ...m, goFile: g.goFile } : null))),
)
const kept = results.filter(Boolean).flat().filter(Boolean)
const confirmed = kept.filter(m => !m.unverified)
// A verifier that never ran (agent cap or a dead agent) leaves its mismatch unverified, never silently dropped.
const unverified = kept.filter(m => m.unverified).map(({ unverified: _, ...m }) => m)
log(`${confirmed.length} confirmed mismatch(es)`)

let verify = null
if (FIX && confirmed.length) {
  phase('Fix')
  await ask(
    `Fix these verified Go/web API contract mismatches in Daybook. Decide per case which side is wrong (the Go API and backups are the source of truth unless the web behavior is clearly intended). ` +
      `Add or update a test on the side you change. Do not commit.\n\n${confirmed.map(m => `- ${m.route}\n  go: ${m.goSide}\n  web: ${m.webSide}`).join('\n')}`,
    { label: 'fix', phase: 'Fix' },
  )
  verify = counted(await workflow({ scriptPath: '.claude/workflows/daybook-verify.js' }, { fix: true, build: true, ...nestedRetro, ...nestedCap() }))
}

return { groups: found.groups.length, raised: results.filter(Boolean).flat().length, confirmed, unverified, verify }
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object') result.lesson = await retro(result)
return result
