# Nowment codebase map

This page is the way into the docs of the current running app.
Source and tests are authoritative when they disagree with these pages.

- [Code areas](reference/code-areas.md): which pages hold the facts of the code you are about to change.
  Read the pages of each area you touch first.
- [What Nowment is](explanation/what-nowment-is.md): what people do with it, what the server can read, and why some `daybook` names still work.
- [Why Nowment is built this way](explanation/architecture.md): the parts and the end-to-end encryption boundary, in two C4 diagrams.
- [Personal data register](reference/personal-data.md): what is held, why, where, who can read it, how long, how it is deleted, the outside parties and the known differences with the public texts.
  A `privacy-impact` change updates it, by `.claude/skills/sdlc/references/privacy.md`.
- [`apps/web/DESIGN.md`](../apps/web/DESIGN.md): how the web app looks (the Day Leaf tokens, type, layout, components, focus, motion, dark mode and print).
  Read it, with [Design tokens](reference/design-tokens.md) and the reference page of the screen, before changing a screen's design.
- [`SECURITY.md`](../SECURITY.md): how a vulnerability is reported, which release is supported, and `/.well-known/security.txt`.
- [Architecture decision records](adr/README.md): the reasons behind the code.
  Read the ADRs for an area before changing a decision there.

The pages come in four kinds ([ADR 0083](adr/0083-documentation-is-code-in-four-kinds.md)): [tutorials](tutorials/README.md), [how-to guides](how-to/README.md), [reference](reference/README.md) and [explanation](explanation/README.md).
Each sentence in them sits on its own line, which `apps/web/test/docs.test.ts` checks: it renders the same and keeps diffs and merges small.
Specs, plans and reports under `docs/superpowers/` are history, the former Clerk and SQLite migration work among them; they are not the active architecture.
Code carries no comments; `scripts/comments.mjs` enforces it with a ratchet (see [Script and docs tests](reference/script-and-docs-tests.md#comments)), and known shortcuts live in GitHub issues.

## Before you finish

Before finishing any code or configuration change, compare its diff with these pages and update changed facts.
The verification gate in `AGENTS.md` must pass.
