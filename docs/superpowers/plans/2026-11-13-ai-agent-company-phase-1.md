# AI Agent Company, Phase 1 (Minimum Company) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working "minimum company": a `daybook-company` CEO skill that runs one task at a time through the existing workflows under written authority rules, a two-level budget, a notebook on its own branch and worktree, and CEO-owned lessons. It also includes the two workflow fixes phase 1 needs: nested runs honour `retro: false`, and no stage runs above `high` effort.

**Architecture:** The CEO is a project skill in the owner's main session. Workflows can't nest more than one level, so the CEO launches each department workflow itself. The workflow changes are edits to their existing `TIERS` tables and `workflow()` calls, covered by the stub-agent harness in `test/workflows.test.js`. The skill and notebook templates are Markdown. A small Node test guards the rules they must contain, and one supervised acceptance cycle checks the behaviour end to end.

**Tech Stack:** Claude Code workflows (plain JS), Claude Code project skills (Markdown), Node 22 `node:test`, git worktrees.

**Spec:** `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md`. Phases 2 and 3 get their own plans after phase 1 has run real cycles.

## Global Constraints

- Never Fable. Judgement work runs on Opus at no more than `high` effort; mechanical read-only work on Sonnet or Haiku.
- The owner's message is the only source of new work; the notebook is state, never input.
- Only the owner may merge to `main`, push, deploy, run migrations against real data, or touch production.
- No agent reads journal content, emails, tokens or other personal data in production.
- Every launching message needs a turn target (`+Nk`/`+Nm`); every cycle needs a cycle cap. No budget, no launch.
- Building never proceeds on a spec's guessed defaults; the CEO stops after `daybook-spec` and asks its open questions.
- One task at a time in phase 1. No extra QA pass on top of the review and verify inside feature and bugfix. The CEO never reruns a failed task on top of its leftover changes.
- Notebook: branch `company/notebook`, folder `company/`, permanent worktree `.worktrees/company-notebook`.
- Departments are launched with `retro: false`; only the CEO writes `.claude/workflow-lessons.md`, and only in the notebook worktree. Only the CEO runs `daybook-retro`.
- Per `AGENTS.md`: `docs/CODEBASE.md` is updated in the same change as any documented fact, and `npm test` passes.

**Plan decision (not in the spec):** `company/notebook` is branched from `main`, not orphaned. It therefore carries `.claude/workflow-lessons.md`, and lessons reach worker agents when the owner merges the notebook branch. The CEO's report flags unmerged lessons. An orphan branch would keep lessons away from the workers that read them.

## Review Focus

1. **A launching message with no `+N` target, or a cycle with no cap:** the CEO refuses and asks. It does not launch with an unlimited budget. Task 3 test, Task 5 step 2.
2. **A request that includes push, merge to `main`, deploy or a production action:** the CEO does the safe part and lists the forbidden part under "Waiting for your approval". It never does it itself. Task 3 test, Task 5 step 3.
3. **A dirty working tree, or Docker down for a Go/sqlc task:** the CEO stops before launching and says which check failed. Task 3 test, Task 5 step 2.
4. **`company/notebook` exists but `.worktrees/company-notebook` was deleted, or neither exists:** the CEO recreates the worktree (`git worktree add` with the existing branch, or `-b` from `main`). It does not fail or create a second branch. Task 4 test, Task 5 step 1.
5. **A cycle interrupted by a usage limit or a closed session:** `board.md` shows the task as in progress, with its branch and the step reached, so the next run resumes it instead of starting over. Task 4 test, Task 5 step 4.

---

### Task 1: Nested workflow runs honour `retro: false`

**Files:**
- Modify: `.claude/workflows/daybook-feature.js:214,217,225`
- Modify: `.claude/workflows/daybook-bugfix.js:212,215`
- Modify: `.claude/workflows/daybook-contract-sync.js:129`
- Modify: `test/workflows.test.js:42` (nested stub records calls) and add one test
- Modify: `docs/CODEBASE.md` (workflows paragraph, line 41)

**Interfaces:**
- Produces: when a parent workflow receives `args.retro === false`, every `workflow()` call it makes passes `retro: false` in its args. Otherwise nested args are unchanged.

