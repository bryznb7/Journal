# Sweeps and comment removal

Use this page to look up what the `bug-hunt` and `docs-drift` sweeps and the `delete-comment` skill read, change and report.
To run a sweep, follow [Run a sweep](../how-to/run-a-sweep.md).

## Sweeps

- The `bug-hunt` skill (`.claude/skills/bug-hunt/SKILL.md`) starts one read-only Sonnet finder per area in [Code areas](code-areas.md) and, for each finder that returns candidates, one Opus verifier at high effort that tries to refute each of them, lists the stale feature flags that `node scripts/flags.mjs stale` prints, and reports every candidate as confirmed, refuted or unverified, and the source files no finder read as unswept.
- The `docs-drift` skill (`.claude/skills/docs-drift/SKILL.md`) has the same shape for sentences in `docs/CODEBASE.md` and the areas' pages that the code contradicts.
  Both sweeps are model-invoked, fix nothing, and open an issue for a confirmed candidate (or, in `bug-hunt`, a stale flag) only when the owner says yes; `/sdlc improve` runs either one, and the owner can also ask for one directly.

## Comment removal

- The `delete-comment` skill (`.claude/skills/delete-comment/SKILL.md`, `/delete-comment [paths]`) clears the comments left in the baseline: it classifies each one, moves decisions into `docs/adr/`, files an issue for each excuse, deletes the rest and lowers `scripts/comments-baseline.json`.
- For a sweep across areas it gives disjoint file sets to parallel agents, with the skill as their brief, and merges their ADR and issue drafts itself.
