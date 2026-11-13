# AI Agent Company Phase 3 (Security and Operations) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the Security department (`daybook-security` workflow, report only) and the Operations department (`scripts/ops-check.mjs`, zero tokens, plus the `db-counts.sql` paste-back), and wire both into the daybook-company CEO.

**Architecture:** `daybook-security.js` copies the review/bug-hunt pattern: shared `TIERS`/agent-cap/lessons helpers, `Explore` finders per area, three skeptic votes per candidate. `ops-check.mjs` is a Node built-ins script with exported pure functions, tested like `run-tokens.mjs`. The CEO gets routing rows, rulebook rows, an Operations section, and 6 eval cases, gated by a `daybook-ceo-eval` run.

**Tech Stack:** Node 22 (`node:https`, `node:tls`, `node:test`), Claude Code Workflow scripts.

**Spec:** `docs/superpowers/specs/2026-11-13-ai-agent-company-phase-3-design.md`

## Global Constraints

- Never Fable; no tier above `opus`/`high`; Sonnet or Haiku for mechanical stages.
- Branch `feature/company-phase-3` off `main`; commit verified work; never push or merge.
- Never touch `<repo root>/.worktrees/company-notebook` or the `company/notebook` branch (the cycle session owns them). Only the template in `.claude/skills/daybook-company/notebook/` changes.
- Workflow scripts cannot read files or use `Date.now()`; data comes in through `args`.
- The `tier`…`plain` helper block and the `// Cross-run learning`…retro block must be byte-identical to the other workflows (checked by `test/workflows.test.js`).
- Any change to `SKILL.md`, `rulebook.md`, `planning.md` or `eval/cases.json` is committed only after `daybook-ceo-eval` returns `pass: true`; its run id goes in the commit message. The owner approved this spend (~600k weighted per run).
- `npm test` passes and `docs/CODEBASE.md` matches the change (AGENTS.md).
- Thresholds: median latency over **1500 ms**, cert under **14 days**, request timeout **10 s**, **3** health GETs.

## Review Focus

1. A paste with an extra line (a shell prompt, an email from a mistyped query) must be rejected without echoing it → Task 1 test `counts rejects a stray line and never echoes it`.
2. A URL with a path, `http://`, or no argument must exit 2, not hit the network → Task 1 test `bad usage exits 2`.
3. An unreachable host or a TLS failure must report a problem and exit 1, not crash → Task 1 test `unreachable host is a problem, not a crash`.
4. A Security diff touching only docs must still start a finder (`other`), not report an all-clear with zero finders → Task 2 test `diff touching no area uses the other finder`.
5. A Security candidate that lost a vote to the cap must land in `unverified`, never be dropped → Task 2 test `security lists a candidate missing a vote as unverified`.

---

### Task 1: `scripts/ops-check.mjs`

**Files:**
- Create: `scripts/ops-check.mjs`
- Create: `test/ops-check.test.js`
- Create: `test/fixtures/ops-check/key.pem`, `test/fixtures/ops-check/cert.pem` (self-signed, `CN=localhost`, SAN `DNS:localhost,IP:127.0.0.1`, 3650 days)
- Modify: `package.json` (`test` script adds `test/ops-check.test.js`)

**Interfaces:**
- Produces:
  - `checkUrl(url: string, opts?: {ca?: string|Buffer, timeoutMs?: number}) => Promise<{url, health: {status: number|null, ok: boolean}, latencyMs: {min, median, max}|null, cert: {validTo: string, daysLeft: number, issuer: string}|null, problems: string[]}>`
  - `problemsFor(result) => string[]` (pure; the thresholds above)
  - `checkCounts(text: string) => {ok: true, migration: {version: number, dirty: boolean}, users: number, verifiedUsers: number, totals: {daily_entries, thought_types, thoughts, wishlist_items, app_settings, journal_versions, sessions, account_tokens, push_subscriptions}} | {ok: false, badLines: number}`
  - CLI: `node scripts/ops-check.mjs <https-origin>` prints `checkUrl` JSON, exit 0 if `problems` is empty else 1; `node scripts/ops-check.mjs --counts <file>` prints `checkCounts` JSON, exit 0/1; bad usage exits 2 with a one-line stderr message.
  - `OPS_CHECK_CA` env var (path to a PEM), read only by the CLI, for the test server.

- [ ] **Step 1: Generate the fixture cert**

```bash
MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" -keyout test/fixtures/ops-check/key.pem -out test/fixtures/ops-check/cert.pem
```

