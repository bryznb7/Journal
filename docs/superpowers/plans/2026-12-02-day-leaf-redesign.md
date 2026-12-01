# Day Leaf redesign: build plan

Spec: `docs/superpowers/specs/2026-12-02-day-leaf-redesign-design.md`.
Prototypes (read-only reference): branch `prototype/day-leaf`, folder `apps/web/app/prototype/day-leaf/`; the build never adds that route.
Branch: `feature/day-leaf-redesign` from `main`.
Rule for every task: no behaviour, API, route, message-key or `daybook` name changes; no code comments; tests and docs move with the code; each task ends with `npm test` green for its files.

## 1. Foundation (one task, first)

- `app/globals.css`: replace the Open Planner tokens with Day Leaf tokens for light and dark (ground, ground-2, leaf, hairline, control, ink, muted, faint, red, red-text, blue, amber, green, focus), the night palette, resets, the 2px blue focus ring, and shared primitives only (buttons: primary ink, outlined, plain with chevron, danger; fields; the leaf with its perforated top and stack edges; chips; the toast).
- Theme colours `#f3f4f6` (light) and `#121417` (dark) in `app/layout.tsx`, `lib/theme.ts`, `app/manifest.ts`, `public/theme-bootstrap.js`, `public/offline.html` and `globals.css`, with `test/theme.test.ts`, `test/styles.test.ts`, `test/landing.test.ts` and `test/docs.test.ts` updated to match.
- `components/app-shell.tsx` with `components/app-shell.module.css`: the shell from the spec (sidebar with Reviews group and Settings, the 768-1023px labelled rail, the phone top bar with the account sheet reaching the Reviews, the five-tab bar, full-height sidebar column, no stretched phone rows), keeping every behaviour `docs/codebase/web.md` lists (account menu items, Escape, Journal dot, `daybook:sidebar-collapsed`, the tab bar hiding while typing, search, the unsaved-writing note, `UpdateBanner`).
- `components/page-head.tsx`, `components/icons.tsx` (the leaf mark), `components/status-pill.tsx`, `components/confirm-dialog.tsx`, `components/search-palette.tsx`, `components/editor-mode.tsx`: restyle to the world.
- ADR 0061 and its index row.

## 2. Signed-in screens (parallel, one task per folder after the foundation)

Each task owns its feature folder, a CSS module beside each component, and its unit tests, and applies the spec appendix's build fix list for its screen:

- Home: `features/dashboard/` (Full rail; no streak line).
- Journal: `features/journal/` (Calendar margin; the editor stays `DayEditor` with every autosave, draft, conflict and version-history rule).
- Thoughts: `features/thoughts/` (Filters popover; quick capture on the list leaf; the editor page).
- Memories: `features/memories/` (Year rail).
- Wishlist: `features/wishlist/` (Stepper; the dialog for full edits stays).
- Reviews: `features/review/` (Strip over ledger; compact months).
- Settings and Account: `features/settings/`, `features/account/account-page.tsx`, `sessions-card.tsx`, `two-factor-card.tsx` (Categories and detail; existing routes `/settings` and `/account` keep working).

## 3. Signed-out pages (parallel with 2, after the foundation)

- Auth: `features/account/auth-page.tsx`, `auth-forms.tsx`, `bot-check.tsx` (Centred leaf, every state).
- Public shell, legal, help (adds the "Ask for an invitation" section with the `#invitation` anchor), delete-account, 404, verify, reset: `features/landing/public-shell.tsx`, `features/legal/`, `features/help/`, `app/not-found.tsx`.
- Landing: `features/landing/landing-page.tsx`, `mockups.tsx` (Leaf hero with the 2x2 parts grid; only claims the new screens make true).

## 4. Integration

- Playwright specs (`e2e/`) follow changed labels; `docs/codebase/web.md` appearance and screen facts; `apps/web/DESIGN.md` and `.impeccable/design.json` rewritten by Impeccable's documenter from the built world; the `.impeccable/surfaces/apps-web.md` direction contract updated.
- `bash scripts/ci.sh` (Go and sqlc checks need Docker Desktop running; reported as unverified otherwise).

## 5. Review and finish

- Capture every screen at 1440x900 and 390x844 in light and dark against a disposable stack, run `impeccable detect`, and send the captures to the finish reviewer; fix every material finding and recapture.
- A code review of the diff for regressions; fix what it finds.
- Commit, push the branch, open the pull request; never merge or deploy.
