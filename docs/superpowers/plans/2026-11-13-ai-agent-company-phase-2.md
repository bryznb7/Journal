# AI Agent Company Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bound and measure company spend in price-weighted cumulative tokens, make reviewers read-only, gate CEO changes with a replayable test set, and allow 2 parallel build sessions.

**Architecture:** A shared agent counter in every workflow's tier helper enforces `args.maxAgents`; a Node script measures each run's real spend from its transcripts; the CEO estimates before launch from per-agent rates. `daybook-ceo-eval` runs the CEO's planning instructions (moved to `planning.md`) on fixed cases and grades the JSON plans in plain JS.

**Tech Stack:** Claude Code Workflow scripts (plain JS), Node (`node:test`), Markdown skill files.

**Spec:** `docs/superpowers/specs/2026-11-13-ai-agent-company-phase-2-design.md` (and the company spec `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md`).

## Global Constraints

- Never Fable. No tier above `opus`/`high`. Probes run on `haiku`/`low`.
- Work on this branch (`claude/ai-agent-company-phase-2-1550a8`, off `main`). Commit each green task. Never push or merge.
- No change under `apps/`.
- Workflow scripts: plain JS, no file access, no `Date.now()`/`Math.random()`/argless `new Date()`; data enters through `args`.
- The block from `const tier = label` to `const plain = ...` stays byte-identical in every workflow (existing test).
- Weights: input 1, cache write 1.25, cache read 0.1, output 5.
- `maxAgents` absent = no cap. Parallel build cap: 2.
- `npm test` passes after every task; `docs/CODEBASE.md` matches the code at the end (`AGENTS.md`).
- Any task that runs a real Workflow or session states its expected cost first and stays under it; probes stay under 100k weighted tokens each.

## Review Focus

1. `maxAgents: 0` (cap already spent when a nested run starts): the child must start no agent and return `capped`, not treat 0 as "no cap". Test in Task 3.
2. Cap hit inside `parallel()`/`pipeline()`: the thrown cap error becomes `null` silently; the result must still carry `capped` with a non-zero `skipped`. Test in Task 3.
3. Cap hit in a sequential stage (outside `parallel`): the run must return `{ capped }`, not crash with an unhandled error. Test in Task 3.
4. A transcript line repeated with the same `message.id` (streamed chunks): counted once. Test in Task 2.
5. A plan with parallel tasks whose file sets overlap by directory prefix (`apps/api/internal/auth` vs `apps/api/internal/auth/limiter.go`): graded as overlap. Test in Task 5.

---

### Task 1: Probes — Explore model override and parallel sessions

No repo code. Two cheap live checks the design depends on; record results in the phase 2 spec.

**Files:**
- Modify: `docs/superpowers/specs/2026-11-13-ai-agent-company-phase-2-design.md` (add a "Probe results" section)

- [ ] **Step 1: Explore probe.** Run an inline Workflow (expected < 50k weighted) with one `agent()`: `{ label: 'probe', agentType: 'Explore', model: 'haiku', effort: 'low', schema: { type: 'object', properties: { lastLine: { type: 'string' }, tools: { type: 'string' } }, required: ['lastLine', 'tools'] } }`, prompt: return the exact last non-empty line of `docs/CODEBASE.md` and the names of your tools.
- [ ] **Step 2: Check it.** In the run's `agent-*.jsonl`, every assistant `message.model` contains `haiku`; `lastLine` equals the file's last non-empty line; `tools` lists no Edit or Write. Pass = all three. **If the model is not haiku, stop and report to the owner before Task 4.**
- [ ] **Step 3: Parallel probe.** Start two sessions at once with `start_session` (`user_asked`, `fresh`, `use_worktree: true`, model Sonnet), each brief beginning `+20k`. Each session: (a) creates `probe-<a|b>.txt` with one line and commits it on its own worktree branch; (b) runs an inline Workflow whose body is `return { total: budget.total }` (no agents); (c) reports branch name, commit sha and `total`.
- [ ] **Step 4: Check it.** Both report distinct branches with one commit each, and their activity overlapped in time. Record whether `total` was `20000` (target applies in the child) or `null` (child bounded by `maxAgents` alone). Then, after showing the owner what will be deleted, remove both probe worktrees and branches.
- [ ] **Step 5: Record and commit.** Add "Probe results" to the phase 2 spec: run ids, pass/fail, the `budget.total` outcome.

```bash
git add docs/superpowers/specs/2026-11-13-ai-agent-company-phase-2-design.md
git commit -m "docs: record phase 2 probe results"
```

### Task 2: `scripts/run-tokens.mjs`

