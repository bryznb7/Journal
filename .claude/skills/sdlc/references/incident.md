# Incident path

For an incident: the live site down or degraded (failing saves, failing sign-in, a bad deploy), or personal data suspected exposed.
Stabilise first; the cause can wait until users are safe.

Deploying, rolling back, setting `DAYBOOK_NOTICE` on the server and emailing users are the owner's: propose each one and guide it.
Each step that decides or confirms something is recorded as a `/sdlc` comment on the incident issue (`gh issue comment <n> --body-file -`), so `/sdlc #<n>` goes on at the first step not recorded.
Keep journal text, email addresses and tokens out of the issue and its comments.

1. **Open the issue**: pick up the open one (`gh issue list --label size:incident --state open`), or create it with `gh issue create --label "size:incident,p1,stage:build"`, saying what is broken and since when. An issue that already exists gets the same labels, in place of any other `size:*`, `stage:*` or priority label.
2. **Classify** it as an outage or a data breach, and record which.
   - **Outage**: go on to step 3.
   - **Data breach**: in place of steps 3 and 4, follow the README "Breach plan" with the owner, in its order and by its deadlines; then go on to step 5. When closing the hole takes a code change, it ships by the fix in steps 3 and 4.
3. **Stabilise**: read what production runs with `node scripts/sdlc-release.mjs deployed`. When it exits 1, no deploy is recorded: ask the owner what runs. Then propose the faster of two ways back, with what each one costs:
   - **Rollback** to the previous release, by [release.md](release.md) "Rollback". Before the first recorded release, the README "Rollback" exception applies.
   - **Fix**: the smallest change that ends the incident, by [bug.md](bug.md), with [hotfix.md](hotfix.md) deciding its base branch. Ask the privacy questions in [privacy.md](privacy.md).

   For an outage, draft the step 6 notice now, so users hear while it lasts.
   **Gate: the owner chooses** rollback or fix.
4. **Ship** the choice.
   - **Rollback**: once the owner confirms it ran, record it by [release.md](release.md) "Rollback". The cause still needs its fix: open a `size:bug`, `p1` issue for it, and tell the owner that the next release waits for that fix.
   - **Fix**: verify as usual ([verify.md](verify.md)). When waiting for e2e would prolong the outage, the owner may decide to merge the fix pull request while CI's `e2e` is still pending: [pr.md](pr.md)'s ready check then reports e2e **unverified** instead of waiting, and the pull request body says that it was the owner's decision. The release still runs e2e, in the base branch's CI and before the image build, so rollback stays the fast way back. The pull request carries `Refs #<n>`, and it reaches production by [release.md](release.md), with its deploy gate; release.md leaves the incident issue open for steps 5 to 7.
5. **Confirm recovery**: ask the owner for the host, run `node scripts/ops-check.mjs https://<host>`, and ask the owner whether what users saw is gone. While either says no, go back to step 3.
6. **Tell users**.
   - **Outage**: give the owner the text for `DAYBOOK_NOTICE` and the steps in the README "Operations", "Site notice". While it lasts it says what is affected, that drafts stay on the device and retry, and when it is expected back. Then a short "resolved" note replaces it for a day.
   - **Data breach**: draft the email to affected users, by the Breach plan's rules and deadlines; the owner sends it.
7. **Write the postmortem**, blameless, within two days, as a comment on the incident issue: what users saw, the timeline, the root cause, why no check caught it, and the follow-ups. Each follow-up (a check, a test, a runbook change) gets its own issue. When the postmortem is posted and every follow-up has its issue, set `stage:done` in place of the current stage (`gh issue edit <n> --add-label stage:done --remove-label <current stage>`) and close the issue (`gh issue close <n>`).