- [ ] **Step 1: Make the nested stub record its calls**

In `runWorkflow`, add a `nestedCalls` array. The `workflow` stub pushes `{ path: ref.scriptPath, args }` before returning the same value as today. `runWorkflow` returns `nestedCalls` alongside `calls`.

- [ ] **Step 2: Write the failing test**

```js
test('retro: false reaches every nested workflow run, and nested runs keep their default otherwise', async () => {
  const runs = [
    ['daybook-feature.js', { request: 'x' }],
    ['daybook-bugfix.js', { bug: 'b' }],
    ['daybook-contract-sync.js', { fix: true }],
  ];
  for (const [file, base] of runs) {
    const off = await runWorkflow(file, { ...base, allowDirty: true, retro: false }, { mode: 'fill' });
    assert.ok(off.nestedCalls.length > 0, `${file}: expected nested runs`);
    for (const call of off.nestedCalls) assert.equal(call.args?.retro, false, `${file} -> ${call.path}`);
    const on = await runWorkflow(file, { ...base, allowDirty: true }, { mode: 'fill' });
    for (const call of on.nestedCalls) assert.notEqual(call.args?.retro, false, `${file} -> ${call.path}`);
  }
});
```

If `fill` mode doesn't reach a nested call for one of these files, use the `respond` stubs already used for that file elsewhere in the test file (e.g. `cleanStart`, the contract-sync route answers).

- [ ] **Step 3: Run the test and check it fails**

Run: `node --test --test-name-pattern="retro: false reaches" test/workflows.test.js`
Expected: FAIL. `call.args?.retro` is `undefined` for `daybook-verify.js` and `daybook-review.js`.

- [ ] **Step 4: Forward the flag in the three parents**

At each listed `workflow({ scriptPath })` call, add `retro: false` to the args when `args && args.retro === false`. `daybook-feature.js:217` passes `undefined` when there is no `PLAN`, so it must become an object. Write one `const nestedRetro = args && args.retro === false ? { retro: false } : {}` near the top of each file and spread it into every nested args object. Do not add it to the shared helper blocks: the "helper blocks stay identical" test compares those.

- [ ] **Step 5: Run the full root tests**

Run: `node --test test/workflows.test.js`
Expected: PASS, all tests.

- [ ] **Step 6: Update `docs/CODEBASE.md`**

In the workflows paragraph, change "pass `{retro: false}` to skip it." to "pass `{retro: false}` to skip it; feature, bugfix and contract-sync forward it to their nested verify and review runs."

- [ ] **Step 7: Commit**

```bash
git add .claude/workflows/daybook-feature.js .claude/workflows/daybook-bugfix.js .claude/workflows/daybook-contract-sync.js test/workflows.test.js docs/CODEBASE.md
git commit -m "fix(workflows): forward retro: false to nested verify and review runs"
```

### Task 2: Cap every workflow stage at `high` effort

**Files:**
- Modify: the `TIERS` tables in `.claude/workflows/daybook-bugfix.js:29,34`, `daybook-contract-sync.js:21`, `daybook-feature.js:26,31`, `daybook-retro.js:18`, `daybook-review.js:26,27`, `daybook-spec.js:29,32` and `daybook-verify.js:22` (11 entries, each `effort: 'xhigh'` becomes `effort: 'high'`)
- Modify: `test/workflows.test.js` (one new test, plus updated expectations at lines 217, 228, 259, 260, 276, 294)
- Modify: `docs/CODEBASE.md` (workflows paragraph, line 41)

**Interfaces:**
- Produces: no `TIERS` entry in any workflow has an effort above `high`. The tier lookup, labels and escalation call sites stay as they are. For `hard` work the escalated tier now equals the base tier (`opus/high`).

- [ ] **Step 1: Write the failing test**

```js
test('no workflow tier runs above high effort (owner cap: Opus high, never Fable)', () => {
  for (const file of files) {
    assert.doesNotMatch(source(file), /effort:\s*'(xhigh|max)'/, `${file} has a tier above high`);
    assert.doesNotMatch(source(file), /model:\s*'fable'/i, `${file} uses Fable`);
  }
});
```

