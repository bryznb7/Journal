# Preflight

Run the checks in order, before sizing or any change: every check for a request in words or a resumed issue, and only those named in SKILL.md "Arguments" for the other arguments.
An incident (`/sdlc incident`, or a resumed `size:incident` issue) runs only step 4 before [incident.md](incident.md); steps 1, 2, 3 and 5 run only while a fix is being built, from the owner's **Fix** choice until its pull request merges (incident.md step 3 says when), so a rollback and the steps after recovery wait on GitHub alone.
A check that fails stops the run: report which one and what the owner can do, and wait.

## 1. Matt Pocock's plugin

The lifecycle is pinned to `mattpocock-skills` version **1.3.1**.

1. Read `$USERPROFILE/.claude/plugins/installed_plugins.json` (or `$HOME/.claude/...` where `USERPROFILE` is unset). Under `plugins`, the `mattpocock-skills@claude-plugins-official` entry gives the installed `version` and `installPath`. The cache folders are not a source of truth: old versions stay there.
2. When `version` is not `1.3.1`, three runs go on to step 3: `/sdlc deps`, a request that calls itself the plugin pilot, and a request that moves the pin. Every other run stops, names both versions and tells the owner that `/sdlc deps` handles the upgrade ([deps.md](deps.md)).
3. Confirm each skill below exists as `<installPath>/skills/*/<name>/SKILL.md` (the skills sit in category folders such as `engineering/` and `productivity/`). Stop and name any that is missing; only `/sdlc deps` names it and goes on, to take stock of what changed.

A skill whose frontmatter says `disable-model-invocation: true` cannot be invoked through the Skill tool: to follow it, read its `SKILL.md` at that path and carry out its steps.

| Path | Matt skills it uses |
|---|---|
| tiny | `pr` |
| small | `grilling`, `tdd`, `code-review`, `pr` |
| bug | `diagnosing-bugs`, `tdd`, `code-review`, `pr` |
| large | `triage`, `grill-with-docs`, `grilling`, `domain-modeling`, `prototype`, `codebase-design`, `to-spec`, `to-tickets`, `implement`, `tdd`, `diagnosing-bugs`, `code-review`, `pr`, `retro`, `writing-for-agents` |
| improve | `improve-codebase-architecture`, `codebase-design` |
| release | `wizard` |

Size is decided after preflight, so check the union of all the rows here.
Also confirm that `installed_plugins.json` lists a `claude-security@...` entry, which the review stage uses; when it is missing, say so: the security review will be reported as not run.

## 2. Repository setup

`docs/agents/issue-tracker.md` exists.
When it is missing, tell the owner to run `/setup-matt-pocock-skills`, and stop.

## 3. Clean working tree

For any change to files, `git status --porcelain --untracked-files=all` prints nothing.
When it prints paths, stop and list them; the owner commits, stashes or removes them, then runs `/sdlc` again.

## 4. GitHub

`gh auth status` succeeds before any step that reads or writes issues, labels or pull requests.
When it fails, stop and say so: the issue's state cannot be kept without it.

## 5. Branch

One branch carries one change and one pull request.

1. `git fetch origin`.
2. Resuming an issue: switch to that issue's branch, `bryznb7/<issue>-<slug>`.
3. A new change, when the current branch is `main`, or has commits ahead of `origin/main`, or has an open pull request (`gh pr list --head <branch> --state open`): create `bryznb7/<issue>-<slug>` (or `bryznb7/<slug>` with no issue) from `origin/main` with `git switch -c <branch> origin/main`.
4. A new change on a branch with nothing ahead of `origin/main` and no pull request (a fresh Orca worktree): work on it.
