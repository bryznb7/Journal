# Preflight

Run every check, in order, before sizing or any change.
A check that fails stops the run: report which one and what the owner can do, and wait.

## 1. Matt Pocock's plugin

The lifecycle is pinned to `mattpocock-skills` version **1.3.1**.

1. Glob `~/.claude/plugins/cache/*/mattpocock-skills/*/` and take the highest version folder.
2. If it is not `1.3.1`, stop: name the pinned and the installed version, and say that accepting a new version is a `/sdlc deps` step, which Plan 4 adds. Run nothing else.
3. Confirm that each skill the chosen path uses exists under that version's `skills/` folder. Stop and name any that is missing.

| Path | Matt skills it uses |
|---|---|
| tiny | `pr` |
| small | `grilling`, `tdd`, `code-review`, `pr` |
| bug | `diagnosing-bugs`, `tdd`, `code-review`, `pr` |

Size is decided after preflight, so check the union of all three rows here.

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

On `main`, create the work branch before the first change: `bryznb7/<issue>-<slug>`, or `bryznb7/<slug>` when the change has no issue.
On any other branch, work on the current branch.