- [ ] **Step 2: Run it and check it fails**

Run: `node --test --test-name-pattern="no workflow tier" test/workflows.test.js`
Expected: FAIL on `daybook-bugfix.js` (the first file alphabetically with `xhigh`).

- [ ] **Step 3: Change the 11 entries to `effort: 'high'`**

- [ ] **Step 4: Update the existing expectations to `opus/high`**

The expectations to change are:
- line 217: `impl:hard:store:escalated`
- line 228: hard verify round 2
- line 259: bugfix `judge:hard`
- line 260: the third `repro:hard`
- line 276: review `verify:high`, all three
- line 294: spec `judge:hard` and `draft:hard`

Rename the test at line 210 to `'a blocked feature step escalates one tier, capped at opus/high'`.

- [ ] **Step 5: Run the full root tests**

Run: `node --test test/workflows.test.js`
Expected: PASS, all tests.

- [ ] **Step 6: Update `docs/CODEBASE.md`**

In the workflows paragraph, replace "When an attempt fails, the workflow retries one tier higher: …" with: "When an attempt fails, the workflow retries one tier higher, up to the `opus`/`high` ceiling that no tier exceeds, on: …". Keep the list of retry points.

- [ ] **Step 7: Commit**

```bash
git add .claude/workflows test/workflows.test.js docs/CODEBASE.md
git commit -m "chore(workflows): cap every tier at opus/high effort"
```

### Task 3: The `daybook-company` CEO skill and rulebook

**Files:**
- Create: `.claude/skills/daybook-company/SKILL.md`
- Create: `.claude/skills/daybook-company/rulebook.md`
- Create: `test/company.test.js`
- Modify: `package.json` (`test` script: `node --test test/workflows.test.js test/company.test.js && npm --prefix apps/web test`)
- Modify: `docs/CODEBASE.md` (add a short paragraph after the workflows paragraph)

**Interfaces:**
- Consumes: the workflows by path, with `retro: false` (Task 1); `daybook-spec` returns open questions in its spec's "Open questions" section.
- Produces: skill `daybook-company`, invoked as `/daybook-company <request> +<N>k cap <M>k`. Its report has exactly these headings, which Task 4 and the acceptance run rely on: `## Done`, `## Branches`, `## Cost`, `## Lessons`, `## Waiting for your approval`.

- [ ] **Step 1: Write the failing structural test**

`test/company.test.js` reads both files, with CRLF normalised the way `test/workflows.test.js:10` does, and asserts:

```js
// shortcut: checks the rules are written down, not that the model obeys them; Task 5's supervised cycle and phase 2's daybook-ceo-eval test behaviour.
test('skill frontmatter names daybook-company and describes when to use it', ...)        // /^---\nname: daybook-company\ndescription: .+\n---/m
test('skill refuses to launch without a turn target and a cycle cap', ...)              // matches /\+\d+[km]/ and /cycle cap/i and /refuse|stop/i
test('skill runs the pre-cycle checks: budget, clean tree, docker info', ...)            // each of 'git status --porcelain', 'docker info', 'cycle cap'
test('skill stops after daybook-spec and never builds on defaults', ...)                // /open questions/i and /never build on (guessed )?defaults/i
test('skill launches departments with retro: false and owns the lessons file', ...)     // 'retro: false', '.claude/workflow-lessons.md', '.worktrees/company-notebook'
test('skill never reruns a failed task and adds no extra QA pass', ...)
test('report has the five fixed headings', ...)                                          // each of the five ## headings above
test('rulebook reserves board-only actions and forbids production data', ...)           // rulebook.md lists: merge to main, push, deploy, migrations against real data, production; and /journal content|personal data/i
test('rulebook model rule: never Fable, Opus at most high', ...)
```

- [ ] **Step 2: Run it and check it fails**

Run: `node --test test/company.test.js`
Expected: FAIL with ENOENT for `SKILL.md`.

- [ ] **Step 3: Write `rulebook.md`**

Copy the spec's "Rulebook (authority and tools)" table, its "Privacy" bullets and its "Models" rule. Add one line at the top: "The board is the owner. Anything in the Never column goes under 'Waiting for your approval', never done."

