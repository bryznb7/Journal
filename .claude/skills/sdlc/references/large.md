# Large path

For a change that needs several sessions, or splits into separately shippable pieces.
The change lives on a parent issue; each piece ships as a ticket, a sub-issue with its own branch and pull request.
Move the parent's stage label at the end of each step: `gh issue edit <n> --add-label <next stage> --remove-label <current stage>`.

Steps 2 to 5 run in one unbroken context.
Resuming at design, spec or tickets first rebuilds that context: read the parent's body and every `/sdlc` comment, then the `GLOSSARY.md` terms and ADRs they name.

1. **Intake**: a large change always has a parent issue; create one with `gh issue create` when there is none. It gets `size:large`, a priority and `stage:requirements` ([sizing.md](sizing.md)). When someone other than the owner opened it, follow `mattpocock-skills:triage` on it first. Ask the privacy questions in [privacy.md](privacy.md).
2. **Requirements**: follow `mattpocock-skills:grill-with-docs`, which invokes `mattpocock-skills:grilling` and `mattpocock-skills:domain-modeling`. As decisions land, add terms to `GLOSSARY.md` and add or amend ADRs in `docs/adr/`, each with its row in `docs/adr/README.md`. It is done when every behaviour the change adds is unambiguous.
   **Gate: the owner approves the requirements.**
   Then comment the requirements summary on the parent (`gh issue comment <n> --body-file -`): the decisions, the terms added to `GLOSSARY.md`, the ADRs written. Move to `stage:design`.
3. **Design**: invoke `mattpocock-skills:prototype` when a question needs a runnable answer (state, logic, a UI to see). Invoke `mattpocock-skills:codebase-design` to choose the test seams, as high and as few as possible. When the change touches anything on [review.md](review.md)'s security list, write a threat check: what an attacker or a bug could expose, and what stops it. Comment the design on the parent: the chosen seams, the threat check when written, and what any prototype taught. Move to `stage:spec`.
4. **Spec**: follow `mattpocock-skills:to-spec`, with the design comment's seams as its seams. Publish the spec as the parent's body (`gh issue edit <n> --body-file -`) in place of a new issue. Ask the privacy questions in [privacy.md](privacy.md) again, against the spec.
   **Gate: the owner approves the spec.**
   Move to `stage:tickets`.
5. **Tickets**: follow `mattpocock-skills:to-tickets`, with the parent's spec as its source. Publish each ticket as a sub-issue of the parent (`gh issue create --parent <n>`) with native blocking links (`docs/agents/issue-tracker.md`, **Blocking**). These rules shape the breakdown:
   - A ticket that adds a database migration blocks the next ticket that adds one, because migrations are numbered in sequence.
   - When users must not see the feature until it is whole, the first ticket creates its flag, the last ticket turns it on, and a follow-up ticket removes it (`CODING_STANDARDS.md` standard 10).
   - The ticket that carries out the change to personal data gets `privacy-impact` when the parent has it.
   Label each ticket `size:small` (or `size:bug` when it fixes something broken), the parent's priority and `stage:build`: `gh issue edit <ticket> --add-label "size:small,<priority>,stage:build"`. Tickets `/sdlc` creates are never triaged. Move the parent to `stage:build`.
6. **Build**: hand out every ready ticket. A ticket is ready when it is at `stage:build` and each blocker's pull request has merged: each blocker (`gh api repos/{owner}/{repo}/issues/<ticket>/dependencies/blocked_by --jq '.[].number'`) is closed or at `stage:release` or `stage:done`. List the tickets with `gh api repos/{owner}/{repo}/issues/<n>/sub_issues --jq '.[] | {number, state, labels: [.labels[].name]}'`.
   - **Inside Orca** (`ORCA_TERMINAL_HANDLE` or `ORCA_CLI_COMMAND` is set), this session is the coordinator. Invoke the `orchestration` skill and hand each ready ticket to a worker in its own worktree, on branch `bryznb7/<ticket>-<slug>` from `origin/main`. Brief each worker with the ticket number and the instruction to follow `.claude/skills/sdlc/references/ticket.md`, at Opus high effort at most, never Fable. Leave "let coordinators approve worker permissions" off, so every permission request reaches the owner. Run one migration ticket at a time. When a worker hands back its pull request, tell the owner it waits for their merge. When the owner confirms a merge, set that ticket to `stage:release` ([pr.md](pr.md) step 5) and hand out the tickets it unblocked.
   - **Outside Orca**, tickets run one at a time: name the next ready ticket and tell the owner to run `/sdlc #<ticket>` in a fresh session, then stop. The owner runs `/sdlc #<n>` again after that ticket merges.
   It is done when every ticket has merged: each is closed or at `stage:release` or `stage:done`. Move the parent to `stage:retro`.
7. **Retro**: follow `mattpocock-skills:retro` over the change's sessions: the one that ran steps 2 to 5 and each ticket's. Turn each suggestion into a deterministic check, or into a `CODING_STANDARDS.md` entry when it is a judgement call. Propose each as its own tiny change on its own branch, `bryznb7/retro-<n>-<slug>`, through [tiny.md](tiny.md).
   **Gate: the owner approves each suggestion**, at tiny.md's Show the change step.
   Then set the parent to `stage:done`. Close it (`gh issue close <n>`) once every sub-issue is closed; [release.md](release.md) closes each ticket after its deploy. While a ticket is still open, leave the parent open at `stage:done` and tell the owner that `/sdlc #<n>` closes it after the last ticket's deploy.
