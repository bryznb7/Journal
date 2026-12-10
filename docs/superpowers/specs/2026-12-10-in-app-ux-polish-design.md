# In-App UX Polish Design

## Goal and boundary

Problem: a UX review of the signed-in pages (2026-12-10) found them calm and kindly worded, but crowded on the thought editor, inconsistent with the One Leaf Rule in `apps/web/DESIGN.md` on four screens, and split across two near-identical pages for settings and account.
The review and its mock-ups live on the prototype canvas "Dearo prototype: public site and app": the `App ·` boards show the proposal and the `Before review ·` boards show today's screens.

In scope, in order of value:

1. The thought editor shows fewer controls at once.
2. Each screen keeps one white leaf for its main act; the rest becomes flat `--ground-2` panels.
3. Settings and Account become one Settings page.
4. Life in weeks draws lived weeks lighter and folds the years after the next ten.
5. The week strip marks today once.
6. The wishlist shows when a working goal is past its end date, and steps progress by 10.
7. The week summary stops underlining its counts.

Non-goals: new features, data or API changes, the journal day page, the year review, the public pages, the Day Leaf tokens, and phone layouts beyond keeping today's behaviour.

## Decisions

### 1. Thought editor (`features/thoughts/thought-editor-page.tsx`)

- The three type chips become one type picker: a pill with the type's dot, its name and a chevron, opening a menu of types (`role="menu"`, `menuitemradio`).
- "Created …" and Delete move into a More menu (an icon button "More actions") beside the save status.
- The Formatting disclosure becomes an icon button "Formatting help" beside Write and Read, opening the same list in a popover.
- Place and Photos and audio leave the body and join one footer row:
  - with a place set, a pill with the place name whose menu holds Open in OpenStreetMap, Change place and Remove place;
  - photos and audio as small thumbnails, opening the existing viewer, where Delete lives;
  - an Add button whose menu holds Add photo, Record audio and Add audio file (and Add place when none is set).
- A new thought, which has no place or media yet, shows Add place, Add photo and Record audio as plain buttons in that row.
- Tags stay under the text.

### 2. One leaf per view

- Home (`features/dashboard/home-view.tsx`): the rail and the goals-and-thoughts block become flat panels; the day leaf stays the only leaf.
- Thoughts (`features/thoughts/thought-list-page.tsx`, `thought-editor-page.tsx`):
  - the list becomes a flat panel;
  - with no thought open on a wide screen, the quick capture moves to the right as the leaf (perforated), replacing the "Choose a thought…" note; on phones it stays at the top of the list;
  - with a thought open, the editor is the leaf and gets the perforated edge, and the page head gains a secondary "New thought" button.
- Settings (`features/settings/settings-frame.tsx`): the category list becomes a flat panel; the pane stays a leaf.
- Memories (`features/memories/memories-view.tsx`): the "Earlier years" card becomes a flat panel; the chosen year shows as a white row on it.

### 3. One Settings page (`features/settings`, `features/account`, `app/(authenticated)/account`)

- The Profile, Security and Signed-in devices panes join the Settings frame under the Account group; the profile row at the top of the list opens Profile.
- `/account` and `/account/manage/...` redirect to `/settings` with a 307 from `next.config.ts`; the browser keeps the fragment, so `/account#security` lands on `/settings#security` and bookmarks and mail links keep working.
- The page head reads "Settings" with "Your writing space, your account and how you sign in."
- Sign out leaves the settings list; it stays in the account menu.
- The account menu's "Account settings" item goes, leaving Settings.

### 4. Life in weeks (`features/life/life-page.tsx`)

- Lived weeks draw at 22% ink on the leaf instead of 50%, so the red weeks you wrote in carry the page.
- The grid shows birth to the current age plus ten; a full-width secondary button "Show the years to 90" ("Show fewer years" once open) adds the rest.
  The keyboard model (roving tab index, PageUp/PageDown, Home/End) keeps working over the rows shown.

### 5. Week strip (`features/review/week-page.tsx`)

- Today's cell drops the 3px red bar; the perforation and the "Today" label remain, and the red dot still marks a written day.
- The open-day invite reads "Add" (the cell's hidden suffix ", add a few lines" is kept for screen readers).

### 6. Wishlist (`features/wishlist/wishlist-row.tsx`, `lib/wishlist.ts`)

- A working goal whose end date has passed shows "Past its end date" (alert icon, ink, weight 700) above "Ended {D Mon}".
  It uses ink, not red, because red is reserved for today, written days, Sunday and errors.
- Its expanded row adds a secondary "Extend end date", which opens the existing edit dialog with the end date focused.
- The Working on count line names how many are past their end date ("5 goals, 1 past its end date").
- The stepper moves by 10 percent; the quick chips and the exact field are unchanged.

### 7. Week summary

- The counts in the summary sentence are bold ink text, not underlined links; the sections they named are right below.

### As built (2026-12-10)

- The type, More, Formatting help, place and Add menus are disclosure popovers (a button with `aria-expanded` and pressed buttons inside), like the existing Filters popover, not `role="menu"`, which would also need arrow-key focus.
- Add place stays its own secondary button beside Add rather than an item in the Add menu, because `PlaceControl` and `MediaStrip` stay separate shared components.
- A new thought still shows no place or media controls: both need a saved thought's id, as before.
- Photos and audio keep their Delete button under each thumbnail; the viewer is unchanged.
- With a thought open the list shows no quick capture; the head's "New thought" link replaces it.

### Dropped from the review

- The year calendar's 28px day circles stay: on phones they are already not links, and on desktop 28px passes WCAG 2.2's 24px target minimum.

## Open questions

None left. The owner accepted the proposed answers on 2026-12-10:

1. Settings and Account merge into one Settings page, and `/account` redirects.
2. The quick capture moves to the right-hand leaf on wide screens; on phones, where one pane shows at a time, it stays at the top of the list.
3. Life in weeks folds the years after the next ten by default.
4. The wishlist stepper stays and moves by 10 percent.
5. The week summary counts lose their jump links.

## Acceptance

- Each changed screen renders at most one `.leaf`; the leaf is the main act named in Decisions 2 (component tests on the rendered markup).
- The thought editor shows no Place or Photos and audio section headings, and its More, Formatting help, type and Add menus open, close on Escape and return focus to their button.
- `/account`, `/account#security` and `/account/manage/...` land on `/settings` with the matching pane open (e2e).
- `wishlist.test.ts`: a working goal past its end date is labelled, the count line names it, and a step moves progress by 10.
- `review.test.ts` and `home-view.test.ts` follow the new strings.
- `life-page`: rows past current age plus ten are absent until the button is pressed.
- `docs/codebase/web.md` describes one Settings page and the `/account` redirect (`accounts.md` documents only the API, so it needs no change); `DESIGN.md` drops "Account settings" from the account menu.
- `bash scripts/ci.sh` passes.
