# Moleskine Redesign and Overview + Coach Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the approved Moleskine colour system and the "Overview + Coach" Home (layout D) to every user, on every signed-in and public page. Retire the four section colours and every piece of prototype scaffolding.

**Architecture:**
- **Front end only.** No migration, sqlc query, Go domain, store, HTTP route or backup change. `apps/api` stays byte-identical to `main`.
- **Branch.** Cut `feature/moleskine-redesign` from `main`, not from `prototype/three-colour-palette`. The prototype is read with `git show prototype/three-colour-palette:<path>` and translated. That keeps the prototype commits, `next.config.ts` `rewrites()`, `DAYBOOK_DEV_API` and `apps/web/prototype/` out of history (AC-4 by construction), and follows the user's "branch off main" rule.
- **Tokens.** One token set in `apps/web/app/globals.css` (`:root`, `[data-theme="dark"]`, system-dark block) per the spec's token table. Prototype rules are translated into named tokens: no `data-palette`, no `--p60/--p30/--p10`, no override file.
- **Pure helpers.**
  - New `apps/web/lib/dashboard-stats.ts` holds `dashboardStats`, `reviewYear`, `weeklySummary`, `streakNote` and `changeNote`.
  - `apps/web/lib/wishlist.ts` gains `goalStatus` and `goalsInProgress`.
  - Every helper takes `today` and reads no clock.
- **Components.**
  - New `components/status-pill.tsx` is the one goal pill, used by Home, `/wishlist` and the landing preview.
  - `components/page-head.tsx` takes `icon: ReactNode` in place of `section`.
  - New `features/dashboard/home-view.tsx` is the presentational layout D (ported from the prototype `LayoutD` and its `Model`). `dashboard-page.tsx` keeps loading and the state machine, and renders `HomeView`.
- **Page colour copies.** The duplicated `--page` copies (layout, bootstrap, `lib/theme.ts`, manifest, offline page) move to `#f7f5f0` / `#161616`. `public/sw.js` gets a new `precache-hash` and `daybook-static-v3`.

**Tech Stack:**
- Next.js 16.3.3 App Router, React 19.3 and TypeScript 5.9. node:test via `tsx`, rendering markup with `react-dom/server` `renderToStaticMarkup` and `createElement`. `next/link` renders under `tsx` (checked).
- Playwright 1.63 against the Compose stack.
- Go 1.27.1, pgx v5 and sqlc 1.31.1 are untouched. They still run in the final verification as a no-drift guard.
- No new npm package and no new Go module.

**Spec:** `docs/superpowers/specs/2026-11-12-moleskine-redesign-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- Read `docs/CODEBASE.md`, `apps/web/AGENTS.md` and the spec first. Read the Next 16 docs under `apps/web/node_modules/next/dist/docs/` before writing page code. Source and tests win over docs.
- **Branch and commits.**
  - Work on `feature/moleskine-redesign`, cut from `main`.
  - Carry the untracked spec, this plan and `.claude/workflow-lessons.md` across. Leave `.claude/launch.json` untracked and unstaged.
  - Commit each task once its tests are green. Never push. Never touch live data without asking.
  - Never merge or delete `prototype/three-colour-palette`. That is the user's call.
- **No backend change.**
  - `git diff main --stat -- apps/api deploy scripts` stays empty.
  - No migration `000010`. Latest stays `000009`.
  - Backups stay v1-4 read and v4 write.
  - `PUT /api/settings` still sends a valid `accentColor` (`lib/theme.ts:6-7`, and `app-shell.tsx` normalises to `green`).
- **No new dependency.** `git diff main -- apps/web/package.json apps/web/package-lock.json apps/api/go.mod apps/api/go.sum` stays empty.
- **Commands.**
  - Web unit, one file: `cd apps/web && npx tsx --test test/<file>.test.ts`.
  - Web unit, the package: `npm --prefix apps/web test`.
  - Everything: `npm test` from the root.
  - Build: `npm --prefix apps/web run build`.
  - Go and sqlc run only in Docker, from Git Bash at the repo root. Run `docker info` first, and if it fails report Go and sqlc as **blocked**, not passed (workflow lesson).
    - Go: `PKG=./internal/<pkg>/... bash scripts/test-api.sh`.
    - sqlc: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 generate`. Use `diff` in place of `generate` for the drift check. Neither needs to run before the Final Task, because nothing in `apps/api` changes.
- **Today.**
  - `today` is the browser's `localDateString()`.
  - The greeting hour is `new Date().getHours()`, read in `dashboard-page.tsx` only.
  - "Week" is `lastDays(activity, today, 7)`. Copy says "last 7 days", never "this week".
  - Missing dates count as 0 words. Server/browser skew is accepted.
- **Copy** is verbatim from the spec's copy table. Visible text uses the curly apostrophe (’). Weekday names come from `weekdayName` in `lib/review.ts:26`, not from locale formatting, so tests are deterministic. No helper output contains "missed", "broke", "broken", "failed", "lost", "behind" or "should".
- **Primary actions.** `.primary` means `--accent` fill with `--on-accent` ink.
  - At most one visible `.primary` outside dialogs on `/dashboard`, `/wishlist`, `/thoughts` and `/journal/{date}`.
  - One per dialog.
  - One per form card on Settings and Account.
  - One submit on each auth page.
  - Everything else is outlined (`--control-border`) or a text link.
  - The focus ring, links, selected tabs and meter fills use `--text`.
- **Accessibility.**
  - Every visible `a`, `button` and `[role=tab]` in page content is ≥44px tall, except `p a`.
  - Day marks are 44px tall and share the row width.
  - Status never relies on colour alone.
  - No horizontal overflow at 320px.
  - Landing mockups stay `aria-hidden="true"` and static.
- **Kept unchanged:** `components/page-heading.tsx`, `components/charts.tsx` (`YearHeatmap`, `WordBars`, `LifeWeeks`), `confirm-dialog.tsx` (only its button class changes), `tag-list.tsx`, `lib/activity.ts`, `lib/dates.ts`, `lib/prompt-shuffle.ts`, `lib/memories.ts`, `lib/search.ts`, `lib/api.ts` and `features/journal/use-autosave.ts`. Do not recolour `app/icon.svg`, the PNG icons or `public/screenshots/`.
- **Live stack for e2e (user memory).**
  - Use real Gmail SMTP, an empty `.auth`, and a throwaway account verified via psql.
  - Rebuild `web` first. **Ask the user before rebuilding or starting containers.**
  - Clean up the account afterwards.
  - Playwright needs `DAYBOOK_E2E_BASE_URL` (loopback), `DAYBOOK_E2E_ALLOW_RESTORE=1` and `DAYBOOK_E2E_STORAGE_STATE` (an ignored file).

