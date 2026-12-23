# Sizing

Propose a size, give the one-line reason, and wait for the owner to approve or override it.
That answer is the size gate.
Before it, for every size, ask the privacy questions in [privacy.md](privacy.md).
Before proposing a size for a new feature, read the newest comment on the open `Lifecycle measures` issue ([measures.md](measures.md)): when it shows 75% or more of the error budget used, say so and propose reliability work before the feature.

| Size | Example | Path |
|---|---|---|
| `size:tiny` | Wording or a colour: no change in behaviour | Show the change, owner says yes, verify, pull request |
| `size:small` | One feature behaves differently; one session | Short interview, plan, test-first build, verify, commit, review, pull request |
| `size:large` | Several sessions, or work that splits into tickets | The full cycle, with one pull request per ticket |
| `size:bug` | Something is broken | A test that goes red on the bug, root-cause fix, verify, commit, review, pull request |
| `size:improve` | Upkeep from an architecture survey or a sweep | The picked item continues at its own size |
| `size:deps` | Dependency upkeep | Each Dependabot pull request checked and recommended |
| `size:incident` | The live site is broken or users' data is at risk now | Stabilise, fix, tell users, postmortem |

## Rules

- **Behaviour decides tiny**: a change that alters what anyone observes, however short the diff, is `size:bug` or `size:small`; tiny is wording or a colour only. When the owner picks tiny for a change that alters behaviour, name the behaviour that changes and propose small or bug again.
- **The ladder**: tiny steps up to small (or to bug, when it fixes something broken); small steps up to large when the work needs more than one session or splits into separately shippable pieces; a bug stays a bug.
- **Sensitive areas raise care, not size**: a change of any size that touches the schema, sign-in, sessions or encryption gets the security review and the "Owner reads this diff" mark ([review.md](review.md)); a schema change also gets a rollback line naming its migration kind ([pr.md](pr.md)).
- **Issues**: tiny and small changes need no issue unless the owner wants one. When the change has an issue, set its labels once the size is approved: `gh issue edit <n> --add-label "<size>,<priority>,stage:build"` (`stage:requirements` for `size:large`, which always has an issue), with priority `p1` (broken for users, security, data at risk), `p2` (this month) or `p3` (someday), and remove any earlier `size:*` or `stage:*` label.
