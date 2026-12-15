# Plan: plain and easy for everyone

Spec: `docs/superpowers/specs/2026-12-15-plain-and-easy-ux-design.md`.
Code starts once the owner answers the spec's open questions.

1. Words on buttons: add visible labels to the More and Formatting buttons (`features/thoughts/thought-editor-page.tsx`, `components/editor-mode.tsx`, their CSS).
2. Confirm titles: give each `ConfirmDialog` its own title (`components/app-shell.tsx`, `features/settings/settings-page.tsx`, `features/settings/import-pane.tsx`, `features/journal/version-history-dialog.tsx`, `features/thoughts/thought-types-dialog.tsx`, `features/wishlist/wishlist-page.tsx`); add a test that no source passes `title="Please confirm"`.
3. Text size:
   - `lib/text-size.ts` with the three steps and the `daybook:text-size` key;
   - the theme bootstrap sets `html[data-text-size]` before first paint;
   - `globals.css` scales the root;
   - an Appearance row with three radio buttons;
   - raise 13px help text to 14px, leaving the calendar and week grids alone;
   - a styles test that pins the minimum size.
4. Words:
   - "Goals" for the section (`components/app-shell.tsx`, `lib/search.ts`, `components/search-palette.tsx`, `features/wishlist/*`, `features/dashboard/home-view.tsx`, the landing mockups, Help, Privacy and Terms);
   - "Paused", "Pause" and "Resume" (`lib/wishlist.ts`, `features/wishlist/*`);
   - "Download as text";
   - the backup error;
   - the recovery key screen (`features/account/journal-lock.tsx`).
5. Times: `parseTime` and the reminder card accept and echo 12-hour times; extend `settings.test.ts`.
6. Tests and e2e: update the strings in unit tests and `e2e/*.spec.ts`; add the 360px Largest overflow check to the route walk in `e2e/daybook.spec.ts`.
7. Docs: `docs/codebase/web.md`, `apps/web/DESIGN.md`, `docs/codebase/testing.md` if the e2e walk changes.
8. Verify: `bash scripts/ci.sh`, or `npm test` and the web build when Docker is not running; render the changed screens with the mocked API in `scripts/store-assets.mjs` to check them by eye.