## Review Focus

1. Token table exactness in all three blocks, and that no `var(--border|--danger|--sec|--c-*|--t-*)` survives anywhere (AC-1, AC-2).
2. Date maths in `dashboardStats` and `goalStatus`: year boundaries, the missing today row, median rounding and weekday ties (AC-5, AC-6).
3. One `.primary` per page and the 44px targets after the CSS translation (AC-11, AC-20).
4. That no prototype string, file or `rewrites()` reached the branch (AC-4).

## Acceptance coverage

| Task | Covers |
|---|---|
| Task 1 | AC-4 |
| Task 2 | AC-5, AC-16 |
| Task 3 | AC-6 |
| Task 4 | AC-1, AC-14 |
| Task 5 | AC-3 |
| Task 6 | AC-2 (unit half, minus `features/dashboard` and `features/landing`), AC-9 (markup half) |
| Task 7 | AC-2 (unit half for `features/dashboard`), AC-7, AC-8, AC-17, AC-19, AC-20 (unit halves) |
| Task 8 | AC-10, AC-20 (unit halves) |
| Task 9 | AC-2 (unit half for `features/landing`), AC-12, AC-13 (unit half) |
| Task 10 | AC-2 (e2e half), AC-7, AC-8, AC-9, AC-10, AC-11, AC-13, AC-17, AC-18, AC-19, AC-20 |
| Final Task | AC-15 |

---

### Task 1: Branch from main and guard against prototype scaffolding

**Files:**
- Create: `apps/web/test/cleanup.test.ts`

**Covers:** AC-4

**Difficulty:** easy

- [x] Branch:
  - `git switch main && git switch -c feature/moleskine-redesign`.
  - Confirm `git status` shows only the spec, this plan, `.claude/workflow-lessons.md` and `.claude/launch.json`.
  - Confirm `ls apps/web/prototype apps/web/app/prototype-*.css` finds nothing.
- [x] Write the failing test `cleanup.test.ts` › "no prototype scaffolding ships" (use `node:fs` `readdirSync(..., { recursive: true })`). Assert:
  - No file in `apps/web/{app,components,features,lib,public}` is named `prototype-*.css`, `prototype-layouts.tsx` or `prototype-palette.tsx`.
  - `apps/web/prototype` does not exist.
  - No text file (skip `.png`, `.ttf`, `.woff2`) in those folders, nor `apps/web/next.config.ts` or `apps/web/package.json`, contains `data-palette`, `useProtoLayout` or `DAYBOOK_DEV_API`.
  - `next.config.ts` does not contain `rewrites`.
- [x] See it fail: it passes on `main` by construction, so create a throwaway `apps/web/app/prototype-x.css` holding `[data-palette]{}`. Run `cd apps/web && npx tsx --test test/cleanup.test.ts`. It must fail on both the file name and the string. Then delete the throwaway file.
- [x] Implement: nothing beyond the branch. The prototype is read later only through `git show prototype/three-colour-palette:<path>`.
- [x] Run the test and see it pass, then run `npm --prefix apps/web test`. Commit.

### Task 2: Dashboard statistics and copy helpers

**Files:**
- Create: `apps/web/lib/dashboard-stats.ts`
- Create: `apps/web/test/dashboard-stats.test.ts`

**Covers:** AC-5, AC-16

**Difficulty:** hard (dates, year boundaries, browser/server skew)

**Produces:**
- `dashboardStats(activity, today)` returns `{ week, weekWords, prevWords, change, daysThisWeek, words14, longest, typicalEntry, bestWeekday, entriesThisYear }`.
- `reviewYear(today): number`
- `weeklySummary(stats): string`
- `streakNote(count, startedToday): string`
- `changeNote(stats): string`

- [x] Write the failing tests in `test/dashboard-stats.test.ts`, all with fixed `today` strings and no clock:
  1. "rolling week spans 31 Dec to 1 Jan": `today` is `2027-01-03`, with rows on 2026-12-28, 2026-12-31 and 2027-01-02.
     - `week` has 7 dates from `2026-12-28`.
     - `weekWords` is the sum and `daysThisWeek` is 3.
     - `longest` is the earliest max on ties.
  2. "change is null when the previous week is empty, rounded otherwise": prev 0 gives `null`; prev 200 and week 250 give `25`; prev 300 and week 200 give `-33`.
  3. "typicalEntry is the median of written days in 91 days":
     - Odd `[100, 300, 200]` gives `200`.
     - Even `[100, 201, 300, 400]` gives `251`.
     - A row 92 days back is ignored.
     - No rows gives `null`.
  4. "bestWeekday ties go to Sunday": two Sundays and two Wednesdays give `0`. No rows gives `null`.
  5. "entriesThisYear counts today's calendar year up to today": on `2027-01-01` with rows on 2026-12-31 and 2027-01-01 it is `1`. On `2026-12-31` it counts every 2026 row and excludes a future-dated row.
  6. "reviewYear steps back in January": `reviewYear("2027-01-05") === 2026` and `reviewYear("2027-02-01") === 2027`.
  7. "browser today one day after the last row": the last row is `2026-11-11` and `today` is `2026-11-12`.
     - No throw.
     - `week.at(-1)` is `{ date: "2026-11-12", words: 0 }`.
     - `weekWords` equals the sum of the six included rows, with no double count.
  8. "lifeWeeks handles a 29 Feb birthday": `lifeWeeks("2024-02-29", "2024-03-07") === 1` and `lifeWeeks("2024-02-29", "2025-02-28") === 52`.
  9. "copy table strings" (AC-16), one assertion per row of the spec table with exact strings:
     - Summary with 0 words.
     - Summary with `1 word` (singular).
     - Summary with longest.
     - Summary with `change > 0` appended, and no sentence for null, 0 or negative.
     - All four `streakNote` rows.
     - All four `changeNote` rows.

     Counts ≥1000 are compared with `(1240).toLocaleString()` computed in the test.
  10. "no banned words": run every helper over a matrix of fixtures. Assert no output matches `/missed|broke|broken|failed|lost|behind|should/i`.
