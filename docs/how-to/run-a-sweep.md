# Run a sweep

Use this guide to look for bugs across the code, or for docs that no longer match it.
A sweep changes no files; what it covers is in [Sweeps and comment removal](../reference/sweeps-and-comment-removal.md).

## Steps

1. In Claude Code, ask for the sweep by name: `bug-hunt` for bugs, `docs-drift` for docs.
   To take one finding all the way to a fix, run `/sdlc improve` instead and choose the sweep there.
2. To keep it small, name the areas to sweep, such as `api` or `web`.
   With no area named, it sweeps them all, with up to two agents for each area.
3. Read the ledger it reports.
   Every candidate is confirmed, refuted or unverified, and code or pages that nothing read are listed, never counted as clean.
4. Say which confirmed findings to open as issues.
5. Start each issue with `/sdlc #<issue>`.
