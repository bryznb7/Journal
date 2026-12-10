# In-App UX Polish Implementation Plan

**Goal:** the signed-in pages keep one leaf per view, the thought editor shows fewer controls, Settings and Account become one page, and Life in weeks, the week strip, the week summary and the wishlist read more clearly.

**Spec:** `docs/superpowers/specs/2026-12-10-in-app-ux-polish-design.md`

Code starts only once the owner has answered the spec's open questions; each task below follows the proposed answer and changes with it.

## Tasks

1. Thought editor: replace the type chips with a type picker menu, move "Created" and Delete into a More menu, turn Formatting into a "Formatting help" popover, and fold Place and Photos and audio into the footer row (`features/thoughts/thought-editor-page.tsx` and its CSS module); menus close on Escape and return focus (ADR 0044).
2. Thoughts list: make the list a flat panel, move the quick capture to the right-hand leaf when no thought is open, put the perforation on the editor, add the "New thought" head button on an open thought (`thought-list-page.tsx`, `thought-list.module.css`).
3. Home: the rail and the below block become flat panels (`features/dashboard/home-view.tsx` and its CSS module).
4. Memories: the Earlier years card becomes a flat panel with the chosen year as a white row (`memories-view.module.css`).
5. Settings: add the Profile, Security and Signed-in devices panes to `settings-frame.tsx`/`settings-page.tsx`, make the list a flat panel, drop Sign out from the list; `app/(authenticated)/account` and `account/manage/[[...manage]]` redirect to `/settings#<pane>`; remove "Account settings" from the account menu (`components/app-shell.tsx`).
6. Life in weeks: lived colour 22% ink, show rows to current age plus ten, add the "Show the years to 90" toggle, keep the roving focus over shown rows (`features/life/life-page.tsx`, `life-page.module.css`, `lib/life-weeks.ts` if the row count moves there).
7. Week: drop the red bar on today's cell, shorten the invite to "Add", make the summary counts bold text (`features/review/week-page.tsx`, `week-page.module.css`).
8. Wishlist: past-end-date label and count line, "Extend end date" opening the edit dialog on the end date, 10-percent steps (`features/wishlist/wishlist-row.tsx`, `wishlist-page.tsx`, `lib/wishlist.ts`).
9. Tests: `home-view.test.ts`, `review.test.ts`, `wishlist.test.ts`, the thoughts and life tests, `a11y.test.ts`; e2e `daybook.spec.ts` (the `/account` route table and the sign-in landing) and `passkeys.spec.ts` (`/account#security`).
10. Docs: `docs/codebase/web.md` (account menu, routes, Settings), `docs/codebase/accounts.md` (account page), ADR 0040 if the account forms' home moves; recapture `public/screenshots/` that show these screens.
11. Verify: `bash scripts/ci.sh`; report the Go, sqlc and e2e checks as unverified if Docker is not running.
