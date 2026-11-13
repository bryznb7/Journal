# Moleskine Redesign and Overview + Coach Dashboard Design

## Goal and boundary

**Problem.** The approved Moleskine look and the "Overview + Coach" dashboard (layout D) exist only on the throwaway branch `prototype/three-colour-palette`, gated behind `:root[data-palette]`, `?layout=` and a dev-only palette switcher. Signed-in users still see the 2026-10-23 neutral palette with four section colours and the old stat-strip Home.

**For.** Every Daybook user, signed in (all app pages) and signed out (landing, auth, legal).

**In scope.**
- Colour system in `apps/web/app/globals.css` per the token table in UI: neutral elevation scale (page, raised card, frame, hairline), ink text, orange accent for `.primary` fills and small highlight marks, accent ramp for data, muted status colours for goal status and errors/destructive only. Light, dark and system.
- Retire the four section colours (`--c-journal`, `--c-memories`, `--c-thoughts`, `--c-wishlist`), `--sec`, the thought-type colours `--t-1..3` and every `s-<section>` class, including the one `PageHead` generates; sections keep their icon plus a text label.
- Home (`/dashboard`) becomes layout D; shared page header, card, tab, tag and pill anatomy on signed-in pages; wishlist goals as cards with status pills; journal prompt matches the dashboard prompt card.
- Landing, auth and legal restyle as approved; `theme-color`, manifest and offline-page colours move with `--page`; the service worker cache is bumped so installed clients get the new offline page.
- Delete all prototype scaffolding, and restore `apps/web/next.config.ts` to main's version (no `rewrites()`, no `DAYBOOK_DEV_API`).

**Non-goals.** Palette switcher and the nine other palettes; layouts A/B/C; `?variant` / `?layout`; shipping the `DAYBOOK_DEV_API` rewrite; `apps/web/prototype/` measure script; any API, schema, sqlc or backup change; removing `accentColor`; recolouring `apps/web/app/icon.svg` or regenerating PNG/apple icons and `public/screenshots/`; new dashboard endpoints; restyling the memories empty state beyond the shared tokens.

## Current evidence