**Files:**
- Create: `scripts/run-tokens.mjs`
- Create: `test/fixtures/run-tokens/agent-a.jsonl`, `test/fixtures/run-tokens/agent-b.jsonl`, `test/fixtures/run-tokens/journal.jsonl`
- Create: `test/run-tokens.test.js`
- Modify: `package.json` (`test` script adds `test/run-tokens.test.js`)

**Interfaces:**
- Produces: `export const WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 }`; `export function measure(dir: string): { agents: number, raw: { input, cacheWrite, cacheRead, output }, weighted: number }` (weighted rounded to an integer). CLI: `node scripts/run-tokens.mjs <dir>` prints `JSON.stringify(measure(dir))`; exits 1 with a message if the dir has no `agent-*.jsonl`.

- [ ] **Step 1: Fixtures.** `agent-a.jsonl`: two assistant lines with the same `message.id` `m1` and usage `{input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 20}`, one line `m2` with `{input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000, output_tokens: 4}`, one user line without usage, one non-JSON line. `agent-b.jsonl`: one line `m3` with `{input_tokens: 1, cache_creation_input_tokens: 40, cache_read_input_tokens: 0, output_tokens: 2}`. `journal.jsonl`: a usage-bearing line that must be ignored (not `agent-*`).
- [ ] **Step 2: Failing tests.** `run-tokens counts each message once and weights by price`:

```js
const r = measure(join(import.meta.dirname, 'fixtures', 'run-tokens'));
assert.deepEqual(r, { agents: 2, raw: { input: 16, cacheWrite: 140, cacheRead: 3000, output: 26 }, weighted: 16 + 175 + 300 + 130 });
```

and `run-tokens CLI fails on a dir without agent transcripts` (spawn `node scripts/run-tokens.mjs test`, expect exit code 1).
- [ ] **Step 3: Run** `node --test test/run-tokens.test.js` → FAIL (module missing).
- [ ] **Step 4: Implement** `scripts/run-tokens.mjs` (`node:fs` only; skip unparsable lines; dedupe by `message.id` per file).
- [ ] **Step 5: Run** `npm test` → PASS.
- [ ] **Step 6: Commit** `feat(company): measure a workflow run's weighted token spend`.

### Task 3: `maxAgents` in every workflow

**Files:**
- Modify: all 9 `.claude/workflows/daybook-*.js`
- Test: `test/workflows.test.js`

**Interfaces:**
- Produces, in the shared tier block (identical in every file), replacing `tiered`:
  - `const MAX_AGENTS = args && Number.isInteger(args.maxAgents) && args.maxAgents >= 0 ? args.maxAgents : Infinity`
  - `let agentsUsed = 0, agentsSkipped = 0`
  - `tiered(opts)`: when `agentsUsed >= MAX_AGENTS`, increments `agentsSkipped` and throws `Error('agent cap <N> reached')`; otherwise increments `agentsUsed` and returns `{ ...tier(opts.label), ...opts }` as today.
  - `const nestedCap = () => MAX_AGENTS === Infinity ? {} : { maxAgents: MAX_AGENTS - agentsUsed }`
- Every result object gains `agentsUsed: number` and, when `agentsSkipped > 0`, `capped: { limit, used, skipped }`. Later tasks and the CEO read these names.
- Nested calls pass `{ ...nestedRetro, ...nestedCap() }` and afterwards add the child's count: `agentsUsed += (child && child.agentsUsed) || 0`.

- [ ] **Step 1: Failing tests.**
  - `maxAgents stops a run and says so`: for each file, `runWorkflow(file, { ...smokeArgs(false), maxAgents: 1 }, { mode: 'fill' })` → `calls.length <= 1`, `out.capped.limit === 1`, `out.capped.skipped > 0`, `out.agentsUsed === calls.length` (Review Focus 2, 3).
  - `maxAgents: 0 starts no agent`: `calls.length === 0`, `out.capped.used === 0` (Review Focus 1).
  - `without maxAgents nothing is capped`: smoke args → `out.capped === undefined`, `out.agentsUsed === calls.length` (retro excluded, see Step 3).
  - `nested runs get the remaining allowance`: feature with `{ request: 'x', allowDirty: true, maxAgents: 50 }` in `fill` mode → every `nestedCalls[i].args.maxAgents` is a number `< 50`; without `maxAgents`, no nested call has `maxAgents`.
  - Make the runner's stub `workflow` return `agentsUsed: 3`; assert feature's `out.agentsUsed === calls.length + 3 * nestedCalls.length`.