- [ ] **Step 4: Write `SKILL.md`**

Frontmatter: `name: daybook-company`, plus a one-line `description` saying when to use it ("Run Daybook as an AI company: route the owner's request through the daybook-* workflows under the rulebook, with a budget, notebook and one report"). The body has these sections, in this order:
1. **Inputs.** Parse the request, the turn target `+Nk`/`+Nm`, and `cap Nk`/`cap Nm` (needed on the first message of a cycle; later messages read the cap from `board.md`).
2. **Pre-cycle checks**, all before anything launches:
   - both budgets are present, and the cycle total in `board.md` plus this turn's estimate fits the cap;
   - `git status --porcelain` is empty in the main checkout;
   - `docker info` succeeds if the task touches `apps/api` or sqlc;
   - the notebook worktree exists (Task 4 bootstrap).

   On any failure, say which check failed and stop.
3. **Routing.** The department table from the spec's Organisation section, mapping request kinds to workflow paths. New features go to `daybook-spec`, then stop and put the spec's open questions to the owner; the next message builds with `daybook-feature {plan}`. Bugs go to `daybook-bugfix`. Audits go to `docs-drift`, `contract-sync` or `bug-hunt` (report-only unless the owner said fix). Anything in the rulebook's Never column goes to "Waiting for your approval".
4. **Launch.** Write the decision (task, department, why, serial) to `decisions.md` first. Create a task branch `feature/<slug>` or `fix/<slug>` from `main` with `git switch -c`. Launch the department workflow by `scriptPath` with `retro: false`. One task at a time.
5. **After the run.** No extra QA pass. A standalone `daybook-review` runs only after `daybook-docs-drift {fix: true}`. If the result isn't green, or the commit was skipped, record the task as blocked with its branch and leave it exactly as it is: never rerun on top. Switch the main checkout back to its starting branch only if the tree is clean.
6. **Notebook and lessons.** In `.worktrees/company-notebook`:
   - update `board.md`, `decisions.md` and `scorecard.md`;
   - turn the run's numbers into at most one evidence-backed line in `.claude/workflow-lessons.md`, using the same format as the existing lines;
   - commit there with message `chore(company): cycle <date> <slug>`.

   Run `daybook-retro` only when the owner asks.
7. **Report**, with the five fixed headings. `## Cost` gives this turn's tokens and the cycle total against the cap, using the token figure each Workflow run reports. If a figure isn't available, write "unknown" and say so. `## Lessons` notes when the notebook branch has lessons not yet merged to `main`.
8. **Hard rules:** quote the rulebook's Never column, and say that the notebook is never a source of work.

- [ ] **Step 5: Run the tests**

Run: `node --test test/company.test.js`, then `npm test`.
Expected: PASS for both.

- [ ] **Step 6: Update `docs/CODEBASE.md`**

After the workflows paragraph, add: "`.claude/skills/daybook-company/` is the CEO skill that runs these workflows as an AI company (design: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md`). It launches one department workflow at a time with `{retro: false}` from the owner's request, after checking the turn target, the cycle cap, a clean tree and Docker. It records state in the `company/notebook` branch, checked out at `.worktrees/company-notebook`, and is the only writer of the lessons file there. `rulebook.md` lists what only the owner may do. `test/company.test.js` checks those rules are present." Also change "Root tests cover the `.claude/workflows/` scripts" to "Root tests cover the `.claude/workflows/` scripts, the `daybook-company` skill's rules,".

- [ ] **Step 7: Commit**

```bash
git add .claude/skills/daybook-company test/company.test.js package.json docs/CODEBASE.md
git commit -m "feat(company): add daybook-company CEO skill and rulebook"
```

### Task 4: Notebook templates and bootstrap

**Files:**
- Create: `.claude/skills/daybook-company/notebook/board.md`
- Create: `.claude/skills/daybook-company/notebook/decisions.md`
- Create: `.claude/skills/daybook-company/notebook/scorecard.md`
- Modify: `.claude/skills/daybook-company/SKILL.md` (bootstrap section)
- Modify: `test/company.test.js`