- [x] See it fail: `cd apps/web && npx tsx --test test/dashboard-stats.test.ts` fails with the module not found.
- [x] Implement in `lib/dashboard-stats.ts`:
  - Reuse `lastDays` and `addDays` from `lib/activity.ts` and `weekdayName` from `lib/review.ts`.
  - Weekday is `new Date(\`${date}T00:00:00Z\`).getUTCDay()`.
  - `week = lastDays(a, today, 7)`, `prev = lastDays(a, addDays(today, -7), 7)` and `words14 = sum(lastDays(a, today, 14))`.
  - `change = prevWords ? Math.round((weekWords - prevWords) / prevWords * 100) : null`.
  - Median: sort the written days' words from `lastDays(a, today, 91)`. With an even count use `Math.round` of the mean of the two middle values.
  - `bestWeekday = counts.indexOf(max)` when any day is written.
  - `entriesThisYear = a.filter(d => d.date.startsWith(today.slice(0, 4)) && d.date <= today).length`.
  - `reviewYear` is the expression lifted from `dashboard-page.tsx:131`.
  - Strings exactly as in the spec table, with `{d}` as a raw number and word counts via `toLocaleString()`.
  - No dedupe (the server already groups by date).
- [x] Run the test and see it pass, then run `npm --prefix apps/web test`. Commit.

### Task 3: Goal status, ordering and the status pill

**Files:**
- Modify: `apps/web/lib/wishlist.ts`
- Modify: `apps/web/test/wishlist.test.ts`
- Create: `apps/web/components/status-pill.tsx`
- Modify: `apps/web/components/icons.tsx` (one `alert` icon)

**Covers:** AC-6

**Difficulty:** medium (date-derived progress)

**Produces:**
- `type GoalTone = "ok" | "warn" | "bad" | "neutral"`
- `goalStatus(item, today): { label: string; tone: GoalTone }`
- `goalsInProgress(items, today): WishlistItem[]`
- `StatusPill({ status })`

- [x] Write the failing tests in `wishlist.test.ts`, reusing the existing `item` fixture with spreads:
  1. "goalStatus follows server state":
     - `complete` gives Completed/ok.
     - `overdue` gives Overdue/bad.
     - `dropped` gives Dropped/neutral.
     - `upcoming` with `startsOn: "2026-11-20"` gives `"Starts Nov 20"`/neutral.
  2. "active goals are On track within 10 points of expected": the goal runs 2026-09-01 to 2026-09-30 and `today` is `2026-09-16`, so expected is ≈51.7%.
     - Progress 42 gives On track/ok.
     - Progress 41 gives Behind/warn.
     - When `startsOn === endsOn`, expected is 0, so the goal is On track (prototype behaviour, pinned).
     - Expected is clamped to 0-100.
  3. "goalsInProgress orders overdue, active by endsOn, upcoming by startsOn, and drops complete and dropped". Ties go by `id`, and overdue goals are ordered by `endsOn` then `id`.
  4. "StatusPill renders visible text and its tone": `renderToStaticMarkup(createElement(StatusPill, { status: { label: "Behind", tone: "warn" } }))` contains `pill status is-warn`, an `svg` and `Behind`.
- [x] See it fail: `cd apps/web && npx tsx --test test/wishlist.test.ts` fails because the exports are missing.
- [x] Implement:
  - `expected = span > 0 ? clamp((Date.parse(today) - Date.parse(startsOn)) / span * 100, 0, 100) : 0`, with UTC midnight dates. The label is On track when `progress + 10 >= expected`.
  - "Starts {Mon D}" uses `new Date(\`${startsOn}T00:00:00Z\`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })`.
  - An unknown state gives `{ label: state, tone: "neutral" }`.
  - `goalsInProgress` filters with the same set that `wishlistMatchesFilter(item, "active")` uses, then sorts by rank (overdue 0, active 1, upcoming 2), then the date key, then `id`.
  - `StatusPill` renders `<span className={\`pill status is-${tone}\`}>{icon}{label}</span>`. Icons: ok uses `icons.check`, warn and bad use the new `icons.alert`, upcoming uses `icons.calendar`, and dropped uses `icons.close`.
- [x] Run the test and see it pass, then run `npm --prefix apps/web test`. Commit.

### Task 4: Colour tokens and the stylesheet translation

