# Unattended run

Builds and merges the tickets of one large change while the owner is away, with an Orca session as the coordinator.
It starts by itself: [large.md](large.md) step 5 asks for the **mandate** below in the same question as the ticket breakdown, and a yes to both goes straight on to Build with no further command.
When the owner approves the breakdown alone, large.md step 6 runs with all its gates.
The mandate replaces the owner's answer at the gates it names, and nothing else in large.md step 6.

`/sdlc #<parent>` resumes a run that was cut off, at step 3 and under the mandate recorded on the parent.
That record is a comment from the owner's GitHub account with no morning report after it.
Each ticket goes on where its label, its branch and its pull request say it stopped.

## 1. Ready for the night

Check each of these before asking for the mandate, so the question promises only what can happen, and put what the owner has to change in the same message:

- the PC is on mains power and does not sleep; Orca and Docker Desktop are open;
- `gh auth status` succeeds, and the parent's `docs:` pull request has merged, because no ticket is ready before that;
- the Actions minutes left cover the pull requests to come, counted as below;
- free memory sets how many workers run at once: with about 2.4 GB free, the run of #177 kept two or three going, one heavy step at a time.

**Minutes used this month**: `gh api 'users/{owner}/settings/billing/usage?year=<y>&month=<m>' --jq '[.usageItems[] | select(.unitType == "Minutes") | .quantity] | add'`, against the plan's 3,000.
**Minutes one pull request needs**: its full run plus the runs on `main` after its merge, `CI` and `Release`. GitHub rounds each job up to a minute, so add up a recent run of each kind with `gh api 'repos/{owner}/{repo}/actions/runs/<run id>/jobs' --jq '[.jobs[] | select(.conclusion != "skipped") | ((.completed_at | fromdate) - (.started_at | fromdate)) / 60 | ceil] | add'`.
The allowance resets at 00:00 UTC on the first of the month.
When the minutes run short, say how many tickets they cover: the others end the run parked, built and waiting for the owner's merge or a new mandate.

## 2. Mandate

The mandate is the owner's one answer that stands in for later ones.
Ask for it in the same question as the ticket breakdown, naming the tickets and each of these the change needs, so the owner can grant some and decline others:

- running the security scans without a cost question;
- the destructive test commands, with the exact throwaway project names they may delete, because Claude Code's safety check refuses them until the owner has approved those names;
- starting a ticket before its blockers have merged: on the parts that do not depend on them, or locally on top of their finished, unmerged branches, which keeps the chain going when merges have to wait. Name the cost: merge conflicts, and a fix found late is carried through every branch above it;
- merging the pull requests of the named tickets under step 4.

The mandate covers what the owner granted, for those tickets, and ends with the run. A gate it does not grant stays the owner's: without the merges, each finished pull request waits for them.

Once large.md step 5 has published the tickets, record the mandate: comment on the parent with the owner's exact words, the ticket numbers, what was granted and the merge conditions.
Build starts when that comment exists.

Always the owner's, whatever the mandate says: a release, with the release pull request, a deploy, a data move, anything on a stack with real data, deleting the only copy of data, repository settings, and any other pull request. The rest of `AGENTS.md` "Owner's calls" holds too.

## 3. Build

First tell the other open sessions on this repository, through the `orca-cli` skill, which tickets and files the run changes, the minutes it needs, its lock folder and the questions the owner already has, and ask them to hold back pushes and heavy work.
A handoff carries facts, never permission.

Hand out ready tickets as large.md step 6 says, with these additions to each worker's brief:

- **One push**: commit locally, finish verify and review, then report. The coordinator reads the minutes again and says when to push, because every push is a CI run.
- **One heavy step at a time**: the workers share a lock folder for the full checks, Compose stacks and Playwright. `mkdir` takes the lock, a file in it names the ticket, and a worker removes only its own lock, on failure too.
- **Blocked means stop**: when a permission check refuses a command, report the command and the message. The owner answers it.
- **Previous release beside the owner's stack**: `scripts/e2e-ci.sh` runs there, but `scripts/n1-compat.sh` runs the previous release's own copy of it, which refuses to start when that release is v1.1.1 or older. Run its suite on a throwaway project the mandate names, which is then a test target beside those [verify.md](verify.md) allows, and report the script itself as unverified.
- **Leftovers**: name in the report what the ticket leaves for another one. The coordinator comments it on that ticket and puts it in its brief.

A ticket whose blockers are still open may start early only when the mandate says so, and only in the way it says.
On top of an unmerged branch, it is cut from that branch in place of `origin/main` and reviewed from there; it is not pushed until that branch has merged, and then brings in `origin/main` and repeats verify and review.

## 4. Merge

Only for a ticket whose merge the mandate grants. One pull request at a time, blockers first. Merge when all four hold:

1. The branch contains the current `origin/main`, and verify passed on that commit.
2. The code review is done, and the security review too where [review.md](review.md) asks for it, with no confirmed finding above low open. **Security review not run** does not pass.
3. CI's `result` check passed on the head commit, read as [pr.md](pr.md) step 4 says.
4. Nothing in the ticket waits for the owner.

Merge with `gh pr merge <number> --merge --match-head-commit <sha>`, so a later push cannot slip in.
Then set the ticket to `stage:release`, wait for CI on `main`, and hand out what it unblocked.
When CI on `main` fails, merge nothing more until a fix has passed. A fix in a pull request of its own is outside the mandate, so the owner merges it.

"Owner reads this diff" moves to one reading before the release: add its files to the list in step 6.

## 5. Park

When a ticket needs the owner, park it: comment the question on the ticket, leave its branch as it is, and go on with every ticket that does not depend on it, or that the mandate lets start before it merges.
Park on a finding or failure that needs a decision, a case the spec does not cover, a refused command, a change of scope or spec, used-up Actions minutes, and a check that fails twice for the same reason.

Check the facts behind each question and ask them together, each with a recommended answer: during the run when the owner is there, otherwise in the morning report.
An answer that arrives during the run puts its ticket back in Build.

The run ends when every ticket is merged or parked.
A ticket still parked then goes on through large.md step 6 with its gates, or under a new mandate.

## 6. Morning report

End with one message, and comment the same text on the parent, which records that the mandate has ended:

- each ticket: merged, parked or not started, with its pull request;
- each question that waits, with a recommended answer;
- the checks and scans, as passed, failed or unverified, with numbers and cost;
- the files the owner reads before the release, by risk;
- what did not change: the release, the deploy and the live stack.
