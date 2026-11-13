export const meta = {
  name: 'daybook-security',
  description: 'Security review of a Daybook diff or the whole repo by area; read-only Explore finders, every candidate voted on by 3 lenses (exploitable, reach, mitigated). Report only, never edits',
  whenToUse: 'A security check of a branch before merge, or a periodic security audit. args: {range?: "main...fix/x" (diff mode; omit to sweep every area), areas?: ["auth","tenant","http","web","deploy","scripts"], maxAgents?, retro?}',
  phases: [
    { title: 'Scope', detail: 'diff mode only: list the changed files and rate the diff' },
    { title: 'Find', detail: 'one read-only finder per area, every security lens' },
    { title: 'Vote', detail: 'three skeptic lenses per candidate; kept on 2 of 3' },
    { title: 'Retro', detail: 'record evidence-backed lessons in .claude/workflow-lessons.md (skip with args.retro=false)' },
  ],
}

// The runtime reads meta as metadata only; it is not a variable inside the script.
const WORKFLOW = 'daybook-security'

// Every agent gets an explicit model and effort from TIERS (longest label prefix wins), so runs never depend on the session's /model or /effort.
const TIERS = {
  scope: { model: 'haiku', effort: 'low' },
  'find:easy': { model: 'sonnet', effort: 'medium' },
  'find:medium': { model: 'sonnet', effort: 'high' },
  'find:medium:auth': { model: 'opus', effort: 'medium' },
  'find:medium:tenant': { model: 'opus', effort: 'medium' },
  'find:hard': { model: 'opus', effort: 'medium' },
  'find:hard:auth': { model: 'opus', effort: 'high' },
  'find:hard:tenant': { model: 'opus', effort: 'high' },
  'vote:critical': { model: 'opus', effort: 'high' },
  'vote:high': { model: 'opus', effort: 'high' },
  'vote:medium': { model: 'sonnet', effort: 'medium' },
  'vote:low': { model: 'sonnet', effort: 'medium' },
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
const RANGE = args && typeof args.range === 'string' && args.range.trim() ? args.range.trim() : null
const ONLY = args && Array.isArray(args.areas) ? args.areas : null

// Fixed areas, so a sweep always covers the same ground and a diff maps to areas in plain code. Anything else is `other`.
const INTERNAL = ['daily', 'reminder', 'settings', 'thoughts', 'wishlist', 'backup', 'readmodels', 'push'].map(p => `apps/api/internal/${p}`)
const AREAS = [
  { name: 'auth', difficulty: 'hard', paths: ['apps/api/internal/auth'], focus: 'sessions, tokens, password and email flows, rate limits, the sign-up allowlist, origin checks' },
  { name: 'tenant', difficulty: 'hard', paths: ['apps/api/internal/postgres', 'apps/api/db'], focus: 'every query scoped by user id, cross-user reads or writes, backup/restore isolation, migrations' },
  { name: 'http', difficulty: 'medium', paths: ['apps/api/internal/httpapi', 'apps/api/internal/config', 'apps/api/cmd', ...INTERNAL], focus: 'input validation in the parsers, error messages that leak internals, security headers, request size limits' },
  { name: 'web', difficulty: 'medium', paths: ['apps/web'], focus: 'XSS, CSRF, where tokens and keys are stored, the service worker cache, open redirects' },
  { name: 'deploy', difficulty: 'easy', paths: ['deploy'], focus: 'Caddy TLS and headers, published ports, compose secrets handling, .env.example defaults' },
  { name: 'scripts', difficulty: 'easy', paths: ['scripts'], focus: 'backup handling and permissions, secrets or personal data printed to output' },
]
const OTHER = { name: 'other', difficulty: 'easy', paths: [], focus: 'anything security-relevant outside the app code' }

const LENSES = 'authentication and sessions; tenant isolation (one user reaching another user\'s data); injection and input validation; secrets and configuration; web client (XSS, CSRF, headers); dependencies (known-vulnerable versions in go.mod or package.json; read only, no installs, no network).'
const RULES = 'Report only: never edit, create or delete any file, and never commit. Never read deploy/.env, .auth/, any *.env file or other secret files. Never run a network command against production or any remote host. Never install packages.'

const SCOPE_SCHEMA = {
  type: 'object',
  properties: {
    files: { type: 'array', items: { type: 'string' }, description: 'repo-relative paths changed in the range' },
    difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'], description: 'hard = touches auth, tenant-scoped storage, migrations or backup/restore; easy = docs, styles, config only; medium = other logic' },
  },
  required: ['files', 'difficulty'],
}
const CANDIDATES_SCHEMA = {
  type: 'object',
  properties: {
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          line: { type: 'number' },
          title: { type: 'string' },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          attack: { type: 'string', description: 'who does what, from where, and what they gain' },
          evidence: { type: 'string', description: 'the code that makes it possible' },
          fix: { type: 'string', description: 'the fix in words; never applied' },
        },
        required: ['file', 'line', 'title', 'severity', 'attack', 'evidence', 'fix'],
      },
    },
  },
  required: ['candidates'],
}
const VERDICT_SCHEMA = {
  type: 'object',
  properties: { real: { type: 'boolean' }, severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] }, reason: { type: 'string' } },
  required: ['real', 'severity', 'reason'],
}
const VOTES = [
  ['exploitable', 'Is there a concrete attack path from outside (an anonymous visitor, or another signed-in user)? real=true only if you can describe the exact requests or inputs.'],
  ['reach', 'Does it reach another user\'s data, a secret, or the ability to act as someone else? real=true only if it does.'],
  ['mitigated', 'Look for what already blocks it elsewhere (middleware, query scoping, validation, headers, Caddy config). real=true only if nothing does.'],
]

