# 0086. One brand mark, the N with a dot, drawn from the app's own tokens

Status: Accepted.
Recorded: 2026-12-23.
Related: [0081](0081-product-name-is-display-text.md), [0045](0045-colour-never-only-signal.md).

## Context

Nowment showed two unrelated marks.
The header and the landing page drew a page sheet with a red top band (`leafMark`), and the tab, iOS and install icons drew a 3×3 grid of grey days with one teal day, a colour the app palette no longer has.
Neither named the product, and the grid blurred into grey at 16 px.
The owner compared four concepts on a design canvas (a marked page, an N with a dot, an open ring with a dot, a bookmark ribbon) and chose the N with a dot.

## Decision

One mark is used everywhere: a geometric N whose right stem stops short, with a red dot where it would end, drawn on a 48-unit grid.
`brandMark` in `apps/web/components/icons.tsx` draws it in the app, the N in `currentColor` (so `--ink`) and the dot in `var(--red)`, beside "Nowment" in Figtree 600 at -0.015em.
`apps/web/app/icon.svg` draws the same two paths at 70% on a rounded `#1c1c1e` tile, the N white and the dot `#d93a3f`, the light-theme `--ink` and `--red`.
`app/apple-icon.png` (180), `public/icon-192.png` and `public/icon-512.png` are full-bleed renders of `icon.svg`, made by hand with Playwright's Chromium; the mark stays inside the central 80% circle, so the 512 is safe as a maskable icon.
The offline page, `public/offline.html`, draws the same paths inline, because it loads no app code.

## Consequences

The header and every icon now show the same mark, and only existing colour tokens.
Changing the mark means changing `brandMark`, `icon.svg` and `offline.html` together, re-rendering the three PNGs, and moving the service worker cache name, because `icon-192.png` is precached.
Nothing regenerates the PNGs automatically; a stale PNG fails the sampling test.

## Code

- `apps/web/components/icons.tsx`: `brandMark`
- `apps/web/app/globals.css`: `.logo-mark`, `.logo-mark-dot`
- `apps/web/app/icon.svg`, `apps/web/app/apple-icon.png`, `apps/web/public/icon-192.png`, `apps/web/public/icon-512.png`
- `apps/web/public/offline.html`: the header `svg` and `.dot`
- `apps/web/public/sw.js`: `CACHE` and the `precache-hash` line
- `apps/web/test/brand-mark.test.ts`: "the app icon draws the same N and dot as the header mark", "the offline page draws the same N and dot in its header", and the PNG sampling tests
- `apps/web/e2e/public-pages.spec.ts`: "the landing header shows the N mark with its dot in each theme's red"