**Files:**
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/test/styles.test.ts`

**Covers:** AC-1, AC-14

**Difficulty:** medium

- [x] Write the failing tests in `styles.test.ts`:
  1. Replace "section colours and heat ramp match the spec" with "tokens match the spec table in light, dark and system dark". It needs:
     - An `expected` record holding **every** kept and new token from the spec table.
     - `--page`, `--surface`, `--frame`, `--surface-subtle`, `--select`, `--hairline`, `--control-border`, `--text`, `--text-muted`, `--accent`, `--on-accent`, `--accent-mark`, `--ok`, `--warn`, `--bad` and `--heat-0..4`, each checked against all three blocks.
     - A check that each block lacks `--border:`, `--danger:`, `--c-journal|memories|thoughts|wishlist:`, `--sec:` and `--t-[123]:`.
     - The existing "no plum" assertion, kept.
  2. Change "text inputs keep their size…" so the `input` border uses `1px solid var(--control-border)`.
  3. "colour pairs meet WCAG contrast" (AC-14). Write a ~10-line `hex → relative luminance → ratio` helper in the test, then check each of the three blocks:
     - `--text` and `--text-muted` on `--page`, `--surface` and `--frame` are ≥4.5.
     - `--on-accent` on `--accent` is ≥4.5.
     - `--ok`, `--warn`, `--bad` and `--text-muted` on `--surface` are ≥4.5.
     - `--accent-mark` on `--page` is ≥3.
     - `--control-border` on `--page` and `--surface` is ≥3.
  4. "no var() refers to a removed token": `globals.css` has no `var(--border)`, `var(--danger)`, `var(--sec`, `var(--c-` or `var(--t-`.
- [x] See it fail: `cd apps/web && npx tsx --test test/styles.test.ts`.
- [x] Implement:
  - **Token blocks.** Rewrite the three blocks with the spec values. They stay brace-free, the system block repeats the dark column, and `--radius*` stays in `:root` only.
  - **Renames.** Replace every `var(--border)` (116 matches of the removed names today):
    - `--hairline` for cards, dividers and the frame edge.
    - `--control-border` for `input`, `select`, `textarea`, outlined `button`, `.ghost` and the search trigger.
    - Rename `--danger` to `--bad` (`.danger` at :230-231).
  - **Section colours.** Delete every `var(--sec)` and `s-*` rule, including `.prompt` border-left `var(--sec)` at :390. `.chip-0..2` use `--select` and `--text`. `.pill.is-complete` uses `--ok`. Merge the duplicate `.tag` (:419, :463) into one rule with a 44px hit target.
  - **Translate the prototype.** Read each file with `git show prototype/three-colour-palette:apps/web/app/prototype-{moleskine,pages,dashboard}.css`:
    - Map `--mk-page` to `--page`, `--mk-card` to `--surface`, `--mk-chrome` to `--frame`, `--mk-line` to `--hairline`, `--mk-control` to `--control-border` and `--mk-accent-mark` to `--accent-mark`.
    - Map `--dx-accent` to `--accent`, `--dx-on-accent` to `--on-accent`, and `--dx-ok/warn/bad` to `--ok/warn/bad`.
    - Strip every `:root[data-palette…]` prefix.
    - Keep only the rules that layout D and the pages use. Drop `.dx-a`, `.dx-c` and the `?variant` palettes.
    - Keep the prototype class names (`dx-*`) to avoid a second translation, except the names the spec fixes (`home-greeting`).
  - **Frame and cards.** The sidebar and top bar use `--frame` with a 1px `--hairline`. Cards use `--surface`, a 16px radius, a 1px `--hairline` and no shadow. `--shadow*` stays for dialogs and menus only.
  - **Pills and primaries.** One pill rule for `.filters`, `.wishlist-tabs` and tabs. The status pill `.pill.status` has a transparent background and a 1px border plus text in the tone colour (`.is-ok`, `.is-warn`, `.is-bad` and `.is-neutral` → `--text-muted`). `.primary` uses `--accent` with `--on-accent`. The focus ring uses `--text`.
  - **Home grid.** At most 760px it is one column in the spec order. The KPI band is 2×2 down to 480px and one column below that. `.dx-day` is 44px tall and `flex: 1`.
- [x] Run the test and see it pass, then run `npm --prefix apps/web test`.
  - `test/landing.test.ts` "phones hide the mockup month labels" must still match. Keep the `@media (max-width: 480px)` `.landing-mock .heat-months` rule.
  - `theme.test.ts` will now fail on `--page` until Task 5. Do Task 5 before committing, or commit both together.

### Task 5: Page colour copies, offline page and service worker cache

**Files:**
- Modify: `apps/web/app/layout.tsx`, `apps/web/public/theme-bootstrap.js`, `apps/web/lib/theme.ts`, `apps/web/app/manifest.ts`, `apps/web/public/offline.html` and `apps/web/public/sw.js`
- Test: `apps/web/test/theme.test.ts`, `apps/web/test/landing.test.ts:38` and `apps/web/test/service-worker.test.ts`

**Covers:** AC-3

**Difficulty:** medium (service worker cache contract)

- [x] Write the failing tests:
  - `theme.test.ts`:
    - The `applyThemeColor` expectations move to `#161616` and `#f7f5f0`.
    - "title-bar colours match --page…" becomes a list of six files: css, layout, bootstrap, `lib/theme.ts`, `app/manifest.ts` and `public/offline.html`. It loops over `["#f7f5f0", "#161616"]` for each file except the manifest, which is light only (`background_color` and `theme_color` are `#f7f5f0`). It asserts the old `#f7f7f5` and `#171716` appear in none of them.
    - The offline page has `--hairline:` and no `--border:`.
  - `landing.test.ts:38` expects `["#161616"]`.
  - `service-worker.test.ts` gets a new "cache name is daybook-static-v3" test that reads `sw.js` and matches `const CACHE = "daybook-static-v3"`. In AC-4, `keys` becomes `["daybook-static-v1", "daybook-static-v2", "daybook-static-v3", "other-cache"]` and `deleted` becomes `["daybook-static-v1", "daybook-static-v2"]`.
- [x] See it fail: `cd apps/web && npx tsx --test test/theme.test.ts test/landing.test.ts test/service-worker.test.ts`.
- [x] Implement:
  - Replace the hex values in the six files.
  - `offline.html` keeps its own four tokens with the new `--page`, `--surface`, `--hairline` (renamed from `--border`, and its rule at :12 uses it) and `--text`, in all three of its blocks.
  - Bump `CACHE` to `daybook-static-v3`.
  - Recompute the hash: `node -e "const c=require('crypto'),f=require('fs');console.log(c.createHash('sha256').update(f.readFileSync('apps/web/public/offline.html')).update(f.readFileSync('apps/web/public/icon-192.png')).digest('hex'))"`. Write it to `sw.js` line 1.
- [x] Run the tests and see them pass, then run `npm --prefix apps/web test`. Commit (together with Task 4 if it was left uncommitted).

### Task 6: Retire section classes; PageHead takes an icon

**Files:**
- Modify: `apps/web/components/page-head.tsx`, `apps/web/components/app-shell.tsx:392,400`, `apps/web/components/search-palette.tsx:187`, `apps/web/features/memories/memories-page.tsx:70-71`, `apps/web/features/review/week-page.tsx:38,55,65,75`, `apps/web/features/review/year-page.tsx:33`, `apps/web/features/thoughts/thought-list-page.tsx:81`, `apps/web/features/wishlist/wishlist-page.tsx:124,133`, `apps/web/features/journal/journal-page.tsx:251,288,337` and `apps/web/features/settings/settings-page.tsx:97-98`
- Not modified here: `apps/web/features/dashboard/dashboard-page.tsx` (s-* at :25,122,128,133,150,160) is rewritten in Task 7, so the walk skips `features/dashboard` until then. `apps/web/features/landing/*` is skipped until Task 9.
- Test: `apps/web/test/styles.test.ts`
- Create: `apps/web/test/page-head.test.ts`

**Covers:** AC-2 (unit half), AC-9 (markup half)

**Difficulty:** medium

- [x] Write the failing tests:
  - `styles.test.ts` › "no section colour remains in source". Walk `apps/web/{app,components,features}` for `.ts`, `.tsx` and `.css`, and assert none matches `/--c-(journal|memories|thoughts|wishlist)|--sec\b|--t-[123]\b|\bs-(journal|memories|thoughts|wishlist|home)\b|s-\$\{/`. Keep a `skip` list of `["features/dashboard", "features/landing"]` in the test; Task 7 removes the first entry and Task 9 the second. Report each offending file and line in the assertion message.
  - `page-head.test.ts` › "PageHead renders a plain page-bar with an icon tile". `renderToStaticMarkup(createElement(PageHead, { icon: sectionIcon("memories"), title: "Memories", sub: "x" }))` contains `class="page-bar"`, `class="badge"`, an `<svg` and `<h1 tabindex="-1">Memories</h1>`, and does not contain ` s-`.
- [x] See it fail: `cd apps/web && npx tsx --test test/styles.test.ts test/page-head.test.ts`. The grep lists the files above, and the PageHead props mismatch fails.
- [x] Implement:
  - `PageHead({ icon, title, sub, children })` renders `<div className="page-bar"><span className="badge">{icon}</span>…`.
  - Callers pass `sectionIcon("memories" | "thoughts" | "wishlist" | "journal")`. `/week` passes `sectionIcon("home")`.
  - Settings replaces its intro (`main`'s `PageHeading` + `p.page-intro`) with `<PageHead icon={icons.settings} title="Settings" sub="Set up your writing space and keep it safely backed up." />`.
  - Drop every `s-*` class from the shell side items (:392,400), the search palette result (:187, keep `palette-result` and the `palette-mark` icon), the memories timeline, the three week cards (:55,65,75), the wishlist panel `section` (:133, keep `card wishlist-list` for Task 8), and the journal `page-bar`/`paper` (:251,288) and day-thoughts card (:337). The icons stay.
  - Landing (`mockups.tsx`, `landing-page.tsx:29`) is handled in Task 9 and the dashboard in Task 7; both stay in the walk's `skip` list until then.
- [x] Run the tests and see them pass, then run `npm --prefix apps/web test` and `npm --prefix apps/web run build` (to catch type errors in callers). Commit.

### Task 7: Home layout D

**Files:**
- Create: `apps/web/features/dashboard/home-view.tsx` (ported from `git show prototype/three-colour-palette:apps/web/features/dashboard/prototype-layouts.tsx`: `Model` :48, `PromptCard` :94, `WeekDays`, `Card`, `Stat`, `Spark`, `Memory`, `Goals`, `Thoughts` and `LayoutD` :338)
- Modify: `apps/web/features/dashboard/dashboard-page.tsx`
- Modify: `apps/web/app/globals.css` (only if Task 4 missed a `dx-*` rule)
- Create: `apps/web/test/home-view.test.ts`
- Modify: `apps/web/test/styles.test.ts` (remove the Task 6 `features/dashboard` skip)

**Covers:** AC-2 (unit half for `features/dashboard`), AC-7, AC-8, AC-17, AC-19, AC-20 (unit halves; e2e in Task 10)

**Difficulty:** medium

**Produces:** `HomeView({ m }: { m: Model })`. `Model` is `{ today, name, greeting, prompt, startedToday, onNewPrompt, dashboard, memories: MemoryItem[] | null, goals: WishlistItem[] | null }`, and `goals` holds the loaded list (`null` while loading or after a failure).

- [x] Write the failing tests in `test/home-view.test.ts`. Render `createElement(HomeView, { m })` with `renderToStaticMarkup` and a fixed `today = "2027-01-05"`.
  1. "full account": the markup contains:
     - `p class="home-greeting"` with `Good morning, Sam`, and no `<h1`.
     - `aria-label="Today’s prompt"`, with exactly one `class="…primary…"` (count the matches) and text `Start today’s entry` linking to `/journal/2027-01-05`.
     - A `Different prompt` button and a `Capture a thought` link to `/thoughts/new`.
     - The weekly summary string.
     - 7 day links with `aria-label`s ending `words` or `, not written`.
     - `href="/week"` twice ("Review your week" and "Week in review").
     - `href="/year/2026"` ("Year in review", using `reviewYear`).
     - `aria-label="At a glance"` with the labels Days written, Words, last 14 days, Typical entry and Entries this year.
     - The On this day card with `All memories` linking to `/memories`.
     - At most 4 goals, each with a `pill status` holding text, plus the note `{active} active · {completed} completed`.
     - At most 4 recent thoughts linking to `/thoughts`.
     - The Life in weeks grid.
  2. "started today": `startedToday: true` gives `Keep writing`, the prompt text is still present, and there is no `Different prompt`.
  3. "empty account" (AC-17 unit half):
     - `A fresh page is waiting`.
     - The summary `No pages in the last 7 days yet. Today’s prompt is below.`
     - `A fresh start is one line away.` and 0 written marks.
     - `Days written` 0 of N, and the Typical entry value `—` with its note.
     - `Add a goal` linking to `/wishlist` when `goals: []`.
  4. "optional loads":
     - `memories: null` renders no On this day card.
     - `goals: null` renders the goals head and `Open wishlist` link, but no `Add a goal`.
     - `birthDate: null` renders `Add your birth date in Settings to see your life in weeks.` with a `/settings` link and no life grid.
  5. "long titles": a 300-character goal title appears in full in its link's accessible name (`aria-label` or text). The CSS clamp is checked in e2e.
  6. `styles.test.ts`: drop `"features/dashboard"` from the section-colour walk's `skip` list, and assert the `home-view.test.ts` markups contain no ` s-` class.
- [x] See it fail: `cd apps/web && npx tsx --test test/home-view.test.ts test/styles.test.ts`. `home-view.test.ts` fails with the module not found, and the walk lists `dashboard-page.tsx:25,122,128,133,150,160`.
- [x] Implement:
  - **Port.** Port `LayoutD` and its pieces to `home-view.tsx`.
    - Replace `derive()` with `dashboardStats`, and `streakLine` with `streakNote(d.streak.count, m.startedToday)`.
    - Use `weeklySummary` and `changeNote`, the `typicalEntry`/`bestWeekday` notes from the copy table, and `entriesThisYear`.
    - Replace the local `goalStatus` with `goalStatus` + `StatusPill`, and the goals list with `goalsInProgress(m.goals, today).slice(0, 4)`.
    - `Year in review` links to `/year/${reviewYear(today)}`.
  - **Copy changes from the prototype.**
    - The On this day link label is "All memories".
    - The goals link is "Open wishlist" and its head note is `${active} active · ${completed} completed` from `dashboard.wishlist`.
    - The prompt card `section` uses `aria-label="Today’s prompt"` (curly). It gets a `p.prompt-text` and "A fresh page is waiting" above the prompt when `weekWords === 0 && streak.count === 0`.
    - "Different prompt" renders only when `!startedToday`.
  - **Structure.**
    - The greeting is a `p.home-greeting` under a date eyebrow.
    - Each card is a `section aria-labelledby` pointing to its `h2`. The prototype used `h3.dx-h3`; switch to `h2` so the page outline under the hidden h1 is correct.
    - The streak card is `aria-labelledby` its "Writing streak" `h2`.
    - The day marks `ol` is labelled "Last 7 days".
  - **`dashboard-page.tsx`.**
    - Keep the effects, error, loading and `heading` exactly as they are.
    - Store the **unfiltered** wishlist (`setGoals(items)`), because `goalsInProgress` filters.
    - Render `<>{heading}<HomeView m={…} /></>`.
    - Delete `CardTitle`, the stat strip, the week strip, `entriesThisYear` and the old JSX. Drop now-unused imports. No `s-*` class survives in `features/dashboard`.
- [x] Run the tests and see them pass, then run `npm --prefix apps/web test` and `npm --prefix apps/web run build`. Commit.

### Task 8: Signed-in pages: wishlist cards, journal prompt card, danger buttons, primaries

**Files:**
- Modify: `apps/web/features/wishlist/wishlist-page.tsx:131-165`, `apps/web/features/journal/journal-page.tsx:293-297`, `apps/web/components/confirm-dialog.tsx:50`, `apps/web/features/account/account-page.tsx`, `apps/web/features/thoughts/thought-editor-page.tsx` and `apps/web/app/globals.css`
- Create: `apps/web/test/pages.test.ts`

**Covers:** AC-10, AC-20 (unit halves; e2e in Task 10)

**Difficulty:** medium

- [x] Write the failing tests in `test/pages.test.ts` (source-level, like `theme.test.ts` shell checks):
  1. "wishlist cards use goalStatus pills":
     - `wishlist-page.tsx` imports `goalStatus` and `StatusPill`.
     - Each item `article` has `className` containing `card`.
     - The list wrapper no longer carries `card` (each goal is its own card).
     - The `item.state[0].toUpperCase()` label is gone.
  2. "journal prompt matches the dashboard prompt card": `journal-page.tsx` renders `<section className="prompt-card" aria-label="Today’s prompt">` with a `p.prompt-text`, and still calls `readPromptOffset`/`writePromptOffset` with `userId`.
  3. "one primary per page outside dialogs": count `"primary"` class occurrences, with `wishlist-dialog` and thought-type dialog files excluded:
     - `home-view.tsx` is 1.
     - `wishlist-page.tsx` is 1.
     - `thought-list-page.tsx` is 1.
     - `journal-page.tsx` is 2, and they sit in mutually exclusive branches. Assert the conflict-restore button and "Start writing" are not both rendered when `otherDevice.text !== false`, by reading the condition at :293 and :320.
  4. "destructive confirm uses --bad": `globals.css` `.danger` uses `var(--bad)`, and `confirm-dialog.tsx` keeps `className="danger"`.
- [x] See it fail: `cd apps/web && npx tsx --test test/pages.test.ts`.
- [x] Implement:
  - **Wishlist.**
    - Remove `card` from the `section` panel (Task 6 already removed `s-wishlist`), and give each `article` the `card wishlist-card` class.
    - Replace the `wishlist-state pill is-${item.state}` paragraph with `<StatusPill status={goalStatus(item, today)} />`, where `today` is `localDateString()` (read once in the component, as other pages do).
    - Titles clamp to 2 lines with `overflow-wrap:anywhere` in CSS.
    - Keep `.wishlist-state` on the pill wrapper so the existing e2e `locator(".wishlist-state")` text checks for "Completed" and "Dropped" (`daybook.spec.ts:476` and `:482`) keep passing. The "Active" check after Restore (`:484`) breaks, because active goals now show "On track" or "Behind". Task 10 rewrites it.
  - **Journal.**
    - The today-only prompt becomes `section.prompt-card[aria-label="Today’s prompt"]` with `p.prompt-text` and the outlined "Different prompt" button.
    - The offset key, sticky `.paper-foot` and `useAutosave` are unchanged.
    - "Start writing" and the conflict-restore button keep `.primary`. Confirm they are never both visible; if they can be, make "Start writing" render only when `otherDevice.text === false`.
  - **Primaries elsewhere.** Every other `.primary` outside dialogs on these four pages becomes plain (outlined). Settings and Account keep one `.primary` per form card.
  - **Headers.** The thought editor and Account headers keep their own `PageHeading` and are restyled only through tokens.
- [x] Run the test and see it pass, then run `npm --prefix apps/web test` and `npm --prefix apps/web run build`. Commit.

### Task 9: Public pages: landing, auth and legal

**Files:**
- Modify: `apps/web/features/landing/mockups.tsx` (start from `git show prototype/three-colour-palette:apps/web/features/landing/mockups.tsx`), `apps/web/features/landing/landing-page.tsx`, `apps/web/features/account/auth-forms.tsx:50,93,113,151,174`, `apps/web/features/account/auth-page.tsx`, `apps/web/features/legal/legal-page.tsx` and `apps/web/app/globals.css`
- Test: `apps/web/test/landing.test.ts`, `apps/web/test/legal.test.ts` and `apps/web/test/styles.test.ts` (remove the Task 6 `features/landing` skip)

**Covers:** AC-2 (unit half for `features/landing`), AC-12, AC-13 (unit half)

**Difficulty:** medium

- [x] Write the failing tests:
  - `landing.test.ts` `PAGE_COPY`:
    - Remove "Words this month", "Current streak" and "Active goals".
    - Add the Home preview labels, which come from the spec strings: "Writing streak", "Words, last 14 days", "Typical entry", "Entries this year" and "Goals in progress".
    - Add the pill labels used by the wishlist preview ("On track", "Behind", "Completed", as used).
    - Add the sample summary text. Keep "Days written", "A year of pages", "Words per day" and "Start your Daybook.".
  - `landing.test.ts` › new "auth forms have exactly one primary submit each": `auth-forms.tsx` has one `className="primary"` per form function, on its `type="submit"` button.
  - `styles.test.ts`: drop the `features/landing` skip from the section-colour walk.
- [x] See it fail: `cd apps/web && npx tsx --test test/landing.test.ts test/styles.test.ts test/legal.test.ts`.
- [x] Implement:
  - **`mockups.tsx`.** Bring it over, then:
    - Remove every `s-*` Frame class.
    - Rewrite `SAMPLE_HOME_STATS` to the four layout D KPI labels.
    - Build the wishlist preview from a `SAMPLE_WISHES` status, rendered with `StatusPill`. It is static, and its data stays in `SAMPLE_*` constants.
    - Delete the `// PROTOTYPE` comment.
  - **Landing.** A hairline nav, raised `aria-hidden` preview windows, an orange band on the hero notebook, and a black cover CTA card with a band around "Start your Daybook.". The `/sign-in` link count stays 1 and `/sign-up` stays 2.
  - **Auth.** A raised card, and a `className="primary"` on each submit. Every other button stays outlined.
  - **Legal.** Hairline section breaks.
  - **Copy.** Every new visible string goes in `PAGE_COPY` with curly apostrophes.
- [x] Run the tests and see them pass, then run `npm --prefix apps/web test`. Commit.

### Task 10: End-to-end coverage on the live stack

**Files:**
- Modify: `apps/web/e2e/daybook.spec.ts` (:428-438, :484, :541-548, :677-683 and :696-718, plus new tests)
- Modify: `apps/web/e2e/public-pages.spec.ts`

**Covers:** AC-2 (e2e), AC-7, AC-8, AC-9, AC-10, AC-11, AC-13, AC-17, AC-18, AC-19, AC-20

**Difficulty:** medium

- [x] Write the tests. Import `reviewYear` from `../lib/dashboard-stats` and `localDateString` (already imported).
  - **"prompt shuffle carries from dashboard to journal"** (AC-8):
    - `const card = page.getByRole("region", { name: "Today’s prompt" })`, with text from `card.locator(".prompt-text")` and href from `card.getByRole("link", { name: "Start today’s entry" })`.
    - On the journal, `page.getByRole("region", { name: "Today’s prompt" }).locator(".prompt-text")` has the shuffled text.
    - Then type a line, wait for `savedStatus`, and `goto("/dashboard")`. Expect the link "Keep writing", and `getByRole("button", { name: "Different prompt" })` to have count 0.
  - **Wishlist restore label (`:484`)**: after Restore, expect `active.locator(".wishlist-state")` `toHaveText("On track")` in place of "Active". The fixture item runs from 2000-01-01 to 9999-12-31, so expected progress is about 0.3% and any progress gives On track.
  - **"on this day card"**: `page.getByRole("region", { name: "On this day" })`, with the rest unchanged.
  - **"weekly review"** (AC-19): keep the click on "Review your week". Add these, with `today = localDateString()`:
    - `getByRole("link", { name: /Week in review/ })` has `href="/week"`.
    - `getByRole("link", { name: /Year in review/ })` has `href="/year/${reviewYear(today)}"`.
  - **"desktop and mobile route captures"** (AC-2, AC-9 markup):
    - Add `["week", "/week", "Your week"]` and `["year", \`/year/${year}\`, \`${year} in review\`]`.
    - For the six PageHead routes, expect `.page-bar .badge svg` to be visible.
    - On every route, `page.evaluate(() => [...document.querySelectorAll("[class]")].filter(e => [...e.classList].some(c => c.startsWith("s-"))).length)` is `0`.
  - **New "client navigation focuses each page h1"** (AC-9, desktop only via `test.skip(testInfo.project.name !== "desktop")`). Start at `/dashboard` and reach each page through in-app links, expecting `getByRole("heading", { level: 1, name })` `toBeFocused()` after each:
    - Primary navigation: Memories, Thoughts, Wishlist and Home.
    - The "Today’s entry" side item, for the journal date h1.
    - "New thought" on `/thoughts`.
    - "Review your week".
    - "Year in review".
    - The account menu's Settings and Account settings.
  - **New "Home renders every layout D card"** (AC-7): the hidden h1 "Home" and the visible `.home-greeting`.
    - The "Today’s prompt" region has `locator(".primary")` count 1.
    - The "Writing streak" region has 7 day links.
    - The "At a glance" region has its four labels.
    - The "A year of pages", "On this day", "Words per day", "Goals in progress" and "Recent thoughts" regions are visible.
    - Every `.pill.status` in Goals has non-empty text.
  - **New "Home empty, error, loading and optional states"** (AC-17). Use `page.route("**/api/dashboard*", …)`:
    1. An empty payload (`month` zeros, `streak {count:0,endsOn:null}`, `[]`s, `birthDate:null`), with `/api/wishlist` fulfilled `[]`:
       - "A fresh page is waiting".
       - The Typical entry tile shows "—".
       - "Add a goal" links to `/wishlist`.
       - The `/settings` link shows in place of Life in weeks.
    2. A 500 shows `role=alert`. Switch the route to the empty payload, click Retry, and the greeting appears.
    3. A held route (resolve later) shows `getByRole("status", { name: /Loading your home page/ })`.
    4. `/api/wishlist` fulfilled with 500 shows the "Goals in progress" region but no "Add a goal".
  - **New "wishlist cards and pills in every tab"** (AC-10). Stub `/api/wishlist` with five items, one per state (complete, dropped, upcoming with a future `startsOn`, active and overdue). For each tab of `getByRole("tablist", { name: "Wishlist status" })`, every `article` in the panel has class `card` and a `.pill.status` with non-empty text. The Dropped and upcoming items are found in their tabs.
  - **New "touch targets and one primary"** (AC-11, AC-20). On `/dashboard`, `/journal/${today}`, `/wishlist` and `/thoughts`, evaluate in the page:
    - Every visible `main a, main button, main [role=tab]` not matching `p a` has `getBoundingClientRect().height >= 43.5`. Report failures as `tag text WxH` (as in `inspectShell`). Skip `/thoughts` for this check.
    - Visible `.primary` elements not inside `[role=dialog], dialog` number at most 1.
  - **New "narrow widths"** (AC-18). For widths 320 and 360 (`page.setViewportSize({ width, height: 740 })`), each of `/dashboard`, `/journal/${today}` and `/wishlist` uses `fits(page, …)`. On `/dashboard`, the "Today’s prompt" region box `y` is less than the "Writing streak" region box `y`.
  - **`public-pages.spec.ts` new "auth pages have one primary and the landing logs no errors"** (AC-13):
    - For `/sign-in`, `/sign-up`, `/forgot-password` and `/reset-password`, visible `button.primary` count is 1.
    - For `/` in light and in dark (via `open(…, mode)`), collect `page.on("console")` errors and `pageerror`. Expect `[]` after the load settles.
- [ ] See it fail.
  - Ask the user, then rebuild the web image on the current `main` code: `docker compose -f deploy/compose.yaml up -d --build web`.
  - Create the throwaway account per the live-stack memory.
  - Run `cd apps/web && DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318 DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_STORAGE_STATE=<ignored .auth file> npx playwright test`.
  - The new and rewritten tests fail on the old markup.

  Alternatively, skip the old-image run: a rebuild is minutes, and the failing state is already shown by the unit tests of Tasks 6-9. Record which you chose.
- [ ] Implement: fix only what the e2e exposes. Usual suspects:
  - Sub-44px links in card heads (`.dx-link`) and `.tag`.
  - Overflow from the KPI band or `dx-week` at 320px.
  - A stray `.primary`.
- [ ] Run the tests and see them pass. Rebuild `web` with the branch, then run the full Playwright suite (desktop and mobile projects), then `npm --prefix apps/web test`. Clean up the throwaway account. Commit.

### Final Task: verification and documentation

**Files:**
- Modify: `docs/CODEBASE.md`
- Modify: `apps/web/test/docs.test.ts`

**Covers:** AC-15

**Difficulty:** easy

- [x] Write the failing test: in `docs.test.ts` "CODEBASE.md documents each feature's key terms", add `"lib/dashboard-stats.ts"`, `"goalStatus"`, `"#f7f5f0"`, `"daybook-static-v3"` and `"--control-border"`. For the rest of AC-15 also add `"features/dashboard/home-view.tsx"` and `"layout D"` (layout D), `"Review your week"` and `"Week in review"` (the two Home entry points to `/week`, next to the existing `/week` term), and ``"legacy `accentColor` field"`` (the current doc mentions `accentColor` without that phrase, so this term fails until the line 13 rewrite below). Add the assertions `!doc.includes("four section colours")`, `!doc.includes("dashboard week strip")` and `!doc.includes("DAYBOOK_DEV_API")`.
- [x] See it fail: `cd apps/web && npx tsx --test test/docs.test.ts`.
- [x] Implement. Update `docs/CODEBASE.md`, removing obsolete statements rather than keeping history (lesson: grep every occurrence of each stale string, not just the first):
  - **Line 13 (globals.css paragraph).** Replace "neutral palette (the primary accent is the text colour) with four section colours…" with:
    - The elevation scale (`--page`, `--surface`, `--frame`, `--hairline`, `--control-border`).
    - The orange accent roles (`--accent` fills with `--on-accent` ink, and `--accent-mark` for small marks).
    - The `--heat-0..4` orange data ramp, and `--ok`/`--warn`/`--bad` for status only.
    - Sections use icons and labels. `PageHead` takes an icon.
    - Replace the existing "historical `accentColor` setting" sentence with one using the exact phrase "legacy `accentColor` field": the browser ignores it and the API and backups keep it.
  - **Line 11 (app paragraph).**
    - `/week` is "linked from the Home streak card ("Review your week") and the words-per-day card ("Week in review")", replacing "dashboard week strip".
    - "The dashboard hero and today's journal prompt" becomes "the Home prompt card and today's journal prompt".
    - Add Home "layout D" (use that exact phrase): rows, `features/dashboard/home-view.tsx`, `lib/dashboard-stats.ts`, `goalStatus`/`goalsInProgress` in `lib/wishlist.ts`, and `components/status-pill.tsx`, also used by `/wishlist` and the landing preview. Note that the browser computes "last 7 days" from its own today while streak and goal `state` use server today (accepted skew).
  - **Line 15 (installable app).**
    - `themeColor`, the bootstrap, `lib/theme.ts`, the manifest and `offline.html` use `#f7f5f0` / `#161616`, and the unit test checks all six files.
    - The cache is `daybook-static-v3`.
    - `icon.svg` keeps its teal today cell as a deliberate exception.
  - **Line 13 (public pages).** Moleskine landing (cover CTA card, layout D preview), raised auth card with one primary submit, and legal hairlines.
  - **Line 39 (Verification).** Add `test/dashboard-stats.test.ts`, `test/home-view.test.ts`, `test/pages.test.ts` and `test/cleanup.test.ts` if the paragraph lists unit files; it currently lists only a few, so add just a short clause.
  - Keep `prompt-shuffle`, `/week`, `/api/review/year` and every other `docs.test.ts` term.
- [x] Run and see it pass: `npm test` from the root.
- [x] Run the `daybook-verify` skill (`{ build: true }`). It probes `docker info` first, then runs Go vet/test via `bash scripts/test-api.sh`, the sqlc `diff` (must print nothing), `npm test` and `npm --prefix apps/web run build`. Then check:
  - `git diff main --stat -- apps/api deploy scripts apps/web/package.json` is empty.
  - `git grep -n "data-palette\|DAYBOOK_DEV_API\|useProtoLayout" -- apps/web` is empty.
- [x] Commit. Do not push.