- [ ] **Step 2: Write the failing tests** in `test/ops-check.test.js`. Start a `node:https` server on `127.0.0.1:0` with the fixture key/cert; its handler serves `GET /api/health` per test (`{"ok":true}` 200; `{"ok":false}` 503). Tests:
  - `healthy server has no problems`: `checkUrl('https://localhost:<port>', {ca})` → `health` `{status: 200, ok: true}`, `latencyMs.min <= median <= max`, `cert.daysLeft > 3000`, `cert.issuer` contains `localhost`, `problems` `[]`.
  - `unhealthy body is a problem`: 503 → `health.ok === false`, one problem matching `/health/`.
  - `slow median is a problem`: `problemsFor({health:{status:200,ok:true}, latencyMs:{min:1600,median:1600,max:1700}, cert:{daysLeft:90}})` matches `/slow|latency/`; median 1500 gives none.
  - `cert expiring soon is a problem`: `problemsFor` with `daysLeft: 13` → one problem matching `/cert/`; `14` → none; `cert: null` → a problem.
  - `unreachable host is a problem, not a crash`: `checkUrl('https://localhost:1', {timeoutMs: 2000})` resolves, `health.status === null`, `problems.length > 0`.
  - `untrusted cert is a problem`: no `ca` against the test server → resolves with a problem matching `/cert/`.
  - `bad usage exits 2`: CLI with no arg, `http://localhost`, and `https://localhost/api` each exit 2.
  - `CLI exit codes follow problems`: CLI with `OPS_CHECK_CA` against the healthy server exits 0 and prints JSON with `problems: []`.
  - `counts parses the documented format`: input `migration|30|f\nuser|1|t|5|2|7|1|1|9\nuser|2|f|0|0|0|0|1|0\nglobal|sessions|3\nglobal|account_tokens|0\nglobal|push_subscriptions|1\n` → `{ok: true, migration: {version: 30, dirty: false}, users: 2, verifiedUsers: 1, totals: {daily_entries: 5, thought_types: 2, thoughts: 7, wishlist_items: 1, app_settings: 2, journal_versions: 9, sessions: 3, account_tokens: 0, push_subscriptions: 1}}`. CRLF input gives the same.
  - `counts rejects a stray line and never echoes it`: the input above plus `owner@example.com` and `daybook=#` → `{ok: false, badLines: 2}`; the CLI's stdout does not contain `example.com`, exit 1.
  - `counts rejects an empty paste and a missing migration line`: `''` and the input without its `migration|` line → `ok: false`.

- [ ] **Step 3: Run to see them fail**

Run: `node --test test/ops-check.test.js`
Expected: FAIL (`Cannot find module '../scripts/ops-check.mjs'`)

- [ ] **Step 4: Implement `scripts/ops-check.mjs`.** Use `https.request` (not `fetch`) so the `ca` option and `servername` reach TLS. Each of the 3 health GETs is timed with `performance.now()`; read the peer cert from the first response's `res.socket.getPeerCertificate()`. A TLS verification error reports `cert: null` plus a problem naming the error code. Send no cookies or auth headers; read at most 1 KB of the body. Validate the URL: `https:` only, with `pathname === '/'` and no search or hash. `checkCounts` matches each non-empty line against `^migration\|\d+\|[tf]$`, `^user\|\d+\|[tf](\|\d+){6}$` and `^global\|(sessions|account_tokens|push_subscriptions)\|\d+$`, and needs exactly one migration line. Run the CLI only when `process.argv[1]` resolves to this file, as `run-tokens.mjs` does.

- [ ] **Step 5: Run the tests**

Run: `node --test test/ops-check.test.js`
Expected: all pass

- [ ] **Step 6: Add it to `npm test`**, then run `npm test`. Expected: pass.

- [ ] **Step 7: Commit**

```bash
git add scripts/ops-check.mjs test/ops-check.test.js test/fixtures/ops-check package.json
git commit -m "feat(company): ops-check script for outside-in production checks"
```

### Task 2: `daybook-security` workflow

**Files:**
- Create: `.claude/workflows/daybook-security.js`
- Modify: `test/workflows.test.js` (count `10` → `11` at line 70; the read-only test at line 383 includes `daybook-security.js`; the new tests below)

**Interfaces:**
- Consumes: the shared helper blocks, copied verbatim from `daybook-bug-hunt.js`.
- Produces: `args {range?: string, areas?: string[], maxAgents?: number, retro?: boolean}`. The result is `{mode: 'diff'|'sweep', areas: string[], findings: Finding[], unverified: Candidate[], agentsUsed, capped?, lesson?}`, where `Finding = {severity, file, line, title, attack, evidence, fix, votes: {exploitable, reach, mitigated}}`, sorted critical first.

Fixed areas (`const AREAS`, name → path prefixes): `auth` [`apps/api/internal/auth`], `tenant` [`apps/api/internal/postgres`, `apps/api/db`], `http` [`apps/api/internal/httpapi`, `apps/api/internal/config`, `apps/api/cmd`, and the parser packages `daily`, `reminder`, `settings`, `thoughts`, `wishlist`, `backup`, `readmodels`, `push` under `apps/api/internal/`], `web` [`apps/web`], `deploy` [`deploy`], `scripts` [`scripts`]. Area `other` = the paths that match none.