- Tokens: `apps/web/app/globals.css` (653 lines) `:root` (~:1), `[data-theme="dark"]` (~:33), `[data-theme="system"]` dark media block (~:62); `--page #f7f7f5 / #171716`; `--border`, `--danger`, `--surface-subtle`, `--select`, `--text-muted`, `--shadow`, `--shadow-lg`, `--backdrop`; `--heat-0..4` teal ramp; `--c-*` section colours; `--t-1..3` used by `.chip-0..2` (:416-418) and `.pill.is-complete` (:423); `.page-bar` :371, `.prompt` :390 (border-left `var(--sec)`), duplicate `.tag` :419 and :463, `.landing-mock` :625. Breakpoints at 1100px, 760px, 639px and 480px. `.heat-grid` and `.life` use `1fr` columns, so they scale to the container.
- Prototype sources to fold in (then delete): `apps/web/app/prototype-palette.css` (154), `prototype-dashboard.css` (153), `prototype-pages.css` (112), `prototype-moleskine.css` (126); `apps/web/features/dashboard/prototype-layouts.tsx` (`LayoutD` ~:338, `derive()` :57, `goalStatus()` :76, `PromptCard` :94, `streakLine` :200); `apps/web/components/prototype-palette.tsx`; `useProtoLayout` early return in `features/dashboard/dashboard-page.tsx`; the branch-only `rewrites()` in `apps/web/next.config.ts` (main has none).
- Already carrying approved edits on the branch: `apps/web/features/landing/mockups.tsx`, `apps/web/features/settings/settings-page.tsx` (hand-written `div.page-bar`, to be replaced by `PageHead`).
- `components/page-head.tsx` renders `className={`page-bar s-${section}`}` from a required `section: Section` (`"home" | "journal" | "memories" | "thoughts" | "wishlist"`); used by memories, thoughts, wishlist, week and year pages. Journal (`div.page-bar s-journal` + `PageHeading key={date}`), thought editor (`PageHeading` "New thought"/"Edit thought"), account (`PageHeading` "Account") and Home (visually-hidden `PageHeading` "Home") have their own headers.
- Reused unchanged: `components/page-heading.tsx` (focusable h1), `components/charts.tsx` (`YearHeatmap`, `WordBars`, `LifeWeeks`), `components/confirm-dialog.tsx`, `components/icons.tsx` (`sectionIcon`, `icons.settings`), `components/tag-list.tsx`, `lib/activity.ts` (`lastDays`, `addDays`, `wordsByDate`), `lib/dates.ts` (`lifeWeeks`, `localDateString`, `dailyPrompt`), `lib/prompt-shuffle.ts`, `lib/memories.ts`, `lib/search.ts`, `lib/api.ts`, `features/journal/use-autosave.ts`.
- Dates: `dashboard-page.tsx` sets `today` from the browser's `localDateString()` and the greeting hour from `new Date().getHours()`. The API has no `today` field; the server computes its own today in `cfg.CompatibilityZone` (`cmd/api/main.go:72`) and passes it via `options.Today()` (`apps/api/internal/httpapi/read_model_routes.go:44`).
- Data: `GET /api/dashboard?month=YYYY-MM` reads `user_id`-scoped journal rows for server `[today-370d, today+1d)` (`apps/api/internal/postgres/read_models.go:40`); `activity[]` holds only non-empty days, one row per date. Streak and wishlist `state` also use server today. Wishlist `state` from `apps/api/internal/wishlist/wishlist.go:115` is `complete | dropped | upcoming | active | overdue`; `startsOn`/`endsOn` are always set; the list is ordered `starts_on, ends_on, id`. `wishlist-page.tsx:135,156` labels every card from `item.state`.
- `--page` hex duplicated in `app/layout.tsx` (themeColor), `public/theme-bootstrap.js`, `lib/theme.ts` (`PAGE_LIGHT`/`PAGE_DARK`), `app/manifest.ts` (`background_color`, `theme_color`), `public/offline.html` (own `--page`, `--surface`, `--border`, `--text`). `test/theme.test.ts` asserts css, layout and bootstrap only; `test/landing.test.ts:38` pins `#171716`. `public/sw.js` line 1 `// precache-hash:` covers `offline.html` + `icon-192.png` (checked by `test/service-worker.test.ts`), and `CACHE = "daybook-static-v2"` must be bumped with it.
- Section-colour references: `components/app-shell.tsx:392`, `features/dashboard/dashboard-page.tsx:130,136,141`, `features/journal/journal-page.tsx:251,288`, `features/memories/memories-page.tsx:71`, `features/review/week-page.tsx:55`, `features/landing/mockups.tsx:53,65`, `components/page-head.tsx` (template literal), plus `var(--sec)` rules in globals.css.
- `.primary` appears in 18 source files; Settings (birth date, Markdown download, reminder) and Account (name, email, password) have one `.primary` per form card.
- Tests that pin old Home/markup: `e2e/daybook.spec.ts` prompt shuffle (~:430-437, `.hero-prompt`, `.hero-actions a`, `.prompt p`), on-this-day card (~:542, `section.s-memories`), weekly review (~:678, clicks Home's "Review your week"), route captures (~:696, h1 names incl. "Home", "New thought", "Account"); `test/landing.test.ts:115` old preview labels ("Days written", "Words this month", "Current streak", "Active goals"); `test/styles.test.ts:18` (`input` uses `var(--border)`) and :34-40 (old `--c-*`, `--heat-4`, `--text`, `--accent`).

## Behavior

**Shared definitions.**
- `today` is the browser's `localDateString()`, as now. Every new helper takes `today` as an argument and reads no clock. The greeting hour is the browser's `new Date().getHours()` (morning <12, afternoon <18, evening otherwise), read in the page, not in a helper.
- "Week" always means the rolling 7 days ending `today` (`lastDays(activity, today, 7)`), the same window as `/week` ("The last seven days at a glance"). Labels say "last 7 days", never "this week". The previous week is the 7 days before that.
- Known skew, accepted: the server computes `streak`, goal `state` and the activity window from its own today. When the browser date is server today + 1, today's row is absent from `activity`; helpers treat missing dates as 0 words and never double count.

**Home (`/dashboard`).** `/` stays the signed-out landing page (signed-in visitors are redirected to `/dashboard`).
1. Shell loads; `role="status"` "Loading your home page…" shows while `GET /api/dashboard?month=YYYY-MM` loads; on-this-day and `/api/wishlist` load in parallel (existing calls, unchanged).
2. Heading: Home keeps its visually-hidden `PageHeading` "Home" as the h1 and focus target (stable accessible name). The visible greeting "Good morning, Name" is a non-heading `p.home-greeting` styled at display size, with a date eyebrow above it.
3. Row 1 left: greeting, one-paragraph weekly summary (copy table below), prompt card (`section aria-label="Today’s prompt"`) with orange `.primary` link "Start today’s entry" to `/journal/{today}`, outlined "Different prompt" button (advances `daybook:${userId}:prompt-shuffle`), quiet "Capture a thought" link to `/thoughts/new`. Once today has words the link reads "Keep writing", the prompt text stays, and "Different prompt" is not rendered. Row 1 right: streak card with flame icon, count, streak note (copy table), 7 day marks for the rolling week (check icon + short weekday name; link to `/journal/{date}`; `aria-label` "Weekday, Month D, N words" or ", not written"), and a "Review your week" link to `/week`.
4. Row 2 KPI band (`aria-label="At a glance"`), following the approved prototype: Days written `month.daysWritten` of `month.elapsedDays` with meter and note "This month · {completionPercent}%"; Words, last 14 days with sparkline and change note; Typical entry with best-weekday note; Entries this year.
5. Row 3: "A year of pages" year heatmap with "Year in review" link to `/year/{reviewYear(today)}` | On this day (link "All memories" to `/memories`). Row 4: Words per day (link "Week in review" to `/week`) | Goals in progress (`goalsInProgress`, max 4, each with title, progress and status pill; head note "{active} active · {completed} completed" from `dashboard.wishlist`; link "Open wishlist" to `/wishlist`). Row 5: Recent thoughts (max 4, link "See all" to `/thoughts`) | Life in weeks (only when `birthDate` set; otherwise "Add your birth date in Settings to see your life in weeks." linking `/settings`).
6. Error: `role="alert"` message with Retry re-runs the loads (unchanged).
7. Narrow widths: above 760px rows use the two columns described; at ≤760px every row is one column in this order: greeting + summary, prompt card, streak card, KPI band, year heatmap, On this day, words per day, goals, recent thoughts, Life in weeks. The KPI band is 2×2 down to 480px and one column below. Heatmap and Life in weeks keep their `1fr` columns and scale to the card (no horizontal scroll). Day marks are 44px tall and share the row width equally. No horizontal page overflow at 320px.

**Removed from Home.** The stat strip ("Words this month", "about N per entry", the separate "Current streak" tile, the "Active goals" tile), the minipage week strip, and "N entries in the last 12 months". The month figures survive in the Days written KPI, the streak in the streak card, and goal totals in the goals card note and the `/wishlist` tabs.

**Derived values** (pure helpers in `apps/web/lib/dashboard-stats.ts`, beside each other):
- `dashboardStats(activity, today)` returns `{ week, weekWords, prevWords, change, daysThisWeek, words14, longest, typicalEntry, bestWeekday, entriesThisYear }`. `change` is `Math.round((weekWords - prevWords) / prevWords * 100)`, or `null` when `prevWords` is 0. `typicalEntry` is the median words of written days in the 91 days ending `today` (even count: mean of the two middle values; `Math.round`), `null` with no written days. `bestWeekday` is the weekday (0 = Sunday) with the most written days in those 91 days, ties to the earliest (Sunday first), `null` with none. `entriesThisYear` counts `activity` dates with `today`'s year prefix and `<= today`. `longest` is the most-words day of the week (earliest on ties), `null` when the week is empty.
- `reviewYear(today)`: `today`'s year, minus 1 when the month is `01` (as now).
- `weeklySummary(stats)`, `streakNote(count, startedToday)` and `changeNote(stats)` return the strings below.
- `goalStatus(item, today)` and `goalsInProgress(items, today)` in `apps/web/lib/wishlist.ts`.

| Helper | Condition | Exact string |
|---|---|---|
| `weeklySummary` | `weekWords` 0 | "No pages in the last 7 days yet. Today’s prompt is below." |
| | `weekWords` > 0 | "You wrote on {d} of the last 7 days, {w} {word\|words} in all" + (", and your longest entry was on {Weekday}" when `longest`) + "." |
| | and `change` > 0 | append " That’s {c}% more than the week before." (no sentence for null, 0 or negative) |
| `streakNote` | written today, count > 1 | "{n} days in a row." |
| | written today, count ≤ 1 | "Today is written." |
| | not written today, count > 0 | "Write today to make it {n+1}." |
| | count 0 | "A fresh start is one line away." |
| `changeNote` | both weeks 0 | "Last 14 days" |
| | `prevWords` 0, `weekWords` > 0 | "Your first week of words" |
| | `change` ≥ 0 | "Up {c}% on the week before" |
| | `change` < 0 | "{\|c\|}% under the week before" |
| Typical entry | `typicalEntry` null | value "—", note "Write a few entries to see a pattern" |
| | otherwise | "{n} words", note "You write most on {Weekday}s" |
| Entries this year | any | "{n}", note "Every one is a page you can reread" |
| Day `d` | | "1 of the last 7 days" uses the number; counts use `toLocaleString()` |

None of these strings contains "missed", "broke", "broken", "failed", "lost", "behind" or "should".

**Goal status.** Server `state` wins; one pill per goal in every state.

| `state` | Label | Tone |
|---|---|---|
| `complete` | Completed | `ok` |
| `overdue` | Overdue | `bad` |
| `active` | On track if `progress + 10 >= expected%` (from `startsOn..endsOn` at `today`, clamped 0-100), else Behind | `ok` / `warn` |
| `upcoming` | Starts {Mon D} (from `startsOn`) | `neutral` |
| `dropped` | Dropped | `neutral` |

On track / Behind / Overdue / Completed apply to started goals only. `goalsInProgress` keeps `overdue`, `active`, `upcoming` and orders them overdue first, then active by `endsOn` ascending, then upcoming by `startsOn` ascending (ties by `id`). Used by Home, `/wishlist` (replacing the `item.state` label) and the landing preview.

**Other pages.** `PageHead` drops the `s-${section}` class and takes `icon: ReactNode` instead of `section` (callers pass `sectionIcon(...)`, Settings passes `icons.settings`). `PageHead` is used by `/memories`, `/thoughts`, `/wishlist`, `/week`, `/year/{y}` and `/settings`. Bespoke headers stay, restyled with the same tokens: Home (hidden "Home" h1), `/journal/{date}` (date h1 + date navigation, `div.page-bar` without `s-journal`), `/thoughts/new` and `/thoughts/{id}` ("New thought"/"Edit thought"), `/account` ("Account"). Journal's today-only prompt uses the prompt-card class and the same offset key; sticky `.paper-foot` and `useAutosave` unchanged. Wishlist items render as individual cards with `goalStatus` pills. Destructive actions stay on `ConfirmDialog`, with the confirm button styled `--bad`.

**Primary actions.** `.primary` means orange `--accent` fill with `--on-accent` ink text everywhere. At most one visible `.primary` per page outside dialogs on `/dashboard` (prompt link), `/wishlist` ("Add item"), `/thoughts` ("New thought"), `/journal/{date}` ("Start writing" or the conflict-restore action, never both); each dialog has at most one (its save/confirm); Settings and Account keep one `.primary` submit per form card. Everything else is outlined (`--control-border`) or a text link. Links, selected tabs and meter fills use `--text`; the focus ring uses `--text`.

**Public pages.** Landing: hairline nav, raised aria-hidden preview windows, orange band on hero notebook, black cover CTA card with band ("Start your Daybook."), Home preview mirroring layout D (labels from the strings above), wishlist preview with pills. Auth: raised card, orange submit (ink text) is the only primary, others outlined. Legal: hairline section breaks.

**Edge cases.**
- Empty account: prompt card shows "A fresh page is waiting" above the prompt, summary and notes per the table, streak 0 with 7 unwritten marks, Days written 0 of N, Words 0, Typical entry "—", Entries this year 0, heatmap all `--heat-0`, goals card shows an "Add a goal" link to `/wishlist` (whose "Add item" opens the dialog).
- Optional loads: while On this day is loading or failed the card is not rendered (as now). While goals are loading or failed the goals card shows its head and link with an empty body; "Add a goal" appears only when the loaded list is empty.
- Duplicates: `activity` has one row per date (server groups); helpers do not dedupe further.
- Long text: goal titles and thought labels clamp to 2 lines with `overflow-wrap:anywhere`; full text in the link's accessible name.
- Date boundaries pinned in unit tests: a rolling week spanning 31 Dec to 1 Jan, `entriesThisYear` on 1 Jan and 31 Dec, `reviewYear` in January, a 29 Feb birthday in `lifeWeeks`, and browser today = server today + 1 (today's row missing).
- Deleted items: a goal or thought deleted in another tab disappears on next load; links to it hit the existing not-found handling.
- Concurrent tabs: theme follows the existing `data-theme` + `localStorage['daybook:theme']` flow; prompt offset key is shared per user as today.

## Data model

No change. No tables, columns, constraints or indexes; latest migration stays `000009`; no `000010`. Tenant key remains `user_id`. `app_settings.accent_color` (CHECK `green|blue|plum|terracotta|gold`) stays and is inert. Backups keep reading schema v1-4 and writing v4; `accentColor` stays in the format. No new browser storage outside `daybook:${userId}:*`.

## API contract

No route, request or response change. Consumed as-is:
- `GET /api/dashboard?month=YYYY-MM` (browser month) -> `200 {month:{daysWritten,wordsWritten,elapsedDays,completionPercent}, streak:{count,endsOn|null}, recentThoughts:[...], wishlist:{active,completed,dropped}, birthDate:string|null, activity:[{date,words}]}`.
- `GET /api/memories/on-this-day?date=YYYY-MM-DD&timeZone=Area/City` -> `200 {items: MemoryItem[]}`.
- `GET /api/wishlist` -> `200` list of `WishlistItem` with `state`.
- `PUT /api/settings` body still `{appearanceMode, accentColor, birthDate?}`; web keeps sending a valid `accentColor` (`lib/theme.ts:6-7`).
- Errors unchanged: `401 {error:{code:"UNAUTHENTICATED",message}}`, `403 FORBIDDEN_ORIGIN` on cross-origin writes, `400 invalid_input`, `500 storage_error`.

## UI

**Tokens.** Every custom property in the three theme blocks (`:root`, `[data-theme="dark"]`, system-dark media block; brace-free values for `styles.test.ts` `block()`). System-dark repeats the dark column. Contrast figures are WCAG ratios computed from these hex values.

| Token | Light | Dark | Fate |
|---|---|---|---|
| `--page` | `#f7f5f0` | `#161616` | kept |
| `--surface` (raised card) | `#ffffff` | `#1f1f1f` | kept |
| `--frame` (sidebar, top bar) | `#efece4` | `#0f0f0f` | new |
| `--surface-subtle` | `#eae8e3` | `#232323` | kept |
| `--select` | `#e1dfdb` | `#2c2c2b` | kept |
| `--hairline` (cards, frame edge, dividers) | `#e2ddd2` | `#2c2c2c` | new; replaces `--border` |
| `--control-border` (inputs, outlined buttons, search) | `#8c867b` | `#827e77` | new |
| `--border` | | | removed (split into `--hairline` and `--control-border`) |
| `--text` | `#1a1a1a` | `#f2efe8` | kept |
| `--text-muted` | `#656463` | `#a7a5a1` | kept (≥5.0:1 light, ≥6.7:1 dark on page/surface/frame) |
| `--accent` (fills) | `#e8652b` | `#f07a43` | kept, now orange |
| `--on-accent` | `#1a1a1a` | `#1a1a1a` | kept (white on `#e8652b` is ~3.8:1) |
| `--accent-mark` (small marks, icons) | `#b9471a` | `#f07a43` | new |
| `--ok` | `#2f7d55` | `#79c79b` | new |
| `--warn` | `#a2650f` | `#e3b25e` | new |
| `--bad` | `#b3363f` | `#f0a19c` | new; replaces `--danger` |
| `--danger` | | | removed (renamed `--bad`) |
| `--heat-0` | `#e3e1dd` | `#2a2a29` | kept, new value |
| `--heat-1` | `#f2c7b1` | `#5c3624` | kept, new value |
| `--heat-2` | `#efa482` | `#904e2f` | kept, new value |
| `--heat-3` | `#eb8252` | `#c4663a` | kept, new value |
| `--heat-4` | `#e8652b` | `#f07a43` | kept, new value |
| `--shadow`, `--shadow-lg`, `--backdrop` | unchanged | unchanged | kept for dialogs and menus only; cards use none |
| `--c-journal`, `--c-memories`, `--c-thoughts`, `--c-wishlist`, `--sec` | | | removed |
| `--t-1`, `--t-2`, `--t-3` | | | removed; `.chip-*` use `--select` + `--text`, `.pill.is-complete` uses `--ok` |
| `--radius`, `--radius-lg`, `--radius-sm` | unchanged | | kept (`:root` only) |

Heat thresholds stay 1-99, 100-249, 250-499, 500+. `public/offline.html` keeps its own four tokens with the new `--page`, `--surface`, `--hairline` (renamed from `--border`) and `--text` values.

**CSS.** Prototype rules translated to these named tokens inside `globals.css` (no `data-palette`, no `--p60/--p30/--p10` indirection, no override file). Sidebar and top bar use `--frame` with 1px `--hairline`. One card anatomy: `--surface`, 16px radius, 1px `--hairline`, no shadow. One `.tag` rule with 44px hit target; one pill style for `.filters`, `.wishlist-tabs` and tabs. Status pill: transparent background on `--surface`, 1px border and text in the tone colour (`neutral` = `--text-muted`), icon + label.

**States.** Loading `role="status"`, error `role="alert"` + Retry, empty copy as above, on every page that has them today.

**Accessibility.** Text ≥4.5:1 against its background, including pill text on `--surface`; control borders and meters ≥3:1; the frame hairline is decorative (~1.1:1 intended); orange fill carries ink text. Every visible `a`, `button` and `[role="tab"]` in page content is ≥44px tall except inline text links inside a sentence (`p a`); day marks are 44px tall with width shared across the row. Focus moves to the page h1 on navigation (`PageHeading`); visible focus ring uses `--text`. Status, streak marks and heatmap never rely on colour alone (labels, icons, `aria-label` with counts). Landing mockups stay `aria-hidden="true"` and static. Layout works at 320px wide, which also covers 200% zoom at 640px.

## Security and privacy

Front-end only. All data comes from existing `/api/*` routes behind `auth.Service.Middleware`, scoped by internal `user_id` (`postgres/read_models.go:40`). Cross-origin writes are rejected server-side by `auth.Service.Middleware` (`validOrigin`, `403 FORBIDDEN_ORIGIN`, `apps/api/internal/auth/auth.go:90,124`); the redesign adds no new write paths. Restoring `apps/web/next.config.ts` to main's version removes the branch's `/api/:path*` proxy to an arbitrary `DAYBOOK_DEV_API` host. Landing previews use only `SAMPLE_*` constants and never read the session cookie, so no user data appears signed-out. No new storage keys; prompt offset stays under `daybook:${userId}:`.

## Acceptance criteria

- AC-1 `globals.css` `:root`, `[data-theme="dark"]` and the system-dark block define exactly the token table's kept and new values, none of the removed names, and `input` borders use `var(--control-border)`; `styles.test.ts` asserts the whole table and drops its old `--c-*`, `--border` and `--accent` expectations (web-unit).
- AC-2 No `--c-journal`, `--c-memories`, `--c-thoughts`, `--c-wishlist`, `--sec`, `--t-1..3`, `s-(journal|memories|thoughts|wishlist|home)` or `s-${` remains in `apps/web/app`, `components` or `features` (web-unit, `styles.test.ts`), and no element on any AC-9 route has a class starting `s-` (e2e).
- AC-3 `--page`, `layout.tsx` themeColor, `public/theme-bootstrap.js`, `lib/theme.ts`, `app/manifest.ts` and `public/offline.html` all use `#f7f5f0` light and `#161616` dark; `theme.test.ts` reads all six files and `landing.test.ts` expects `#161616`. `public/sw.js` has a recomputed `precache-hash` and `CACHE = "daybook-static-v3"` (`service-worker.test.ts`) (web-unit).
- AC-4 No file named `prototype-*.css`, `prototype-layouts.tsx`, `prototype-palette.tsx`, no `apps/web/prototype/` directory, and no `data-palette`, `useProtoLayout` or `DAYBOOK_DEV_API` string in `apps/web/{app,components,features,lib,public}`, `apps/web/next.config.ts` or `apps/web/package.json`; `next.config.ts` has no `rewrites` (web-unit; test and build output are out of scope).
- AC-5 `dashboardStats`, `reviewYear` return the documented values for fixed fixtures: rolling week across 31 Dec / 1 Jan, `change` null when `prevWords` is 0, `typicalEntry` median with odd and even counts, `bestWeekday` tie to Sunday, `entriesThisYear` on 1 Jan and 31 Dec, `reviewYear("2027-01-05") === 2026`, and browser today one day after the last activity row (no crash, no double count); `lifeWeeks` with a 29 Feb birthday (web-unit, `test/dashboard-stats.test.ts`).
- AC-6 `goalStatus` returns Completed/ok, Overdue/bad, Dropped/neutral, "Starts {Mon D}"/neutral for upcoming, and On track vs Behind around the `progress + 10` threshold for active; `goalsInProgress` orders overdue, active by `endsOn`, upcoming by `startsOn` and drops complete/dropped (web-unit).
- AC-7 Signed in, `/dashboard` shows the "Home" h1, the greeting, the "Today’s prompt" region with exactly one `.primary` control, the streak card with 7 day marks, the four KPI tiles, year heatmap, On this day, words per day, goals with text status pills and recent thoughts (e2e).
- AC-8 "Different prompt" on `/dashboard` changes the prompt text and the journal page shows the same prompt for today; after today has words, Home shows "Keep writing" and no "Different prompt" button (e2e).
- AC-9 After client navigation focus lands on the h1 of `/dashboard` ("Home"), `/journal/{date}`, `/memories`, `/thoughts`, `/thoughts/new`, `/wishlist`, `/week`, `/year/{y}`, `/settings` and `/account`; the six `PageHead` routes render `.page-bar` with an icon tile (e2e, route-capture test updated).
- AC-10 Each wishlist goal in every tab, including Dropped and upcoming goals, renders as its own card with a `goalStatus` pill containing visible text (e2e).
- AC-11 Every visible `a`, `button` and `[role="tab"]` in page content on `/dashboard`, `/journal/{date}` and `/wishlist`, except `p a`, is at least 43.5px tall (e2e, same measurement as `inspectShell`).
- AC-12 Landing, auth and legal still pass `landing.test.ts` and `legal.test.ts`: mockups static and aria-hidden, data only in `SAMPLE_*`, every new string in `PAGE_COPY` (old preview labels replaced), one sign-in and two sign-up links (web-unit).
- AC-13 Auth pages show exactly one `.primary` button (submit) and the landing renders without console errors in light and dark (e2e, `public-pages.spec.ts`).
- AC-14 A web-unit test parses the three token blocks and asserts, per block: `--text` and `--text-muted` on `--page`, `--surface`, `--frame` ≥4.5; `--on-accent` on `--accent` ≥4.5; `--ok`, `--warn`, `--bad`, `--text-muted` on `--surface` ≥4.5; `--accent-mark` on `--page` ≥3; `--control-border` on `--page` and `--surface` ≥3 (web-unit).
- AC-15 `docs/CODEBASE.md` describes the new palette, legacy `accentColor`, theme-color values, layout D and the `/week` entry points, and `docs.test.ts` key terms still pass (web-unit).
- AC-16 `weeklySummary`, `streakNote` and `changeNote` return the exact strings of the copy table for each row, and none of their outputs contains a banned word (web-unit, `test/dashboard-stats.test.ts`).
- AC-17 With `/api/dashboard` stubbed by `page.route`: an empty account shows "A fresh page is waiting", "—" for Typical entry and "Add a goal"; a 500 shows `role="alert"` and Retry reloads; a held response shows `role="status"`; `birthDate: null` shows the `/settings` link instead of Life in weeks; a failed `/api/wishlist` shows no "Add a goal" (e2e).
- AC-18 At 320px and 360px wide, `/dashboard`, `/journal/{date}` and `/wishlist` have no horizontal overflow, and on `/dashboard` the prompt card sits above the streak card (e2e).
- AC-19 `/dashboard` links "Review your week" and "Week in review" to `/week` and "Year in review" to `/year/{reviewYear(today)}` (e2e; existing weekly-review test keeps passing).
- AC-20 `/dashboard`, `/wishlist`, `/thoughts` and `/journal/{date}` each show at most one visible `.primary` outside dialogs (e2e).

## Alternatives considered

- **Override layer (`redesign.css`)**: ships prototype CSS beside `globals.css` with the colour-mix indirection and aliases `--c-*` to ink. Smaller diff, but two competing stylesheets, specificity ties against `[data-theme]` rules, and section colours only half-retired.
- **Date-only goal status**: recomputes On track/Behind/Overdue from dates and ignores server `state`, so pills could disagree with the wishlist filter. Lost on correctness.
- **Send `timeZone` with `/api/dashboard`** to remove the browser/server date skew: needs an API change; the skew is documented instead.
- **Greeting as the h1**: changes the announced name with the time of day and breaks the route-capture and sign-in tests that expect "Home". Kept as a visible paragraph.
- **Remove `accentColor` now**: needs migration `000010`, backup v5, Go validation and fixture changes for no visible benefit. Deferred.
- **Recolour the app icon**: beyond the request; left as an open question.

## Open questions

- Retiring the four section colours reverses the 2026-10-23 decision (`docs/superpowers/specs/2026-10-23-redesign-design.md:10`). Default: retire them, as approved in this request.
- Thought-type colours `--t-1..3`: default removes them; chips stay distinguishable by their type name text.
- `accentColor`: default keeps it inert end to end (API, DB, backups, `lib/theme.ts`, `app-shell.tsx` normalisation to `green`), documented as legacy.
- Home h1: default keeps the visually-hidden "Home" h1 and shows the greeting as a non-heading paragraph.
- First KPI: default follows the approved prototype (Days written this month, `month.*`); the rolling 7-day count appears in the summary and streak marks instead.
- Typical entry: default is the median (robust to one long entry); the prototype used the mean.
- Prompt-card secondary actions: default keeps the prototype wording and form, "Different prompt" as an outlined button and "Capture a thought" as a quiet text link.
- `.primary` on Settings and Account: default keeps one orange submit per form card rather than outlining all but one.
- `apps/web/app/icon.svg` (teal today cell) and `public/screenshots/`: default leaves both unchanged and notes the teal icon as a deliberate exception in `CODEBASE.md`.
- Entries this year: default counts the calendar year of `today` (prototype counted the last 365 days).

## Verification and documentation

Commands: `npm test` (root and `apps/web/test`), `npm --prefix apps/web run build`, `npx --prefix apps/web playwright test` on the live stack with a throwaway signed-in account (`public-pages.spec.ts` signed out).

Tests to rewrite in the same change: `e2e/daybook.spec.ts` prompt shuffle (use the "Today’s prompt" region and its "Start today’s entry" link; the journal prompt by its region name), on-this-day (use `getByRole("region", { name: "On this day" })`, cards are `section` with `aria-labelledby` on their h2), route captures (add the `.page-bar`/focus checks; h1 names unchanged); `test/landing.test.ts` preview labels and theme-color hex; `test/styles.test.ts` token and `input` expectations; `test/theme.test.ts` file list; `test/service-worker.test.ts` hash. Visible copy uses the curly apostrophe (’) throughout.

`docs/CODEBASE.md` facts that change:
- The globals.css paragraph: replace "neutral palette (the primary accent is the text colour) with four section colours..." with the elevation scale, orange accent roles, accent data ramp and status colours; sections use icons and labels; `PageHead` takes an icon.
- `accentColor`: browser ignores it; API and backups keep it as a legacy field.
- Installable app: `--page`/theme-color values `#f7f5f0` / `#161616` across layout, bootstrap, `lib/theme.ts`, manifest and offline page; service worker cache `daybook-static-v3`; icon stays teal by exception.
- Home: layout D rows, `lib/dashboard-stats.ts`, `goalStatus`/`goalsInProgress` in `lib/wishlist.ts`; `/week` is linked from the Home streak card ("Review your week") and the words-per-day card, replacing "dashboard week strip".
- Public pages: Moleskine landing (cover CTA card, layout D preview), raised auth card, legal hairlines; keep `prompt-shuffle`, `/week`, `/api/review/year` and other `docs.test.ts` terms.
- Remove any mention of prototype palettes or `DAYBOOK_DEV_API` if present.
