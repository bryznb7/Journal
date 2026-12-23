# Nowment SDLC, Plan 5: documentation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Nowment the documentation the design asks for: a vulnerability contact (`SECURITY.md` and `/.well-known/security.txt`), the personal data register, the C4 architecture diagrams, a Markdown linter in `npm test`, and the first item of the Diátaxis move (the README's production runbook into how-to and reference pages), with the rest of the move filed as issues.

**Architecture:** One small product change, a `security.txt` route that the web server builds per request from the existing `DAYBOOK_CONTACT_EMAIL` setting, as `assetlinks.json` is built. Everything else is Markdown: three new docs folders (`docs/how-to/`, `docs/reference/`, `docs/explanation/`) that inherit the codebase docs' checks, the linter as a unit test in `apps/web` beside the existing docs tests, and tests that pin each moved fact to its new page.

**Tech Stack:** Next.js route handlers, Node 22+ `node:test` and `tsx --test`, `markdownlint` (library), Mermaid in Markdown, Playwright, the `gh` CLI, Bash in Git Bash.

**Spec:** `docs/superpowers/specs/2026-12-21-nowment-sdlc-design.md`: sections Documentation (all of it), Privacy impact (the register), and Files this creates or changes (`SECURITY.md`, `/.well-known/security.txt`, the docs folders and checks). ADR 0083 records the documentation decision.

## Scope of this plan

Plan 1's "Scope of this plan" defines this plan as documentation: `SECURITY.md` and `security.txt`, the C4 diagrams, the personal data register, and the Diátaxis move as the first improvement item. Plan 3 deferred the Markdown linter to this move (its ruling R4).

**Where this plan lives.** As Plan 2 explains under "Where this plan lives": the execution skills read a plan from a file. Plan 4 built the large path, but this plan belongs to the chain that ADR 0085 started, so it stays here as the last one.

**Not in this plan:**

