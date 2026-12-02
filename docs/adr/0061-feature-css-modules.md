# 0061. Feature styles live in CSS modules beside their components

Status: Accepted.
Recorded: 2026-12-02, Day Leaf redesign.

## Context

Until the Day Leaf redesign every rule of the web app lived in one `apps/web/app/globals.css` of about 1,250 lines, keyed by global class names.
A redesign of every screen at once would make that one file the place every change collides, and a class renamed for one screen could silently restyle another.
Next.js supports CSS modules without configuration, and the page CSP already allows the stylesheets it emits (`style-src 'self'`).

## Decision

`apps/web/app/globals.css` holds only what every page shares: the Day Leaf tokens for light and dark, the resets, the focus ring, and the shared primitives (buttons, fields, the leaf, chips, the toast).
Each screen's layout and parts live in a `*.module.css` file beside the component that uses them, and components reach shared primitives by their global class names.
Tokens are the only way a module reads a colour, size or font, so the light and dark themes stay defined in one place.

## Consequences

Screens can be changed in parallel without touching each other's styles, and a removed component takes its styles with it.
A rule that two screens need moves into `globals.css` as a primitive rather than being copied.
`apps/web/test/styles.test.ts` checks the tokens and their contrast in `globals.css`, that no screen styles remain there, and that no `var()` names a removed token; module files are otherwise checked by the build and by the screens' tests.
Unit tests run under `tsx`, which cannot load CSS, so `apps/web/test/css-modules.mjs` (loaded with `--import`) answers each `*.module.css` with an object that maps every class to its own name; a test asserts a module class by that name.
The Open Planner token names were kept as aliases only while screens moved, and are now gone; `apps/web/test/styles.test.ts` fails when one returns in `globals.css` or any module.

## Code

- `apps/web/app/globals.css`: tokens, resets, focus ring, shared primitives
- `apps/web/components/*.module.css` and `apps/web/features/*/*.module.css`: per-component styles
- `apps/web/test/css-modules.mjs`: the test loader for module files