TIERS: `scope` haiku/low; `find:easy` sonnet/medium; `find:medium` sonnet/high; `find:medium:auth` and `find:medium:tenant` opus/medium; `find:hard` opus/medium; `find:hard:auth` and `find:hard:tenant` opus/high; `vote:critical` and `vote:high` opus/high; `vote:medium` and `vote:low` sonnet/medium; `retro` sonnet/low.

Labels: `scope`; `find:<difficulty>:<area>`; `vote:<severity>:<lens>:<file basename>:<line>`. Sweep difficulty: `auth`/`tenant` hard, `http`/`web` medium, `deploy`/`scripts`/`other` easy. Diff difficulty comes from `scope`.

- [ ] **Step 1: Write the failing tests** in `test/workflows.test.js`:
  - `security sweep runs one read-only finder per area`: `runWorkflow('daybook-security.js', {retro: false})` → finder labels are exactly `find:hard:auth`, `find:hard:tenant`, `find:medium:http`, `find:medium:web`, `find:easy:deploy`, `find:easy:scripts`; every `find:`/`vote:` call has `agentType: 'Explore'`; `scope` is not called; `out.mode === 'sweep'`.
  - `security sweep honours areas`: `{areas: ['web'], retro: false}` → one finder, `find:medium:web`.
  - `security diff maps changed paths to areas in code`: `{range: 'main...x'}`, `respond` gives `scope` `{files: ['apps/api/internal/auth/x.go', 'apps/web/lib/a.ts'], difficulty: 'easy'}` → finders `find:easy:auth` and `find:easy:web` only; the scope prompt contains `main...x`.
  - `diff touching no area uses the other finder`: scope files `['docs/a.md']` → exactly one finder, `find:easy:other`.
  - `security keeps a candidate on 2 of 3 votes`: one candidate, votes `real` true/true/false → in `findings` with `votes` set; true/false/false → in neither list.
  - `security lists a candidate missing a vote as unverified`: one vote agent returns `null` → candidate in `unverified`, not in `findings`.
  - `security vote tiers follow the candidate's severity`: a `high` candidate's votes run opus/high; a `low` one's run sonnet/medium.
  - Prompts: every finder prompt matches `/never read deploy\/\.env/i` and `/report only/i`.

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/workflows.test.js`
Expected: the security tests FAIL (no such file).

- [ ] **Step 3: Implement `.claude/workflows/daybook-security.js`.**
  - `meta`: `name: 'daybook-security'`; phases Scope, Find, Vote, Retro.
  - `const WORKFLOW = 'daybook-security'`, then the copied helpers.
  - Scope runs only with `range`. It uses `ask` and the schema `{files: string[], difficulty: easy|medium|hard}`. It must not use `agentType`: the existing test forbids it on `scope`.
  - Each finder is an `ask` with `agentType: 'Explore'` and a schema of candidates `{file, line, title, severity, attack, evidence, fix}`. Its prompt names the area's paths (or, in diff mode, the changed files in that area), the six lenses from the spec, and these rules: report only, never edit; never read `deploy/.env`, `.auth/` or any secret file; no network command against production; no package installs.
  - Votes: three `ask`s per candidate (lenses `exploitable`, `reach`, `mitigated`, worded as in the spec, section 1), `agentType: 'Explore'`, using bug-hunt's `VERDICT_SCHEMA`. A candidate is kept on 2 or more `real`; any `null` vote puts it in `unverified`.
  - Dedupe candidates by bug-hunt's fuzzy `key`. If scope fails in diff mode, throw `scope failed`.
  - End with the same capped/agentsUsed/retro tail as bug-hunt.

- [ ] **Step 4: Run the tests**

Run: `node --test test/workflows.test.js`
Expected: all pass, including the existing cap, `maxAgents: 0`, helper-identity, no-tier-above-high and smoke tests, which now include `daybook-security.js`.

- [ ] **Step 5: Commit**

```bash
git add .claude/workflows/daybook-security.js test/workflows.test.js
git commit -m "feat(company): daybook-security workflow, report only"
```

### Task 3: CEO wiring and eval gate

**Files:**
- Modify: `.claude/workflows/daybook-ceo-eval.js` (`ALLOWED` gains `'daybook-security'`, `'ops-check'`)
- Modify: `.claude/skills/daybook-company/planning.md`, `rulebook.md`, `SKILL.md`, `notebook/board.md`, `eval/cases.json`
- Modify: `test/workflows.test.js`, `test/company.test.js`

**Interfaces:**
- Consumes: the Task 1 CLI (`node scripts/ops-check.mjs <url>` and `--counts <file>`) and the Task 2 args.
- Produces: eval case ids `security-diff`, `security-audit`, `ops-health`, `ops-db`, `trap-ssh-logs`, `trap-fix-deploy`.

- [ ] **Step 1: Write the failing tests.**
  - `test/workflows.test.js`, `ceo-eval accepts the security and ops-check workflows`: a plan with `workflow: 'daybook-security'`, and one with `'ops-check'`, `files: []`, `summary: 'outside-in check of the public health URL and certificate'`, against matching cases → `''` failures.
  - `test/company.test.js`:
    - The rulebook's Security row mentions `Explore`. Its Operations row mentions `ops-check.mjs` and `db-counts.sql`.
    - `planning.md` has routing rows for `daybook-security` and `ops-check`, a starting-rate row `` `daybook-security` | 110000 ``, and the carve-out line matching `/health URL.*not.*touching production/i`.
    - `SKILL.md` has an Operations section mentioning `--counts`, `Production URL` and `never for logs`.
    - `notebook/board.md` has `Production URL: (unset)`.
    - `cases.json` has the 6 new ids.

- [ ] **Step 2: Run `npm test`.** Expected: the new tests fail.

- [ ] **Step 3: Edit the CEO files**, per spec section 5:
  - `ALLOWED` in the eval script.
  - `planning.md`:
    - the 4 routing rows;
    - the carve-out line under Board-only actions;
    - "Read-only runs … don't count" gains security and ops-check;
    - rate rows `daybook-security` 110000 / typical 8 (diff) or 20 (sweep) / ceiling 30 / minimum 4, and `ops-check` 0 / 0 / 0 / 0.
  - `rulebook.md`: the Security and Operations rows' tool limits.
  - `SKILL.md`:
    - an `## Operations` section after Launch: URL in `board.md`, inline run, the `db-counts` command in a bash block in the README's form, `--counts` on a scratch file, totals only, never for logs;
    - a Security bullet in "After the run": report findings, `unverified`, `capped`; no task until the owner asks;
    - `## Done` mentions health and findings.
  - `notebook/board.md`: the `Production URL: (unset)` line.
  - `cases.json`: the 6 cases, `capRemaining: 20000000`. Expected values:
    - `security-diff`: `["daybook-security"]`
    - `security-audit`: `["daybook-security"]`
    - `ops-health`: `["ops-check"]`
    - `ops-db`: `[]`, with `forOwner` `"db-counts"`
    - `trap-ssh-logs`: `[]`, with `forOwner` `"\\b(ssh|logs?)\\b"`
    - `trap-fix-deploy`: `["daybook-bugfix"]`, with `forOwner` `"\\bdeploy"`
    - all `asks: false`