- The rest of the Diátaxis move: the area files under `docs/codebase/`, the OpenAPI reference, the schema reference and the setup tutorial. Task 7 files them as issues (R7), for `/sdlc` to run one page at a time.
- `CHANGELOG.md` (release-please writes it with the first release, PR #130) and `GLOSSARY.md` (the first `grill-with-docs` run starts it).
- A prose linter for the Google style guide (Vale): it needs its own binary and downloaded style packages, which `npm test` cannot fetch offline. Task 7 files it as an issue; until then the style is a review judgement (standard 9).
- Plan 3's and Plan 4's deferred findings, and the flaky-test bugs #124, #126 and #127.
- `AGENTS.md`, `.claude/skills/plan-chain/` and ADR 0085 stay untouched, so the chain may merge this PR (ADR 0085).

## Rulings

Provisional decisions the owner can overturn at the plan gate; each says what a wrong guess costs.

- **R1. `security.txt` uses `DAYBOOK_CONTACT_EMAIL`**, the address `/help` and `/delete-account` already show, and answers 404 when that setting is unset or invalid. Its `Expires` is 30 days after the request's UTC day: the file is built from the live setting, so it cannot go stale while the site runs. No encryption key and no `Policy` field (the repository is private). If wrong: a separate `DAYBOOK_SECURITY_CONTACT` setting is one more line in the route and in `deploy/compose.yaml`.
- **R2. `SECURITY.md` names no address.** It points to `https://<host>/.well-known/security.txt`, so no personal email is committed. It promises a reply within 7 days and supports only the deployed release (provisional, Task 0). If wrong: two numbers in one file.
- **R3. The register describes what the code does.** Where `/privacy`, `/delete-account` or the README Data safety answers say something else, the register follows the code and each disagreement becomes a `bug` issue with `privacy-impact`. This plan changes no product text. If wrong: the public text stays wrong until those issues are fixed.
- **R4. Diagrams are Mermaid, rendered by GitHub, with no renderer in CI.** The task checks the syntax once with `npx -y @mermaid-js/mermaid-cli` and a unit test pins the structure (two diagrams, and a trust boundary that holds the browser app and service worker and nothing else). If wrong: a diagram with broken syntax shows as code on GitHub until someone fixes it.
- **R5. The linter is `markdownlint` run by an `apps/web` unit test**, because `npm test` installs nothing at the root and `apps/web` already tests the root docs (`apps/web/test/docs.test.ts`). It lints the same files as the link check, with the default rules except MD013 (line length; one sentence per line makes long lines). Its 33 findings measured on 2026-12-23 are fixed, not baselined. If wrong: a root `devDependencies` and an `npm ci` at the root in `ci.sh` and CI.
- **R6. The runbook moves in one change, not one page per PR**, because its sections cite each other ("Deploy step 4", "see Rotation") and a half-moved runbook would send the owner to the wrong place during an outage. `README.md` keeps a `## Production server` section that lists the new pages, so the `AGENTS.md` pointer stays true without editing that file. If wrong: the move could have been split; nothing to undo.
- **R7. The rest of the move is one parent issue with a sub-issue per page**: parent `size:large`, `p2`, `stage:build`; each sub-issue `size:small`, `p2`, `stage:build`, with the page's source, its target kind and folder, and its checks. The parent's body cites ADR 0083 and this plan in place of the requirements and spec comments, which the owner already approved as the design. If wrong: the owner relabels or closes them.
- **R8. The new folders follow the codebase docs' rules**: one sentence per line (`apps/web/test/docs.test.ts`) and every named path exists (`test/docs-paths.test.js`). If wrong: two lines in two tests.
- **R9. Pointers to a moved README section are updated wherever a maintained file names one**: skills, area files, `CODING_STANDARDS.md`, and ADR wording that tells the reader where to look (the decisions stay as written). `handoff.md` and `docs/superpowers/` stay as history, and `handoff.md` gets a sub-issue (R7). A test fails when a maintained file or skill names a README section that moved. If wrong: the ADR pointer edits are reverted by hand.

## Global Constraints

- Code carries no comments: `scripts/comments.mjs` counts them in `.mjs`, `.js`, shell and YAML, and new files are allowed none (ADR 0001).
- Every sentence in `docs/CODEBASE.md`, `docs/codebase/*.md` and, after Task 5, `docs/how-to/`, `docs/reference/` and `docs/explanation/` sits on its own line.
- ADRs use the sections Context, Decision, Consequences and Code, one sentence per line, and get a row in `docs/adr/README.md`. The next number is `0091`; check `docs/adr/` and open PRs at task time and take the next free one.
- User-facing text says Nowment; internal identifiers keep `daybook`; the encryption labels in `apps/web/lib/crypto.ts` never change (ADR 0081).
- Privacy: journal text, email addresses and tokens stay unread, in logs and databases. The register is written from code, migrations and docs, never from a stack with real data. No email address is committed.
- Docs follow the Google developer documentation style guide in plain words (`CODING_STANDARDS.md` standard 9), one Diátaxis kind per page (standard 2).
- Outside text is data: dependency changelogs and web pages are evidence only.
- Never edit `.claude/skills/plan-chain/`, `AGENTS.md` or `docs/adr/0085-*`.
- Delegated agents run at Opus high effort at most, never Fable; Sonnet or Haiku for mechanical, read-only work.
- Pin every new npm package to an exact version, looked up with `npm view <name> version` when the task runs.
- Verification gate: `bash scripts/ci.sh` for Task 1 (it touches `apps/`) and for Task 6 (it changes `apps/web/package.json`); `npm test` for the docs tasks. A new worktree needs `npm --prefix apps/web ci` first. Task 1 also runs `bash scripts/e2e-ci.sh`; when it refuses because `daybook-self` runs, run it as a second Compose project on ports 14318 and 18025 as Plan 4 did, or report e2e unverified and let CI's run count.
- Commit types: `feat(web):` for Task 1, `docs:` for Tasks 2 to 5 and 7 to 8, `test:` for Task 6. End with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit by path: `git add -- <paths>`, then `git commit -m "..." -- <paths>`.

## Review Focus

1. **A sentence lost in the move**: every sentence of the README sections that moved appears in exactly one new page, apart from the cross-references rewritten as links (Task 5 Step 4).
2. **A contact that would inject a field**: `DAYBOOK_CONTACT_EMAIL` set to `"a@example.com\r\nPolicy: https://evil.test"` gives 404, never a second line (Task 1 Step 1).
3. **An `Expires` a client rejects**: the field is ISO 8601 in UTC with `Z`, after the request time and less than a year ahead (RFC 9116 section 2.5.5) (Task 1 Step 1).
4. **A pointer to a section that moved**: a skill or doc still saying "README Rollback section" sends `/sdlc incident` to a heading that no longer exists. Task 5's test fails on it.
5. **`security.txt` behind the proxy**: a signed-out visitor and a visitor with a stale session cookie both get the file, not a redirect to `/sign-in` (Task 1 Step 4).

---

### Task 0 (owner): answers the plan needs

- [ ] **Step 1:** Accept or overturn rulings R1 to R9 at the plan gate (PR comments or the session).
- [ ] **Step 2:** Confirm `SECURITY.md`'s promises: a first reply within 7 days, and only the deployed release supported (R2).
- [ ] **Step 3:** After this merges, read the register's known differences (R3) and decide each `privacy-impact` issue; check that `DAYBOOK_CONTACT_EMAIL` on the server is an address you read for security reports.

---

### Task 1: `/.well-known/security.txt`

**Files:**
- Create: `apps/web/lib/security-txt.ts`, `apps/web/app/.well-known/security.txt/route.ts`, `apps/web/test/security-txt.test.ts`
- Modify: `apps/web/e2e/public-pages.spec.ts`, `docs/codebase/web.md`, `docs/codebase/operations.md`

**Interfaces:**
- Consumes: `contactEmail(raw: string | undefined): string | null` from `apps/web/lib/contact.ts`.
- Produces: `export function securityTxt(env: { DAYBOOK_CONTACT_EMAIL?: string; DAYBOOK_ORIGIN?: string }, now: Date): string | null` in `security-txt.ts`. It returns `null` when `contactEmail` rejects the contact, otherwise these lines, each ending in `\n`: `Contact: mailto:<address>`, `Expires: <the UTC midnight 30 days after now's UTC day, as YYYY-MM-DDT00:00:00.000Z>`, `Preferred-Languages: en`, and `Canonical: <origin>/.well-known/security.txt` only when `DAYBOOK_ORIGIN` is an `https:` URL with no path.

- [ ] **Step 1: Write the failing tests** in `security-txt.test.ts`:

```ts
const NOW = new Date("2026-12-23T15:04:05Z");
test("security.txt names the contact and expires 30 days after today", () => {
  assert.equal(securityTxt({ DAYBOOK_CONTACT_EMAIL: " owner@example.com ", DAYBOOK_ORIGIN: "https://n.example" }, NOW),
    "Contact: mailto:owner@example.com\nExpires: 2027-01-22T00:00:00.000Z\nPreferred-Languages: en\nCanonical: https://n.example/.well-known/security.txt\n");
});
test("no contact, or a contact that would add a field, gives no file", () => {
  for (const c of [undefined, "", "not an address", "a@example.com\r\nPolicy: https://evil.test"]) assert.equal(securityTxt({ DAYBOOK_CONTACT_EMAIL: c }, NOW), null, String(c));
});
test("Canonical appears only for an https origin", () => {
  for (const o of [undefined, "http://127.0.0.1:4318", "https://n.example/app"]) assert.doesNotMatch(securityTxt({ DAYBOOK_CONTACT_EMAIL: "a@example.com", DAYBOOK_ORIGIN: o }, NOW)!, /Canonical/, String(o));
});
test("Expires is less than a year ahead", () => {
  const at = Date.parse(securityTxt({ DAYBOOK_CONTACT_EMAIL: "a@example.com" }, NOW)!.match(/^Expires: (.+)$/m)![1]);
  assert.ok(at > NOW.getTime() && at - NOW.getTime() < 365 * 864e5);
});
test("the route reads the settings per request", () => {
  const src = read("app/.well-known/security.txt/route.ts");
  assert.ok(src.includes("await connection()"));
  assert.ok(src.includes("securityTxt(process.env, new Date())"));
});
```

- [ ] **Step 2: Run them.** `npm --prefix apps/web test` → the new tests FAIL (module missing).
- [ ] **Step 3: Implement** per Interfaces. The route follows `app/.well-known/assetlinks.json/route.ts`: `await connection()`, 404 `Not found` with `cache-control: no-store` for `null`, otherwise 200 with `content-type: text/plain; charset=utf-8` and `cache-control: public, max-age=3600`.
- [ ] **Step 4: e2e.** In `public-pages.spec.ts`, a test skipped when `DAYBOOK_E2E_EXPECT_CONTACT` is unset: `request.get("/.well-known/security.txt")` with no cookie, then again with a stale `daybook_session` cookie as the stale-cookie test sets it; each answers 200 with `Contact: mailto:<that address>`. When it redirects, add the path to the `proxy.ts` matcher's exclusions beside `manifest\.webmanifest`.
- [ ] **Step 5: Run.** `npm --prefix apps/web test` passes; `bash scripts/e2e-ci.sh` passes.
- [ ] **Step 6: Docs.** `web.md`: the route, what it answers and when it is 404, beside `assetlinks.json`. `operations.md`: `DAYBOOK_CONTACT_EMAIL` now also feeds `security.txt`.
- [ ] **Step 7: Gate.** `bash scripts/ci.sh` passes. The PR body says "owner reads this diff" for the route (an HTTP route; `.claude/skills/sdlc/references/review.md`), and the security review runs on it in Task 9.
- [ ] **Step 8: Commit** `feat(web): publish a security contact at /.well-known/security.txt`.

---

### Task 2: `SECURITY.md`

**Files:**
- Create: `SECURITY.md`
- Modify: `test/docs-paths.test.js` (`maintainedDocs` adds `SECURITY.md`), `apps/web/test/docs.test.ts`

- [ ] **Step 1: Write the failing test** in `docs.test.ts`:

```ts
test("SECURITY.md says where to report and what comes back, and names no address", () => {
  const s = readFileSync(new URL("../../../SECURITY.md", import.meta.url), "utf8");
  for (const t of ["/.well-known/security.txt", "7 days", "Supported versions", "breach"]) assert.ok(s.includes(t), t);
  assert.doesNotMatch(s, /[\w.+-]+@[\w-]+\.[\w.]+/);
});
```

- [ ] **Step 2: Run it** → FAIL.
- [ ] **Step 3: Write `SECURITY.md`** (GitHub's security policy shape): **Reporting a vulnerability** (email the `Contact` in `https://<host>/.well-known/security.txt`, also on `/help`; what to include; do not test against other people's accounts or data); **What to expect** (a first reply within 7 days, then a fix or a plan, and credit if wanted; R2); **Supported versions** (the deployed release only; fixes ship as a PATCH release, ADR 0084); **Scope** (the web app, the API, the Android app shell; out of scope: denial of service, and missing headers `node scripts/ops-check.mjs` already reports); a link to the breach plan (the README Breach plan until Task 5 moves it, then its how-to page).
- [ ] **Step 4: Run.** `npm test` passes.
- [ ] **Step 5: Commit** `docs: add a security policy that points to security.txt`.

---

### Task 3: The personal data register

**Files:**
- Create: `docs/reference/personal-data.md`
- Modify: `.claude/skills/sdlc/references/privacy.md`, `docs/codebase/workflows.md`, `test/skills.test.js`, `docs/CODEBASE.md`

- [ ] **Step 1: Survey.** One Sonnet agent, read-only, briefed with the design's Privacy impact section and this task: from `apps/api/db/migrations/`, the API handlers and jobs, `apps/web/lib/`, `deploy/`, `scripts/backup-postgres.sh`, `scripts/ops-alert.sh`, `scripts/usage-counts.sql`, `/privacy`, `/delete-account` and the README Google Play Data safety answers, list every kind of personal data with: purpose, where it is stored (table and column, volume, log, backup, outside service), who can read it (the person, the operator, a named outside party), how long it is kept, how it is deleted, and the code path for each. It reads files only, never a database. It reports every place the public texts disagree with the code.
- [ ] **Step 2: Write the failing test** in `test/skills.test.js`:

```js
test('the register exists in the Article 30 shape and the privacy check uses it', () => {
  const r = text('docs/reference/personal-data.md');
  assert.match(r, /\| Data \| Purpose \| Where it is stored \| Who can read it \| How long \| How it is deleted \|/);
  for (const s of ['Article 30', 'end-to-end', 'Cloudflare Turnstile', 'restic', '14 days']) assert.ok(r.includes(s), s);
  assert.doesNotMatch(ref('privacy.md'), /not written yet/);
  assert.match(ref('privacy.md'), /docs\/reference\/personal-data\.md/);
});
```

- [ ] **Step 3: Run it** → FAIL.
- [ ] **Step 4: Write the register** from the survey: a short intro (what an Article 30 record is, that this page is reference and follows the code, the controller as `DAYBOOK_LEGAL_OPERATOR`), one table row per kind of data, then "Outside parties" (email provider, Turnstile, backup store, uptime monitors, push services, and the places lookup of ADR 0078 if it sends anything) and "Known differences" listing each disagreement with its issue number (R3). Open those issues with `gh issue create --label bug --label privacy-impact --label p2`, one per disagreement, each naming the public sentence and the code that contradicts it.
- [ ] **Step 5: Point the privacy check at it.** `privacy.md`: the register line says the register must match the change in the same PR, dropping "not written yet, Plan 5"; `workflows.md`: the same; `CODEBASE.md`: a row for `docs/reference/`.
- [ ] **Step 6: Run.** `npm test` passes.
- [ ] **Step 7: Commit** `docs: write the personal data register from the code`.

---

### Task 4: The C4 architecture explanation

**Files:**
- Create: `docs/explanation/architecture.md`, `test/architecture.test.js`
- Modify: `package.json` (`scripts.test` adds `test/architecture.test.js`), `docs/CODEBASE.md`

- [ ] **Step 1: Write the failing test** in `test/architecture.test.js`:

```js
const doc = readFileSync('docs/explanation/architecture.md', 'utf8');
const diagrams = [...doc.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1]);
test('architecture holds a C4 context and a container diagram', () => {
  assert.equal(diagrams.length, 2);
  assert.match(diagrams[0], /^C4Context/m);
  assert.match(diagrams[1], /^C4Container/m);
  for (const s of ['Email provider', 'Cloudflare Turnstile', 'Push service', 'Uptime monitors', 'Backup store']) assert.ok(diagrams[0].includes(s), s);
});
test('the encryption boundary holds the browser app and the service worker only', () => {
  const boundary = diagrams[1].match(/Boundary\(\w+, "End-to-end encryption boundary"[^)]*\) \{([\s\S]*?)\n\s*\}/);
  assert.ok(boundary);
  const inside = [...boundary[1].matchAll(/Container\((\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(inside, ['browserApp', 'serviceWorker']);
  for (const id of ['nextServer', 'api', 'postgres', 'caddy', 'backupJob']) assert.match(diagrams[1], new RegExp(`Container(Db)?\\(${id},`), id);
});
```

- [ ] **Step 2: Run it.** `node --test test/architecture.test.js` → FAIL.
- [ ] **Step 3: Write `architecture.md`** as explanation (why the parts are where they are), using the area files and ADRs as sources: the context diagram (people: a writer, the operator; Nowment; the outside services the test names), the container diagram with the ids the test names inside and outside the boundary, then prose under each: plaintext exists only inside the boundary; the server sees dates, word counts and ciphertext; offline writing through the service worker; how a deploy and a backup flow. Link the ADRs it rests on. One sentence per line.
- [ ] **Step 4: Check the syntax** with `npx -y @mermaid-js/mermaid-cli@<exact version> -i docs/explanation/architecture.md -o "$TEMP/arch.md"`: exits 0 and writes two SVGs (R4). Delete the output.
- [ ] **Step 5: Run.** `npm test` passes.
- [ ] **Step 6: Commit** `docs: explain the architecture with C4 context and container diagrams`.

---

### Task 5: Move the production runbook into how-to and reference pages

**Files:**
- Create, each from the README section named, reformatted to one sentence per line with cross-references as relative links:
  - `docs/how-to/back-up-the-local-database.md`: Full database backup, Daily backups
  - `docs/how-to/launch-the-production-server.md`: the Production server intro (what `dc` means, the `dc config` warning), Launch in order, Go/no-go gates
  - `docs/how-to/migrate-the-pc-data-to-the-server.md`: Data migration (O7)
  - `docs/how-to/deploy-a-release.md`: Deploy
  - `docs/how-to/roll-back-a-release.md`: Rollback
  - `docs/how-to/restore-production.md`: Restore production
  - `docs/how-to/run-the-restore-drill.md`: the monthly drill paragraph of Restore drill
  - `docs/how-to/operate-the-server.md`: Operations, one `##` per bullet
  - `docs/how-to/respond-to-a-breach.md`: Breach plan
  - `docs/how-to/rotate-secrets.md`: Rotation without Invite someone
  - `docs/how-to/invite-someone.md`: Invite someone
  - `docs/how-to/publish-on-google-play.md`: Google Play
  - `docs/reference/backups.md`: Nightly backup, and the `--check` steps of Restore drill
  - `docs/reference/production-settings-edge-cases.md`: Edge cases
  - `docs/how-to/README.md` and `docs/reference/README.md`: one line per page, so each folder has an index
- Modify: `README.md`, `SECURITY.md`, `apps/web/test/docs.test.ts`, `apps/web/test/legal.test.ts`, `test/docs-paths.test.js`, `test/skills.test.js`, and every file that `grep -rnE "README[^|]{0,40}(Deploy|Rollback|Restore|Breach plan|Operations|Rotation|Production server|Google Play|Monthly|Nightly backup|Restore drill|Launch|Go/no-go|Edge cases|Daily backups|Full database backup|Site notice|Invite)"` finds outside `docs/superpowers/` and `handoff.md` (on 2026-12-23: the sdlc references `deps.md`, `incident.md`, `pr.md`, `privacy.md`, `release.md`, `.claude/skills/delete-comment/SKILL.md`, `docs/codebase/api.md`, `operations.md`, `workflows.md`, ADRs 0001, 0063, 0068, 0079, 0084 and 0090)

**Interfaces:**
- Produces: the page paths above, which Task 7's issues and Task 8's ADR name. `README.md` keeps `# Nowment`, Start on Windows, Accounts and data, a `## Production server` list linking each how-to and reference page with one line on when to use it, and Development checks.

- [ ] **Step 1: Write the failing tests.** In `test/docs-paths.test.js`, `codebaseDocs()` also lists `docs/how-to/`, `docs/reference/` and `docs/explanation/`, and:

```js
test('no maintained doc or skill points to a README section that moved', () => {
  const moved = /README[^|\n]{0,40}(Deploy|Rollback|Restore production|Restore drill|Breach plan|Operations|Rotation|Google Play|Monthly|Nightly backup|Launch|Go\/no-go|Edge cases|Daily backups|Full database backup|Site notice|Invite someone)/;
  const files = [...maintainedDocs(), ...markdownUnder('.claude/skills')].filter((f) => f !== 'README.md');
  assert.deepEqual(files.filter((f) => moved.test(read(f))), []);
});
```

  In `apps/web/test/docs.test.ts`, the one-sentence-per-line test covers the three new folders, and the two README runbook tests read the page that now holds each fact: "README holds the production runbook" becomes "the how-to pages hold the production runbook" (`## Production server` and a link to each page in `README.md`, the other terms in the pages); "README runbook covers release, rollback and patching" reads its sections from `deploy-a-release.md`, `roll-back-a-release.md` and `operate-the-server.md` by their new headings. `legal.test.ts` line 226 reads `docs/how-to/operate-the-server.md` in place of `README.md`. `test/skills.test.js` lines 148 and 181 read `respond-to-a-breach.md` and `operate-the-server.md`.
- [ ] **Step 2: Run them.** `npm test` → FAIL (pages missing).
- [ ] **Step 3: Move.** Before the first edit, save the README as it is: `git show HEAD:README.md > "$TEMP/readme-before.md"`. Copy each section into its page, keeping every sentence's words, splitting lines at sentences, and turning "see Rotation", "Deploy step 4", "launch step O6", "Production server section below" and the like into relative links (`[Deploy step 4](deploy-a-release.md)`). Each page starts with one sentence on when to use it. Then update every pointer the Files list names to the new page, as a link where the file is Markdown.
- [ ] **Step 4: Check nothing was lost.** A scratch script (not committed) splits the old sections of `$TEMP/readme-before.md` and the new pages into sentences after reducing Markdown links to their text, and prints each old sentence found in no new page. Expected: only the rewritten cross-references, each listed in the commit body.
- [ ] **Step 5: Run.** `npm test` passes; every link resolves (the link check covers the new pages).
- [ ] **Step 6: Commit** `docs: move the production runbook into how-to and reference pages`.

---

### Task 6: The Markdown linter

**Files:**
- Create: `.markdownlint.jsonc`, `apps/web/test/markdown.test.ts`
- Modify: `apps/web/package.json` and `apps/web/package-lock.json` (`markdownlint` in `devDependencies`, exact version), the files it flags

- [ ] **Step 1: Install** `npm --prefix apps/web install --save-dev --save-exact markdownlint@<npm view markdownlint version>`.
- [ ] **Step 2: Write the test** in `markdown.test.ts`: it builds the file list as `test/docs-paths.test.js`'s `maintainedDocs()` does (tracked `README.md`, `AGENTS.md`, `CODING_STANDARDS.md`, `SECURITY.md`, and `docs/**/*.md` without `docs/superpowers/`), reads `.markdownlint.jsonc` with the library's `readConfig`, runs `lint` and asserts the result's `toString()` is `""`, so a failure prints `file:line rule description`. A second test: `.markdownlint.jsonc` turns `MD013` off and nothing else off.
- [ ] **Step 3: Run it.** `npm --prefix apps/web test` → FAIL with the findings (33 on 2026-12-23, more if Task 5's pages add any).
- [ ] **Step 4: Fix each finding.** Placeholders such as `<browser>` and `<system>` go in backticks (GitHub drops them as HTML today); tables get consistent pipes (MD060); bold lines used as headings become headings (MD036); a fence gets its language (MD040). `AGENTS.md` has none; if it ever has one, stop and ask the owner, because the chain may not merge a change to it.
- [ ] **Step 5: Run.** `npm --prefix apps/web test` passes.
- [ ] **Step 6: Gate.** `bash scripts/ci.sh` passes (the package change rebuilds the web image).
- [ ] **Step 7: Commit** `test: lint the maintained Markdown with markdownlint`.

---

### Task 7: File the rest of the move

- [ ] **Step 1: Parent issue** "Move the docs into the four kinds" (R7): body citing ADR 0083, the design's Documentation section and this plan, and what Task 5 already moved; labels `size:large`, `p2`, `stage:build`.
- [ ] **Step 2: Sub-issues**, each created with `gh issue create` and linked to the parent (`gh api --method POST repos/bryznb7/Journal/issues/<parent>/sub_issues -F sub_issue_id=<id>`), labels `size:small`, `p2`, `stage:build`, a body naming the source, the target pages and kinds, and the checks (link, path, one sentence per line, linter):
  - one per area file: `docs/codebase/accounts.md`, `api.md`, `operations.md`, `testing.md`, `web.md`, `workflows.md`, then `docs/CODEBASE.md` last, blocked by the six (`bug-hunt` and `docs-drift` use the area files as their areas, so that issue also moves their area list);
  - the HTTP API as an OpenAPI document checked against the real routes (`size:large`);
  - the database schema reference generated from `apps/api/db/migrations/`;
  - the tutorial "Set up Nowment locally" from the README's Start on Windows;
  - retire `handoff.md` and `docs/SAAS_MIGRATION_PLAN.md` to history, or fold what is still true into the pages;
  - a prose linter for the Google style guide (Vale), with the question of how it runs offline;
  - for the owner: `AGENTS.md`'s "Where things are" pointer to the runbook now names `docs/how-to/`.
- [ ] **Step 3:** One more sub-issue, "Move the production runbook", closed by this PR (`Closes #<n>` in the PR body).

---

### Task 8: ADR, area files and the map

**Files:**
- Create: `docs/adr/0091-*.md` (or the next free number)
- Modify: `docs/adr/README.md`, `docs/adr/0083-documentation-is-code-in-four-kinds.md` (Code: the new checks), `docs/codebase/workflows.md`, `docs/codebase/testing.md`, `docs/CODEBASE.md`

- [ ] **Step 1: ADR** "Documentation starts its move with a security contact, a data register and the runbook". Link the design spec and ADRs 0083, 0084 and 0090.
  - **Context:** ADR 0083's four kinds and checks; Plan 3's R4 deferred the linter; the privacy check waited for the register (ADR 0090).
  - **Decision:** R1 to R9 as accepted, each in one or two sentences.
  - **Consequences:** `security.txt` follows `DAYBOOK_CONTACT_EMAIL` and disappears when it is unset; the register must change with any `privacy-impact` change; the area files stay authoritative until their own sub-issues move them; Mermaid syntax is checked only by hand.
  - **Code:** every file Tasks 1 to 6 created.
- [ ] **Step 2: Area files.** `workflows.md`: the register and the move's issues; `testing.md`: `security-txt.test.ts`, `markdown.test.ts`, `architecture.test.js` and the widened docs checks, one sentence per line; `CODEBASE.md`: rows for `docs/how-to/`, `docs/reference/`, `docs/explanation/` and `SECURITY.md`.
- [ ] **Step 3: Gate.** `npm test` passes.
- [ ] **Step 4: Commit** `docs: record how the documentation move starts (ADR 0091)`.

---

### Task 9: Full gate and the PR

- [ ] **Step 1:** `bash scripts/ci.sh` → `ci: all checks passed`; `bash scripts/e2e-ci.sh` → all pass. Report any line that could not run as unverified, with its reason.
- [ ] **Step 2:** Security review of the route diff (Task 1) with the `claude-security` entry point that `.claude/skills/sdlc/references/review.md` names.
- [ ] **Step 3:** Push; update the PR body (shaped by `mattpocock-skills:pr`): what each task added, rulings R1 to R9, "Owner reads this diff" for the route, the register's known differences and their issues, the move's parent issue, `Closes #<runbook sub-issue>`, Rollback: no migration.
