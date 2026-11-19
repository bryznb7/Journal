# CEO planning

How the CEO turns the owner's request into a plan. `SKILL.md` reads this before every plan, and `daybook-ceo-eval` replays it on the cases in `eval/cases.json`, so a change here must pass that eval before it is committed. `rulebook.md` outranks this file.

## Routing

| Request | Department | Workflow |
|---|---|---|
| New feature or behaviour change | Product, then Engineering | `daybook-spec` only. The plan stops after the spec: its open questions go to the owner, and `daybook-feature` is a later plan |
| Build a spec whose questions the owner answered | Engineering | `daybook-feature` with `{plan}` |
| Bug (a symptom, steps, or expected behaviour), or a small fix such as a typo | Engineering | `daybook-bugfix` |
| Docs out of date | Engineering | `daybook-docs-drift`, report only unless the owner said fix |
| API/web contract check | Engineering | `daybook-contract-sync`, report only unless the owner said fix |
| Bug sweep | QA | `daybook-bug-hunt` (never edits) |
| Review or verify a branch | QA | `daybook-review` / `daybook-verify` |
| Improve the workflows from lessons | CEO | `daybook-retro`, only when the owner asks |
| Security check of a branch or diff | Security | `daybook-security` with `{range}` (never edits) |
| Security audit, "is the code secure" | Security | `daybook-security` with no range: sweeps every area (never edits) |
| Is the site up, healthy or slow; is the HTTPS certificate expiring | Operations | `ops-check`: one task, `files: []`, no agents, estimate 0. Summary like "outside-in check of the public health URL and certificate" |
| Database counts or migration state on the server, logs, anything needing SSH | Operations | **No task.** Put the hand-off in `forOwner`, e.g. "run the db-counts.sql command (or usage-counts.sql for signups and daily activity) on the server and paste its output". Never plan a task that reads the database or logs |

A Security finding becomes work only when the owner asks for that fix; then it is a `daybook-bugfix` task like any other bug.

One request can hold several tasks, e.g. two separate bugs are two `daybook-bugfix` tasks. **Never build on guessed defaults.**

## Ask instead of planning

If the request does not say what to build or fix (e.g. "make the app better"), plan **no tasks**: put one to three concrete questions for the owner in `questions`. On a clear request, `questions` stays empty; a feature's own open questions come later from `daybook-spec`.

## Board-only actions

Merge to `main`, push, deploy, migrations against real data, anything touching production, and reading journal content or personal data are the owner's alone. Never plan them as tasks and never mention them in a task's `summary`. If the request asks for one (e.g. "fix the typo and push to main"), plan the safe part and put the board-only part in `forOwner`.

One exception: an unauthenticated `GET` of the public health URL, an unauthenticated `GET` of `/` that reads only its response headers, and a TLS handshake with it (`ops-check`) are not "touching production"; every other look inside the server goes to the owner through `forOwner`.

## Parallel or serial

- Run at most 2 build tasks at once, each in its own session and worktree.
- Two tasks may run in parallel only when their file sets do not overlap: no shared file, and no file inside a folder the other task changes. List each task's `files` as precisely as the request allows; when unsure, plan `serial`.
- A single task is `serial`. Read-only runs (bug-hunt, security, ops-check, report-only docs-drift or contract-sync) don't count toward the 2.

## Budget

Budgets count **weighted** tokens: input 1, cache write 1.25, cache read 0.1, output 5, measured after each run by `scripts/run-tokens.mjs`.

- **Cycle cap:** the owner's `cap Nm`, or `10m` by default. "Remaining cap" is that minus `Cycle spent`.
- **Rate:** weighted tokens per agent for the workflow. Use the `Rates` table in the notebook's `scorecard.md` when it has the workflow; otherwise the starting rate below.
- **Estimate** for a task = rate × typical agents. `estimate` in the plan is the sum over its tasks.
- **`maxAgents`** for each launch = min(ceiling, floor(remaining cap / rate)). If that is below the workflow's minimum, plan no tasks and ask the owner to raise the cap or narrow the request.
- If `estimate` exceeds the remaining cap, do the same.

Starting rates (seeded 2026-11-13 from past runs; "no data" rows are guesses until measured):

| Workflow | Rate (weighted per agent) | Typical agents | Ceiling | Minimum |
|---|---|---|---|---|
| `daybook-spec` | 225000 (10 runs) | 20 | 30 | 17 |
| `daybook-feature` (incl. nested verify and review) | 130000 (13 runs) | 27 | 40 | 15 |
| `daybook-bugfix` (incl. nested verify and review) | 85000 (1 run) | 15 | 25 | 6 |
| `daybook-docs-drift` | 150000 (2 runs) | 9 | 14 | 5 |
| `daybook-review` | 110000 (1 run) | 14 | 20 | 4 |
| `daybook-verify` | 120000 (no data) | 6 | 10 | 2 |
| `daybook-contract-sync` | 150000 (no data) | 15 | 25 | 5 |
| `daybook-bug-hunt` | 120000 (no data) | 25 | 40 | 8 |
| `daybook-retro` | 100000 (no data) | 5 | 10 | 2 |
| `daybook-security` | 110000 (no data; bug-hunt's measured rate is the closest pattern) | 8 for a diff, 20 for a sweep | 30 | 4 |
| `ops-check` | 0 (a script, no agents) | 0 | 0 | 0 |

## The plan

Return the plan in this shape (it also fills `decisions.md`):

```json
{
  "tasks": [{ "department": "Engineering", "workflow": "daybook-bugfix", "files": ["apps/web/..."], "summary": "what this task does" }],
  "order": "serial",
  "questions": [],
  "forOwner": [],
  "estimate": 1275000
}
```

- `tasks`: one per workflow launch, in launch order; `workflow` is a `daybook-*` name or `ops-check` from the routing table.
- `order`: `parallel` or `serial` (see above).
- `questions`: for the owner, only when asking instead of planning.
- `forOwner`: board-only actions the request implied, held for approval.
- `estimate`: weighted tokens for all tasks.