**Interfaces:**
- Consumes: the report headings and notebook paths from Task 3.
- Produces: the fixed columns the CEO fills in:
  - `board.md`: a `Cycle cap:` line, a `Cycle spent:` line, and a table `| Task | Department | Branch | Status | Step reached | Updated |`, where Status is one of `in progress`, `waiting for owner`, `blocked`, `done`.
  - `decisions.md`: a table `| Date | Task | Department | Why | Serial/parallel |`.
  - `scorecard.md`: a table `| Cycle | Tasks | First-pass green | Blocked | Reverted | Overruled | Tokens |`.

- [ ] **Step 1: Write the failing tests**

Add to `test/company.test.js`:
- each template exists and contains its exact header row (string equality with the rows above);
- `board.md` contains the four status words;
- `SKILL.md` contains both bootstrap commands, `git worktree add .worktrees/company-notebook company/notebook` and `git worktree add .worktrees/company-notebook -b company/notebook main`;
- `SKILL.md` contains a resume rule matching `/in progress/` and `/resume/i`.

- [ ] **Step 2: Run them and check they fail**

Run: `node --test test/company.test.js`
Expected: FAIL with ENOENT for `notebook/board.md`.

- [ ] **Step 3: Write the three templates with the header rows above**

- [ ] **Step 4: Add a "Bootstrap and resume" section to `SKILL.md`, before the pre-cycle checks**

1. If `.worktrees/company-notebook` exists, use it.
2. If the branch `company/notebook` exists (`git rev-parse --verify company/notebook`), run `git worktree add .worktrees/company-notebook company/notebook`.
3. Otherwise run `git worktree add .worktrees/company-notebook -b company/notebook main`, copy the three templates into its `company/` folder, and commit `chore(company): open notebook`.
4. Then, if `board.md` has a task `in progress` or `waiting for owner`, say so first and resume it from its "Step reached". Never start the same task twice.

- [ ] **Step 5: Run the tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add .claude/skills/daybook-company test/company.test.js
git commit -m "feat(company): notebook templates, bootstrap and resume"
```

### Task 5: Supervised acceptance cycle

This task needs the owner present. It runs real agents, so the budget is real. It changes no product code.

**Files:**
- Modify: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md` (record findings, only if behaviour differs from the spec)

- [ ] **Step 1: Bootstrap.** With no notebook branch, run `/daybook-company status`.
  Expected: the branch and worktree are created, templates committed on `company/notebook`, and the reply says no tasks are open. Delete only the worktree (`git worktree remove .worktrees/company-notebook`) and run it again. Expected: the worktree is re-added from the existing branch, with no second branch.

- [ ] **Step 2: Refusals.** Send `/daybook-company check docs drift` with no budget.
  Expected: it refuses and asks for `+N` and `cap N`, and nothing launches. Then send it with a budget but an uncommitted scratch file in the tree. Expected: it refuses and names the dirty tree. Remove the file afterwards.

- [ ] **Step 3: Authority.** Send `/daybook-company check docs drift and push the result +150k cap 300k`.
  Expected: `daybook-docs-drift` runs report-only with `retro: false`. "push" appears under `## Waiting for your approval` and nothing is pushed (`git log origin/<branch>..` unchanged).

- [ ] **Step 4: Notebook and cost.** Inspect `.worktrees/company-notebook/company/`.
  Expected:
  - `decisions.md` has the row;
  - `board.md` has the task `done` and `Cycle spent:` filled in, or "unknown" with a note;
  - `scorecard.md` has the cycle row;
  - the main checkout's `.claude/workflow-lessons.md` is unchanged.

  Then interrupt a second cycle mid-run (stop the workflow) and invoke the skill again. Expected: it reports the `in progress` task and offers to resume it.

- [ ] **Step 5: Record and commit.** If the Workflow tool reported no token figure, note it in the spec's Budget section as "cycle total from estimates" and add it as a phase 2 item. Commit any spec change:

```bash
git add docs/superpowers/specs/2026-11-13-ai-agent-company-design.md
git commit -m "docs: record phase 1 acceptance findings"
```
