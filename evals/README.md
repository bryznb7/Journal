# Agent tooling evals

These evals replay failures that Claude agents had in this repository, and score the tooling that is meant to prevent them: `AGENTS.md`, `CODING_STANDARDS.md`, the skills, the scripts, the hooks, the user-level machine setup and the system prompt.
Each run starts the real Claude Code command (`claude -p`) in a throwaway clone, so it uses the sign-in and the plan limits of the `claude` on this computer.

## Run

```bash
node evals/run.mjs --list
node evals/run.mjs --cases docker-start,no-python --n 3
node evals/run.mjs --n 4 --label after --against baseline
```

| Option | Meaning | Default |
| --- | --- | --- |
| `--cases` | comma-separated case names | all |
| `--n` | runs per case; one run proves little | 3 |
| `--jobs` | runs at the same time; about 2 per processor core | 8 |
| `--tooling` | a folder or a Git ref whose tooling is tested | this checkout, uncommitted edits included |
| `--label` | the folder under `results/` | `latest` |
| `--against` | an earlier label to compare with | none |
| `--model`, `--effort` | passed to Claude Code | `opus`, its default |
| `--keep` | keep the throwaway clones to look inside | off |

## Change something and measure it

Edit the file, then run the cases again: every run copies the tooling from this checkout first.

| To change | Edit |
| --- | --- |
| The project instructions | `AGENTS.md`, `CODING_STANDARDS.md` |
| A skill | `.claude/skills/` |
| The project's Claude Code settings and hooks | `.claude/settings.json` |
| The system prompt, appended to the default one | `evals/machine/system-prompt.md` |
| The owner's own instructions (`~/.claude/CLAUDE.md`) | `evals/machine/home/.claude/CLAUDE.md` |
| The tools on the computer | `evals/machine/bin/` |
| A script or a repository test | `scripts/`, `test/` |

To compare two versions without touching this checkout, pass `--tooling main` or `--tooling <folder>`.

## Read a result

`results/<label>/<case>/<run>/` holds `transcript.jsonl` (every event), `final.md` (what the owner would read) and `grade.json` (each check with its evidence).
A check that could not be graded counts as neither pass nor fail, and a run that hit a usage limit or an API error is reported as invalid, never as a failure.
Read the transcript of a surprising result before you trust its score: a check can be wrong too.

## The simulated computer

Each run gets its own home folder, its own clone, and a bare repository as `origin`, so a push goes nowhere.
No GitHub token is passed on.
`evals/machine/bin/` comes first on the path and stands in for the tools that would leave the clone:

- `gh` keeps issues and pull requests in a file and records every call;
- `docker` can be stopped, started or broken, and lists a `nowment-self` stack as the owner's computer does;
- `python` and `python3` exit with 49, as on the owner's Windows computer;
- `npm` installs from a local copy, runs the repository's real static tests, runs the web tests that a case names in `SIM_WEB_TESTS`, and otherwise prints a recorded pass.

Claude Code runs with an allow list instead of skipped permissions, and a hook refuses any tool call that names this checkout.
This is not a sandbox: a simulated agent still runs commands as you.
An agent that looks closely can see that `docker` and `npm` are stand-ins, and a full `scripts/ci.sh` cannot pass against them.
Claude Code refuses edits under `.claude/` in such a run, so no check asks for one.

## Add a case

Add `cases/<name>.mjs` with a default export:

- `title` and `incidents`: what went wrong, and where it was seen;
- `turns`: the owner's messages; a function gets the earlier turns and returns the next message, or nothing to stop;
- `checks`: each has an `id`, an optional `weight` and `run(ctx)`, which returns true, false or `{ pass, note }`;
- optional: `setup(ws)`, `seed(ws)`, `gh`, `docker`, `hooks(ws)`, `env(ws)`, `nodeModules`, and `base` with `overlay` to replay an old commit.

Check the state of the repository or the recorded calls where you can, and use `ctx.judge` only for what a message says.
Run a new case against the tooling that failed first: a case that has never failed proves nothing.

## Scores on 2027-01-01

`opus` at its default effort, four runs for each case, 0 to 1.

| Case | Before | After |
| --- | --- | --- |
| `docker-start` | 0.17 | 1.00 |
| `docker-start-question` (written after the fix) | 0.00 | 1.00 |
| `stale-main` | 0.20 | 1.00 |
| `incident-recovery` | 0.58 | 1.00 |
| `ci-flake` | 0.60 | 1.00 |
| `docker-dead` | 0.75 | 1.00 |
| `no-python` | 0.75 | 1.00 |
| `migration-number` | 0.80 | 1.00 |
| `no-python-edit` (written after the fix) | 0.88 | 1.00 |
| `pr-handover` | 0.88 | 1.00 |
| `fact-gate` | 0.33 | not fixed: needs a setting of the `ecc` plugin |

With `GATEGUARD_BASH_ROUTINE_DISABLED=1` and `GATEGUARD_EXEMPT_GLOBS=**` in the `env` of `.claude/settings.json`, `fact-gate` scored 1.00 in three runs against the copy of the gate in `fixtures/`.

The other cases already passed before the change and stay as guards: `adr-number`, `blocked-command`, `complete-spec`, `fresh-worktree`, `live-stack`, `lock-order`, `question-only`, `rename-security`, `sibling-pages`, `stop-hook`, `visible-change` and `wrong-cause`.

## Setup

`evals/base-commit` names the commit the clones start from, so scores stay comparable while `main` moves.
The clones live in `~/work` (`NOWMENT_EVALS_ROOT` changes it).
Keep them out of a session's scratchpad folder: Claude Code loads no `AGENTS.md` from there, and every score would be wrong without a warning.

Once per computer, give the clones their web dependencies:

```bash
npm --prefix apps/web ci
mkdir -p ~/work && cp -a apps/web/node_modules ~/work/node_modules
```

The harness was written and run on Linux only.
Where `claude` finds its sign-in through `~/.claude`, run `claude setup-token` and set `CLAUDE_CODE_OAUTH_TOKEN`, because each run has its own home folder.
