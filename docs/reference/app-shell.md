# App shell

Use this page to look up what surrounds every signed-in page: the session check, the sidebar, the account menu, dates, dialogs and feature flags.

## Loading and the session check

- `apps/web` is the Next.js 16 browser application.
  Its authenticated shell calls `GET /api/auth/me` before loading private data and redirects unsigned users to `/sign-in` with a same-origin return URL.
- The shell's frame (skip link, top bar, sidebar with the wordmark, navigation and Settings, tab bar) is in the server HTML and paints while that check runs; the account button is a disabled, `aria-hidden` placeholder with no name, and `main` is `aria-busy` and holds `ShellSkeleton` (`components/shell-skeleton.tsx`: a visually hidden "Opening Nowment…" status and a neutral leaf shaped for Home, a journal day or another page) (ADR 0073).
- The account name, the unsaved-writing note, the today mark, `NowmentContext` and the page render only after the check succeeds and the journal is unlocked (see [Encryption in the app](encryption-in-the-app.md#unlocking-the-journal)); a failed check, including a 503 `session_unavailable` and a check with no answer after `READ_WAIT_MS`, keeps the frame and shows "Unable to load your account." with Retry inside `main`, and never signs out.
- A GET through the API client (`createApiClient` in `lib/api.ts`) that has no answer after `READ_WAIT_MS` (30 s) fails with status 0, code `timeout` and "Nowment is taking too long to answer. Check your connection and try again.", so a stalled connection ends in the page's error and Retry instead of a placeholder that never goes; the limit covers only the wait for the answer, never the body, and writes have none, so a slow save is never cut off.
- The shell's session check and `checkAccount`, which autosave calls to confirm the account before it retries, read `/api/auth/me` through the same limit (`readWithLimit`), so a stalled retry goes back to waiting instead of hanging.
- `app/(authenticated)/layout.tsx` passes the server's date to `AppShell` as `today`, so the frame's "This year" link matches between the server HTML and hydration.

## Routes

- The app implements dashboard, year in review, week review, life in weeks, journal, memories, thoughts, goals (`/wishlist`), settings (which holds the account panes; `/account` redirects there), print, search, sign-in, sign-up, verification, and password recovery routes.

## Moving between pages

- The five tabs, Previous day, Next day and Today are `PageLink`s with `atOnce` (`components/page-link.tsx`): one second after the page's last open read, and after the window's `load` event, the shell sets `pagesAhead`, their payloads and JavaScript are fetched ahead, and a tap then shows the new page without waiting for the server ([ADR 0115](../adr/0115-the-main-pages-are-fetched-ahead.md)).
- `/journal` does not count as loaded; its hop to today's page comes first.
- Nothing is fetched ahead with data saver on or on a 2G connection (`savesData` in `lib/page-reads.ts`); a tap then waits for the server.
- A page fetched ahead is kept for one hour (`experimental.staleTimes` in `next.config.ts`), in the memory of the tab only.
- The Journal tab links to `/journal` until the pages are fetched ahead, then to `/journal/{today}`, and works out today again at the tap.
- `lib/open-pages.ts` loads just before the pages are fetched ahead; until then, or when it does not load, every link waits for the server.
- A tap opens a page fetched ahead at once only when Nowment answered a request in the last 20 seconds and this device holds no unsent writing.
  Otherwise the tap asks the server with `HEAD` and leaves the page on the answer; no connection means a full page load, and a newer tap replaces an older one.
- Scrolling, pointing or typing asks for `/icon-192.png` with `HEAD` when nothing has answered for ten seconds, one request at a time.
- The first read after a move to Home, a journal day, Thoughts, Memories or Goals decides whether Nowment can be reached: on a network error, a 502 to 504 or a timeout, the shell loads the page in full, which the service worker answers with the offline page.
  After four seconds without an answer the shell asks for the page with `HEAD`, and after six more it sends the service worker `unreachable`, which answers the next page load with the offline page at once.
  It waits while a write is under way, while writing is unsent or while a `beforeunload` listener objects, and stays when no service worker is in control or the person used a control on the page.
- After a script or style fails to load, links make a full page load.
- Home and a journal day keep the last answers to their own reads in the tab's memory and show them on the next visit while the server is asked again (`kept` on `NowmentContext`, `createKeptReads` in `lib/kept-reads.ts`, [ADR 0117](../adr/0117-a-page-seen-before-shows-its-last-text.md)).
  The store holds at most 2,000,000 characters, drops the oldest answers first and is emptied by every write through `api` or `plainApi`, except that a saved day keeps its own new text.
  Nothing kept is shown while this device holds unsent writing or once another tab signs out or changes account, and a sign-out, a 401 or a full page load drops it.

## Sidebar, top bar and account menu

- The sidebar and account menu are implemented in `apps/web/components/app-shell.tsx`, styled by `components/app-shell.module.css`.
- At 1024px and wider the sidebar (landmark "Sidebar", its column painted full height in `--ground-2`) holds the wordmark with the leaf mark, a Search button showing Ctrl K (⌘ K on Apple devices), the five sections Home, Journal, Thoughts, Memories and Goals with their icons in a navigation labelled "Primary navigation", a "Reviews" navigation with This week (`/week`), This year (`/year/<the current year>`) and Life in weeks (`/life`), and at the foot Settings and the account button.
- Journal carries a red dot while today has no entry, with ", today not written yet" in its accessible name.
- A page that reads today's entry claims the date with `claimDay` and reports the mark with `setTodayWritten` (`DayEditor` on load and on every save, `/week` from its dashboard); the shell reads `GET /api/journal/{today}` for the mark only while no page claims today and the journal is unlocked.
- From 768px to 1023px the sidebar is a labelled icon rail (each icon with its label under it); at 1024px and wider the sidebar can collapse to the same rail, and the preference is stored in `localStorage` as `nowment:sidebar-collapsed`.
- The theme bootstrap (`themeBootstrap` in `components/theme-bootstrap.tsx`) applies the sidebar preference before the first paint as `html[data-sidebar="collapsed"]`, which the collapsed rules in `app-shell.module.css` key on, and the toggle updates it with `showCollapsed` (`lib/sidebar.ts`).
- Below 768px the sidebar gives way to a top bar (wordmark, search, account) and a fixed bottom tab bar with the same five sections, also labelled "Primary navigation"; the tab bar hides while a text field has focus on a touch screen, so the keyboard keeps the space, and the phone grid keeps the top bar at its own height.
- The account menu (a region named "Account", so it sits in a landmark) opens from the account button at the foot of the sidebar (on phones, the avatar in the top bar) and holds the Appearance choice (Light, Dark, System), on phones the Reviews links, then Settings, Help, Install app when the browser offers it, and Sign out; Escape closes it and returns focus to the button that opened it.

## Today and dates

- The shell provides the local date as `today` on `NowmentContext` (`useLocalToday`, built on `watchLocalDay` in `lib/dates.ts`): it changes at local midnight and is re-checked on `visibilitychange`, `focus` and `pageshow`, because timers pause while a device sleeps.
- Every date and time the screens show is built by the formatters in `lib/dates.ts` and never by `toLocaleDateString`, `toLocaleTimeString` or `Intl.DateTimeFormat`, so the text does not depend on the browser's language (`test/dates.test.ts` fails when a screen formats a date itself).
- The order is day then month, times are 24-hour with a two-digit hour ("07:52"), and the year appears only when it is not the current year, which each caller passes as its `today`.
- `longDay` gives "Wednesday 2 December" ("Wednesday 2 December 2025" for another year), `dayMonth` "2 December", `shortDay` "2 Dec", `dayRange` "26 Nov to 2 Dec", `monthYear` "December 2026", `clockTime` "07:52" and `dayTime` "2 Dec, 07:52".
- The print view's `fullDate` ("2 December 2026") and `fullDay` ("Wednesday 2 December 2026") always carry the year, and `dateSpan` reads a range from the widest unit down: "2026" for a whole year, "2016 to 2025" for whole years, "3 to 9 June 2026", "3 March to 9 June 2026" or "3 March 2024 to 9 June 2026".
- A journal page, calendar or version list that renders on the server before the shell knows `today` omits the year until the client has it.
- The Markdown export and the legal "Effective" date keep their own fixed forms.
- The sidebar, Home, `/week`, `/year/{year}`, Memories and Thoughts use the shell's `today`; Home and `/week` refetch when it changes, and Memories, which reads its day from `?date=` and falls back to today, refetches that day's memories when the date or, without one, today changes.

## Appearance, text size and settings saves

- The Appearance pane's "Text size" (Standard, Large, Largest; `lib/text-size.ts`) is kept per device in `localStorage` as `nowment:text-size` and marks the root `html[data-text-size]`, set before first paint by the theme bootstrap like the sidebar; Large and Largest raise the root font size to 115% and 130%, and every app font size, line height and ruled writing line is in `rem`, so the whole app scales (the landing page and the print page keep their own sizes; ADR 0080).
- An Appearance choice here applies at once and, like every Settings pane change (`settingsWriter`), is saved with `PUT /api/settings` sent with `fetch` `keepalive`, so a reload or closed tab right after the choice does not lose it (ADR 0089).
- Settings saves go one at a time; leaving the page sends the newest queued choice at once (`settingsWriter.flush`, through `flushOnLeave`).
- While an appearance is being saved, `nowment:theme` also carries `saving: {userId, at}` (`rememberTheme` in `lib/theme.ts`), and for a minute after the choice the next pages keep it over a different one from `GET /api/settings` and save it again (`stillSaving` in `createSettingsSaver`).
- A settings save carries the birth date only while the page has a birth date change of its own to save.
- `forgetOfflineUser` removes the `saving` mark at sign-out and account deletion.

## Page heads, dialogs and notes

- `ConfirmDialog` (`components/confirm-dialog.tsx`) takes optional children, drawn under the description (the passkey removal puts its password field there), and a `tone`: `danger` (the default, a red confirm button) for deletions and "Sign out and delete unsaved writing", and `neutral` (the ink confirm button) for "Sign out others", "Restore backup" and a version's Restore.
- Every `ConfirmDialog` title is the question itself ("Sign out and lose unsaved writing?", "Replace everything with this backup?", "Import these days?", "Go back to this version?", "Delete earlier versions?", "Delete this type?", "Delete this goal?"), never a bare "Please confirm", and its description says what happens in short sentences.
- `PageHead` (`components/page-head.tsx` with `page-head.module.css`) sets the title in Figtree 800 and takes the page's `section`, drawn as a small dot in the section colour before the title (Settings has none).
- The shell's unsaved-writing note skips today's draft on `/dashboard` and `/journal`, which both edit it.

## Feature flags

- Feature flags are listed in the registry `lib/flags.json`, one `{since, issue, on}` entry per lower-case name, checked and reported on by `scripts/flags.mjs`.
- A server component asks `flagOn(name)` (`lib/flags.ts`), which reads `NOWMENT_FLAGS` on each request and is true when the entry has `on` or the comma-separated setting names it.
- A client component never reads a flag itself: a server component passes it the boolean as a prop.