const inArea = (f, a) => a.paths.some(p => f === p || f.startsWith(`${p}/`))
let areas = AREAS.filter(a => !ONLY || ONLY.includes(a.name))
let changed = null
if (RANGE) {
  phase('Scope')
  const scope = await ask(
    `List the files changed in the git range ${RANGE} (git diff --name-only ${RANGE}) and rate the diff. Do not edit files.`,
    { label: 'scope', phase: 'Scope', schema: SCOPE_SCHEMA },
  )
  if (!scope) throw new Error('scope failed')
  changed = scope.files.map(f => f.replace(/\\/g, '/'))
  // Empty discovery stops the run rather than reporting an all-clear.
  if (!changed.length) throw new Error(`no changed files in ${RANGE}`)
  const touched = areas.filter(a => changed.some(f => inArea(f, a))).map(a => ({ ...a, difficulty: scope.difficulty }))
  // Files in no area (go.mod, Dockerfiles, root package.json, docs) still get a finder, so a dependency bump is never skipped.
  const rest = changed.filter(f => !AREAS.some(a => inArea(f, a)))
  const other = rest.length && !ONLY ? [{ ...OTHER, difficulty: scope.difficulty, paths: rest }] : []
  areas = [...touched, ...other]
  if (!areas.length) {
    log(`no requested area (${ONLY.join(', ')}) is touched by ${RANGE}`)
    return { mode: 'diff', areas: [], findings: [], unverified: [], missedAreas: [], skipped: 'no requested area is touched by the range' }
  }
}
log(`${RANGE ? `diff ${RANGE}` : 'sweep'}: ${areas.map(a => a.name).join(', ')}`)

phase('Find')
const results = await parallel(areas.map(a => () => ask(
  `Security review of Daybook, a self-hosted multi-user journal (Go API, Next.js web, PostgreSQL). Area: ${a.name}. Focus: ${a.focus}.\n` +
    (changed ? `Review the change in ${RANGE} to these files, and the code they touch:\n${changed.filter(f => inArea(f, a)).join('\n')}\n` : `Paths: ${a.paths.join(', ')}\n`) +
    `Apply every lens: ${LENSES}\nReport real, exploitable weaknesses with a concrete attack, not style or hardening wishes. An empty list is fine.\n${RULES}`,
  { label: `find:${a.difficulty}:${a.name}`, phase: 'Find', schema: CANDIDATES_SCHEMA, agentType: 'Explore' },
)))
// A finder that died or was capped leaves its area unreviewed: say so, never report it as clean.
const missedAreas = areas.filter((a, i) => !results[i]).map(a => a.name)
if (missedAreas.length) log(`not reviewed (finder failed or capped): ${missedAreas.join(', ')}`)
const found = results.filter(Boolean).flatMap(r => r.candidates)

// Fuzzy key: same file, lines within the same 10-line bucket count as the same finding; the most severe one is kept.
const order = ['critical', 'high', 'medium', 'low']
const rank = s => (order.includes(s) ? order.indexOf(s) : order.length)
const key = c => `${c.file.replace(/\\/g, '/')}:${Math.floor(c.line / 10)}`
const byKey = new Map()
for (const c of found) { const k = key(c), seen = byKey.get(k); if (!seen || rank(c.severity) < rank(seen.severity)) byKey.set(k, c) }
const unique = [...byKey.values()]
log(`${unique.length} candidate(s)`)

phase('Vote')
const findings = [], unverified = []
await parallel(unique.map(c => async () => {
  const sev = order.includes(c.severity) ? c.severity : 'medium'
  const vs = await parallel(VOTES.map(([lens, how]) => () => ask(
    `Skeptic vote on a candidate Daybook security finding, through the ${lens} lens. ${how}\nDefault real=false if you cannot show it.\n\n` +
      `${c.file}:${c.line} ${c.title} (${sev})\nAttack: ${c.attack}\nEvidence: ${c.evidence}\n${RULES}`,
    { label: `vote:${sev}:${lens}:${c.file.split('/').pop()}:${c.line}`, phase: 'Vote', schema: VERDICT_SCHEMA, agentType: 'Explore' },
  )))
  if (vs.some(v => !v)) { unverified.push(c); return }
  const yes = vs.filter(v => v.real)
  if (yes.length < 2) return
  const severity = yes.map(v => v.severity).sort((p, q) => order.indexOf(p) - order.indexOf(q))[0] || sev
  findings.push({ ...c, severity, votes: Object.fromEntries(VOTES.map(([lens], i) => [lens, vs[i].real])) })
}))

if (agentsSkipped) log(`agent cap reached: ${unverified.length} candidate(s) not fully voted on; the review is incomplete`)
return { mode: RANGE ? 'diff' : 'sweep', areas: areas.map(a => a.name), findings: findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)), unverified, missedAreas }
})().catch(e => { if (agentsSkipped) return {}; throw e })
if (result && typeof result === 'object') { result.agentsUsed = agentsUsed; if (agentsSkipped) result.capped = { limit: MAX_AGENTS, used: agentsUsed, skipped: agentsSkipped, stoppedAt } }
if (!(args && args.retro === false) && !agentsSkipped && result && typeof result === 'object') result.lesson = await retro(result)
return result
