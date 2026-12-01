# Open Planner redesign: plan

Spec: `docs/superpowers/specs/2026-12-01-open-planner-redesign-design.md`. Direction contract: `.impeccable/surfaces/apps-web.md`. Branch: `feature/open-planner-redesign`.

Each pass ends the same way: unit tests updated, `bash scripts/ci.sh` green, screenshots at 1440×900 and 390×844 in light and dark on the `daybook-design` throwaway stack (synthetic data), the touched `e2e/*.spec.ts` selectors updated, `docs/codebase/web.md` brought in line, and one Conventional Commit. Nothing is pushed.

## Pass 1: foundation and shell

- Fonts: add `public/fonts/Figtree-Variable.woff2`, `Literata-Variable.woff2` and their OFL texts; `app/layout.tsx` loads them as `--font-figtree` and `--font-literata`; remove Newsreader and Plus Jakarta Sans.
- Tokens: rewrite the three theme blocks in `app/globals.css` (desk, page, grid, rule, tabs, ink accent, coral mark, coral heat ramp, status); update the `--page` hex in the six places, bump the service worker `CACHE` and precache hash for `offline.html`.
- Base elements: body desk and grid, `.sheet` page surface, buttons (ink primary, text secondary, quiet danger), inputs, links, focus ring, selection, caret, scrollbars.
- Shell: sidebar on the desk with tabbed rows and the account foot; Journal row carries the unwritten dot; collapsed rail keeps icons; top bar search pill; phone top bar (wordmark, search, account) and bottom tab bar, hidden while a field has focus; remove the drawer, backdrop and "Menu" button.
- Tests: `styles.test.ts` (token table, tab tokens, font aliases), `theme.test.ts`, `landing.test.ts` theme colour, `manifest.test.ts` if affected, `service-worker.test.ts` hash; e2e sign-out path that opens "Menu".

## Pass 2: Home

- Extract `DayEditor` from `features/journal/journal-page.tsx` (exports unchanged); `JournalPage` keeps the date bar, picker and day thoughts.
- `HomeView` becomes the spread (left: today with the editor slot; right: greeting, sentence, day strip, a year ago today, goals checklist, latest thoughts) plus the "Your year" page (heatmap, Year in review link, Life in weeks).
- `dashboard-page.tsx` passes `<DayEditor date={today} variant="home" />`; fine-pointer focus after load; the shell's unsaved-writing note skips today's draft on `/dashboard`.
- Right page settle motion with reduced-motion off switch.
- Tests: `home-view.test.ts`, `journal.test.ts` if imports move, e2e Home assertions (regions, greeting, fresh page, goals, life in weeks).

## Pass 3: Journal page

- One date heading, day navigation and picker in one row, ruled writing page, footer, version history as a quiet action, day thoughts as ruled rows.

## Pass 4: Thoughts

- List as ruled rows with type chips and tags; filters as text tabs; editor page on the ruled sheet; thought types dialog.

## Pass 5: Memories, Week, Year

- Memories as a dated list on one page; week and year review as single pages with sentence summaries and the charts restyled.

## Pass 6: Wishlist

- Status tabs as text tabs, goals as ruled rows with progress text and pills, the dialog restyled, Delete quiet.

## Pass 7: Settings and Account

- One page each with headed sections and hairlines: appearance, birth date, reminder, export and restore; profile, password, two-factor, devices, delete account.

## Pass 8: public pages

- `PublicShell`, landing (hero and the spread preview in `mockups.tsx`), the five auth pages, legal, help, delete-account, 404, `offline.html`.

## Pass 9: sweep and finish

- Search palette, confirm and other dialogs, toasts, update banner, loading, error and empty states on every route.
- `impeccable detect --json` on the changed files; fix mechanical findings.
- `bash scripts/e2e-ci.sh` (throwaway stack).
- Finish reviewer with the brief, screenshots in `.impeccable/review/`, the sketch as reference; act on its disposition.
- Documenter writes `apps/web/DESIGN.md` and `.impeccable/design.json` for the web app; final `docs/codebase/web.md` check.
