# Sizing

Propose a size, give the one-line reason, and wait for the owner to approve or override it.
That answer is the size gate.

| Size | Example | Path |
|---|---|---|
| `size:tiny` | Wording or a colour: no change in behaviour | Show the change, owner says yes, verify, pull request |
| `size:small` | One feature behaves differently; one session | Short interview, plan, test-first build, verify, review, pull request |
| `size:large` | Several sessions or several areas | The full cycle, with one pull request per ticket |
| `size:bug` | Something is broken | A test that goes red on the bug, root-cause fix, verify, review, pull request |
| `size:improve` | Upkeep from an architecture survey or a sweep | The picked item continues at its own size |
| `size:deps` | Dependency upkeep | Each Dependabot pull request checked and recommended |
| `size:incident` | The live site is broken or users' data is at risk now | Stabilise, fix, tell users, postmortem |

## Rules

- **Behaviour decides tiny**: a change that alters what anyone observes, however short the diff, is `size:bug` or `size:small`; tiny is wording or a colour only.
- **Step up** when the change touches the schema, sign-in or encryption, spans more than one area, or needs more than one session. Propose the larger size and its reason at the gate.
- **Issues**: tiny and small changes need no issue unless the owner wants one. When the change has an issue, set its labels once the size is approved: `gh issue edit <n> --add-label "<size>,<priority>,stage:build"`, with priority `p1` (broken for users, security, data at risk), `p2` (this month) or `p3` (someday), and replace any earlier `size:*` or `stage:*` label.