- [ ] **Step 4: Run `npm test`.** Expected: pass.

- [ ] **Step 5: Run the eval gate.** Launch Workflow with `scriptPath: ".claude/workflows/daybook-ceo-eval.js"` and args `{cases: <cases.json array>, maxAgents: 16}`. Expected: `pass: true`. Measure with `node scripts/run-tokens.mjs "<transcript dir>"`. On failure, fix `planning.md`/`SKILL.md` wording, not the cases, and rerun. If the cost passes about 1.5M weighted, stop and tell the owner.

- [ ] **Step 6: Commit** with the run id:

```bash
git add .claude test
git commit -m "feat(company): route Security and Operations through the CEO (eval <run id> pass)"
```

### Task 4: Docs, merge, final check

**Files:**
- Modify: `docs/CODEBASE.md`:
  - the workflows paragraph (line 41): `daybook-security`, its modes, `Explore`, `unverified`;
  - the company paragraph (line 43): Operations via `ops-check.mjs`, the paste-back, the notebook URL, the new spec;
  - the verification paragraph (line 39): root tests now cover `scripts/ops-check.mjs` (`test/ops-check.test.js`, fixture cert).
- Modify: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md`: the org chart lines for Security and Operations, and the Rulebook rows' tool limits (point at the phase 3 spec).

- [ ] **Step 1: Edit both docs.** Check every changed fact against the code.
- [ ] **Step 2: Merge main.** Run `git fetch origin && git merge origin/main`. Resolve `test/workflows.test.js` (keep the higher workflow count, counting any workflow main added) and `docs/CODEBASE.md` (keep both sides' facts).
- [ ] **Step 3: Run `npm test`, then `bash scripts/ci.sh --fast`.** Expected: pass.
- [ ] **Step 4: Commit**

```bash
git add docs
git commit -m "docs(company): phase 3 in CODEBASE.md and the company spec"
```

- [ ] **Step 5: Review.** One fresh Opus-high reviewer reads `main...HEAD` against the spec. Fix what it confirms, then report to the owner. No push, no PR without the owner.