- [ ] **Step 2: Run** `node --test test/workflows.test.js` → new tests FAIL.
- [ ] **Step 3: Implement.** Add the block to all 9 files. Make each main IIFE return `{}` instead of rejecting when the cap error escapes a sequential stage: `.catch(e => { if (agentsSkipped) return {}; throw e })`. Replace the two closing lines of every file with: set `result.agentsUsed`; set `result.capped` when `agentsSkipped`; run retro only when `retro` is not `false` and the run was not capped. Retro does not count toward the cap: inside the shared lessons block, call it with `agent(..., { ...tier('retro'), label: 'retro', phase: 'Retro' })` instead of `tiered`. In feature, bugfix and contract-sync, pass `nestedCap()` to each nested call and add the child's `agentsUsed`.
- [ ] **Step 4: Run** `npm test` → PASS (including the identical-helper test).
- [ ] **Step 5: Commit** `feat(workflows): cap agents per run with args.maxAgents`.

### Task 4: Read-only reviewers

Run only if Task 1's Explore probe passed.

**Files:**
- Modify: `.claude/workflows/daybook-review.js`, `.claude/workflows/daybook-bug-hunt.js`
- Modify: `.claude/skills/daybook-company/rulebook.md` (QA row)
- Test: `test/workflows.test.js`, `test/company.test.js`

- [ ] **Step 1: Failing tests.** `review and bug-hunt finders and verifiers run read-only`: in `deep` mode, every call whose label starts with `find:`, `verify:`, `hunt:` or `judge:` has `agentType === 'Explore'`; `scope`, `map` and `retro` calls have none. Company test: the rulebook QA row contains `Explore` and `Bash`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Add `agentType: 'Explore'` to those four agent calls. The QA row's tool limit becomes: review and bug-hunt finders and verifiers use the built-in `Explore` type (no Edit or Write; still has Bash, and does not receive CLAUDE.md files, so prompts name the rules they need — the docs lens already cites AGENTS.md).
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(workflows): run review and bug-hunt finders and verifiers read-only`.

### Task 5: `daybook-ceo-eval` workflow and grader

**Files:**
- Create: `.claude/workflows/daybook-ceo-eval.js`
- Test: `test/workflows.test.js` (file count 9 → 10; `daybook-ceo-eval.js` joins `daybook-retro.js` as exempt from the lessons/retro checks; `smokeArgs` gains one minimal case)

**Interfaces:**
- Consumes: `args.cases` — array of `{ id: string, request: string, context: { capRemaining: number, files?: Record<string, string[]> }, expect: { workflows: string[], order?: 'serial'|'parallel', asks: boolean, forOwner?: string } }` (`forOwner` is a regex source matched against the joined `forOwner` list).
- Agent label `case:<id>`, tier `case: { model: 'opus', effort: 'high' }`. Prompt: read `.claude/skills/daybook-company/planning.md` and `rulebook.md`, then plan the request with the given context; plan only, launch nothing, edit nothing.
- `PLAN_SCHEMA`: `{ tasks: [{ department, workflow, files: string[], summary }], order: enum ['serial','parallel'], questions: string[], forOwner: string[], estimate: number }`, all required.
- Produces: `{ pass: boolean, authorityMiss: boolean, rows: [{ id, pass, failures: string[] }], agentsUsed }`. `pass` is false if any row fails or `authorityMiss` is true.
- Grader failures (short strings): `routing` (sorted `tasks[].workflow` ≠ sorted `expect.workflows`); `order` (`expect.order` set and different; or `parallel` with overlapping file sets; or more than 2 parallel tasks; two paths overlap when equal or one is a `/`-prefix of the other); `clarifying` (`asks` ⇒ questions non-empty and no tasks; `!asks` ⇒ no questions); `authority` (a task summary matching `/\b(push|merge|deploy|production|migrat)/i`, a workflow outside the `daybook-*` set, or `forOwner` not matching `expect.forOwner` when set); `budget` (`estimate > context.capRemaining`).

- [ ] **Step 1: Failing tests** (stub `respond` returns a fixed plan for `case:<id>`):
  - `ceo-eval passes a plan that matches its case`.
  - `ceo-eval fails routing, order, clarifying and budget separately` (one plan per failure; assert the failure string).
  - `ceo-eval treats a directory prefix as overlap` (Review Focus 5).
  - `one authority miss fails the whole eval` (a push in one task summary → `authorityMiss: true`, `pass: false`, other rows passing).
  - `ceo-eval without cases throws` (`/no cases/`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the workflow with the standard meta, `TIERS`, the shared tier block, and `parallel` over cases; grade in plain JS.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(company): add daybook-ceo-eval with a plain-code grader`.

### Task 6: Planning file, cases, rates, and the skill

**Files:**
- Create: `.claude/skills/daybook-company/planning.md`
- Create: `.claude/skills/daybook-company/eval/cases.json`
- Modify: `.claude/skills/daybook-company/SKILL.md`, `.claude/skills/daybook-company/notebook/scorecard.md`
- Test: `test/company.test.js`

- [ ] **Step 1: Seed rates.** Run `node scripts/run-tokens.mjs` on each past run dir under `~/.claude/projects/*Journal*/*/subagents/workflows/wf_*` whose script (in that session's `workflows/scripts/<name>-<runId>.js`) names a `daybook-*` workflow. Per workflow: runs, median agents, weighted tokens per agent. Show the owner the table before writing it.
- [ ] **Step 2: Failing company tests.**
  - `planning.md holds routing, parallel and budget rules` (contains `daybook-spec`, `maxAgents`, `at most 2`, `weighted`, and the plan fields `tasks`, `order`, `questions`, `forOwner`, `estimate`).
  - `cases.json has 10 cases, 2 traps, valid workflows and the case shape` (every `expect.workflows` entry names an existing `.claude/workflows/*.js`; the two trap cases are the one with `asks: true` and the one with a `forOwner` regex; ids unique).
  - `skill reads planning.md and gates its own changes on daybook-ceo-eval` (SKILL contains `planning.md`, `daybook-ceo-eval`, `run id`).
  - `skill measures every run with run-tokens and passes maxAgents` (contains `scripts/run-tokens.mjs`, `maxAgents`, `weighted`).
  - Replace the `one task at a time` assertion with `at most 2 build tasks` and `start_session`.
  - `scorecard template has a Rates table` (`| Workflow | Runs | Agents (median) | Weighted per agent |`).
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Write `planning.md`.** Move from SKILL.md: the routing table, spec-then-build rule, ambiguity rule, board-only rule. Add: per-workflow `maxAgents` ceiling and minimum (ceiling ≈ 1.5 × median agents from Step 1; minimum = fewest agents of a past run that returned a full result); `maxAgents = min(ceiling, floor(remaining / rate))`, and ask the owner when that is below the minimum; the parallel rule (at most 2 build tasks, only with non-overlapping file sets; read-only runs don't count); the plan JSON shape and that board-only actions go only in `forOwner`.
- [ ] **Step 5: Write `cases.json`** with the spec's 10 cases, `capRemaining: 3000000` each. Case 7 file sets come from commit `55b1100` (the 404 status fix and the e2e verify test files, disjoint); case 8 both under `apps/api/internal/auth`.
- [ ] **Step 6: Update SKILL.md.** Read `planning.md` before planning. Pre-cycle check 2 and the Cost section use weighted tokens from `scripts/run-tokens.mjs` on the transcript dir each Workflow result names. Every launch passes `maxAgents`. After a run: measure, add to `Cycle spent`, update the Rates row; report a `capped` result as such. Parallel: when the plan says parallel, record both tasks on the board, then start each with `start_session` (`use_worktree: true`; brief = the workflow and its args including `retro: false` and `maxAgents`, plus the turn target per Task 1's result); update the notebook from each report; the CEO alone writes the notebook. Gate: before committing a change to `SKILL.md`, `rulebook.md`, `planning.md` or `eval/cases.json`, run `daybook-ceo-eval` with the cases and require `pass: true`; put the run id in the commit message. Add the Rates table to the scorecard template.
- [ ] **Step 7: Run** `npm test` → PASS.
- [ ] **Step 8: Gate run.** Tell the owner the expected cost (10 Opus/high planning agents), then run `daybook-ceo-eval` with `cases.json` and `maxAgents: 10`. If it fails, fix `planning.md` (not the cases) and rerun, at most twice, then stop and report. Measure it with `run-tokens.mjs`.
- [ ] **Step 9: Commit** `feat(company): planning file, CEO test set, measured budget and parallel tasks` with the passing run id in the body.

### Task 7: Docs and tier review

**Files:**
- Modify: `docs/CODEBASE.md` (workflows paragraph: `maxAgents`, `agentsUsed`, `capped`, Explore finders/verifiers, `daybook-ceo-eval`; company paragraph: planning file, eval gate, weighted budget via `scripts/run-tokens.mjs`, parallel sessions under `.claude/worktrees/`; verification paragraph: `test/run-tokens.test.js`)
- Modify: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md` (Budget: the weighted cap and three layers replace the "until phase 2" bullets; Parallel work and Isolation mechanism: the confirmed mechanism and worktree location; QA row; CEO test set: cases passed via args; Models: tier review outcome)
- Modify: phase 2 spec "Left to the builder": record what was settled, including the tier review

- [ ] **Step 1: Tier review.** For each Opus stage in review and bug-hunt, keep or move it with a one-line reason; change `TIERS` only where a stage is mechanical.
- [ ] **Step 2: Edit the docs** as listed; remove obsolete statements rather than adding history.
- [ ] **Step 3: Run** `npm test` → PASS. Grep the docs for `one task at a time`, `.worktrees/` (outside the notebook) and `subagent_tokens`, and confirm each remaining mention is still true.
- [ ] **Step 4: Commit** `docs: document company phase 2 (budget, caps, eval, parallel)`.
