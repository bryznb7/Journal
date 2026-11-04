# Public Landing, Auth Pages and Theme Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve a server-rendered landing page (prototype variant C, "sticky narrative") at `/` to visitors without a `daybook_session` cookie. Visitors with the cookie keep today's "Opening Daybook…" client redirect, so legacy `/#/...` links still work. Put `/` and the five auth pages inside one shared public shell (nav, `main`, footer), so all six pages read as one system. Add a Light, Dark and Auto appearance toggle to the public nav. It is stored only in `localStorage`.

**Architecture:** The change is limited to `apps/web`. `lib/theme.ts` gains `savePublicTheme`. A new `features/landing/` folder holds:
- `PublicShell` (server), which renders the nav, `main.public-wrap` and the footer;
- `ThemeToggle` (client), a radiogroup that copies the shell's `moveTheme` keyboard behaviour;
- `LegacyHashRedirect` (client), which maps the legacy hash or uses its `fallback`;
- static `aria-hidden` mockups ported from prototype commit `9234dc0`, which reuse the real `YearHeatmap` and `WordBars` with fixed `SAMPLE_*` data;
- `LandingPage` (server).

`AuthPage` keeps its `{title, children}` API and renders inside `PublicShell`. Each of the five auth page files gains exactly one `export const metadata` line. `app/page.tsx` becomes an async server component that branches on `(await cookies()).has("daybook_session")`. Nothing changes in the Go API, the database, sqlc, the migrations or the backup format.

**Tech Stack:** Next.js 16.3.3 App Router (server components, `next/headers` `cookies()`, `metadata`), React 19.3, plain CSS in `app/globals.css` using existing tokens, node:test via `tsx` (source-read tests in the house style), and Playwright against the Compose stack. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-04-landing-page-design.md`

## Global Constraints (from the spec and docs/CODEBASE.md)

- Work on branch `feature/landing-page`. Commit each task once its tests are green. Never push.
- Read `docs/CODEBASE.md` and `apps/web/AGENTS.md` first. Next 16 differs from older versions, so read `apps/web/node_modules/next/dist/docs/01-app/03-api-reference/04-functions/cookies.md` and `generate-metadata.md` before writing `app/page.tsx` or a `metadata` export. `cookies()` is async; use `(await cookies()).has(name)`.
- No change to `apps/api` (Go, sqlc, migrations; the latest stays `000007_drop_clerk_user_id`), the backup format, `features/account/auth-forms.tsx`, `components/app-shell.tsx`, `public/theme-bootstrap.js` or `next.config.ts` (AC-18). No new dependency.
- The cookie is only a hint. Check it only with `has("daybook_session")`, and never read, log or render its value. The auth pages never read cookies and never redirect. That is what prevents a redirect loop for stale cookies (AC-16).
- The public pages make no `/api` call. The toggle writes only `localStorage["daybook:theme"] = '{"appearanceMode":…}'`, inside try/catch.
- Copy: every visible string in the new or changed `.tsx` files comes verbatim from the spec's Copy claims table, with a literal `’` (U+2019), never `&apos;`, `&rsquo;` or a straight `'` in JSX text. Mockup sample data lives only in `SAMPLE_*` constants in `mockups.tsx` (AC-20).
- Accessibility:
  - exactly one `h1` per page;
  - landmarks `header`, `main`, `footer`, and `nav[aria-label="Account"]`;
  - every visible `a`, `button`, `input` and radio is at least 44px tall, and radios are 44×44;
  - the global `:focus-visible` ring is kept;
  - mockups are `aria-hidden="true"` and contain nothing focusable;
  - text contrast is at least 4.5:1 in both themes.
- Layout:
  - one `.public-wrap` (`max-width: 72rem`, `padding-inline: clamp(1rem, 4vw, 2.5rem)`) on the header inner `div`, `main` and the footer inner `div`, and no page applies it again;
  - no horizontal scroll at 360px;
  - below 640px, the nav account links are hidden and the toggle shows icons only;
  - below 760px, every layout is one column and the sticky text is `position: static`;
  - below 480px, the mockup heatmap month labels are hidden.
- Colour: neutral base. `--c-*` and `--sec` appear only on tag icons, spine dots and sample data, never as a background. Add no new hex values and do not edit existing tokens. `styles.test.ts` stays unchanged and green. `.opening-status` stays, because `app-shell.tsx` still uses it.
- Prototype C is reimplemented, not merged. Read it with `git show 9234dc0:apps/web/app/prototype/landing/{shared,variants}.tsx` and `prototype.css:74-110`. Nothing under `apps/web/app/prototype` may exist on the branch.
- Unit-test commands, from the repository root:
  - one file: `cd apps/web && npx tsx --test test/landing.test.ts`;
  - the package: `npm --prefix apps/web test`;
  - everything: `npm test`.
- There is no Go change. If you run the Go gate anyway, use `bash scripts/test-api.sh` (or `PKG=./internal/<pkg>/... bash scripts/test-api.sh`). The sqlc drift check is `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff`. There are no queries to generate, so `generate` is never needed.

## Review Focus

1. Cache safety of the cookie-dependent `/`: both responses carry `no-store` (AC-11).
2. Stale cookie: `/` leads to `/sign-in?redirect_url=…/dashboard` and stays there, and the auth pages never redirect (AC-16).
3. Legacy `/#/…` deep links still reach their target, signed in and signed out (AC-5, AC-16).
4. The six pages are identical in shell metrics, in light and dark, at 1280 and 360 (AC-12).
5. The toggle's keyboard behaviour and its hydration (`system` first, then `dataset.theme`) (AC-7, AC-13).

---

### Task 1: `savePublicTheme` in the web theme library

**Files:**
- Modify: `apps/web/lib/theme.ts`
- Create: `apps/web/test/landing.test.ts`

**Covers:** AC-1, AC-2

**Difficulty:** easy

- [x] **Write the failing tests** in `apps/web/test/landing.test.ts`:
  - Add a helper `stubBrowser(setItem)`. It installs `globalThis.document = { documentElement: { dataset: {} } }` and a `localStorage` with the given `setItem`, both through `Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })`. Node 22+ may already define a `localStorage` accessor, so plain assignment is not reliable. Restore both globals in `t.after`.
  - `savePublicTheme sets the theme and stores only the appearance mode` (AC-1): after `savePublicTheme("dark")`, `dataset.theme === "dark"`, and the store holds exactly `'{"appearanceMode":"dark"}'` under `daybook:theme`.
  - `savePublicTheme survives blocked storage` (AC-2): with a `setItem` that throws, `assert.doesNotThrow(() => savePublicTheme("light"))`, and `dataset.theme === "light"`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`. It fails because `savePublicTheme` is not exported.
- [x] **Implement:** add to `lib/theme.ts` (the `AppearanceMode` import is already there):
  ```ts
  export function savePublicTheme(mode: AppearanceMode) {
    document.documentElement.dataset.theme = mode;
    try { localStorage.setItem("daybook:theme", JSON.stringify({ appearanceMode: mode })); } catch {}
  }
  ```
  This is the same key and shape that `applySettings` (`app-shell.tsx:131-140`) writes and `theme-bootstrap.js` reads.
- [x] **Run it and see it pass**, then run `npm --prefix apps/web test`. `theme.test.ts` must stay green.
- [ ] **Commit:** `feat(web): add savePublicTheme for signed-out appearance`

### Task 2: Public Appearance toggle

**Files:**
- Create: `apps/web/features/landing/theme-toggle.tsx`
- Modify: `apps/web/test/landing.test.ts`

**Covers:** AC-7 (the browser half is in Task 8)

**Difficulty:** medium

- [x] **Write the failing test** `theme toggle is a labelled radiogroup that only writes local storage` (AC-7). Read `../features/landing/theme-toggle.tsx` and assert:
  - it includes `"use client"`, `role="radiogroup"`, `aria-label="Appearance"`, `role="radio"`, `aria-checked` and `savePublicTheme`;
  - it does not include `fetch(` or `/api/`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`. The file is missing.
- [x] **Implement `ThemeToggle`:**
  - **Choices:** a local copy of `themeChoices` (`[["light","Light","sun"],["dark","Dark","moon"],["system","Auto","system"]]`), typed with `AppearanceMode` from `lib/types` and `icons` from `components/icons`. Do not import from `app-shell.tsx` (spec, Alternatives).
  - **Hydration:** `const [mode, setMode] = useState<AppearanceMode>("system")`. A mount `useEffect` reads `document.documentElement.dataset.theme` and calls `setMode` if the value is `light`, `dark` or `system`. Only `aria-checked` and `tabIndex` change; the colours are already right.
  - **Choosing:** `choose(m)` runs `setMode(m)` and then `savePublicTheme(m)`.
  - **Markup:** `<div role="radiogroup" aria-label="Appearance" className="public-theme" onKeyDown={move}>`. Each choice is a `<button type="button" role="radio" aria-checked={m === mode} tabIndex={m === mode ? 0 : -1} onClick={() => choose(m)}>` holding `{icons[icon]}<span className="public-theme-label">{label}</span>`.
  - **Keyboard (`move`):** copy `moveTheme` (`app-shell.tsx:315-322`). The step is `{ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]`. Return early on no step or when `ctrlKey`, `metaKey` or `altKey` is held. Otherwise `preventDefault()`, take the next index with wrap-around, `choose` it, and focus `event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]`.
- [x] **Run it and see it pass**, then run `npm --prefix apps/web test`.
- [ ] **Commit:** `feat(web): add the public appearance toggle`

### Task 3: Landing mockups with fixed sample data

**Files:**
- Create: `apps/web/features/landing/mockups.tsx`
- Modify: `apps/web/test/landing.test.ts`

**Covers:** AC-6, AC-20 (the mockups part; the full check is in Task 5)

**Difficulty:** medium

- [x] **Write the failing tests:**
  - `mockups are aria-hidden, static and deterministic` (AC-6). Read `../features/landing/mockups.tsx` and assert:
    - it includes `aria-hidden="true"`;
    - it includes none of `<a `, `<a>`, `<button`, `<input`, `<select`, `<textarea`, `tabIndex`, `Date.now` or `new Date(`.
  - `mockup data lives only in SAMPLE_ constants` (AC-20). For every top-level `/^(?:export )?const (\w+)/gm` in `mockups.tsx`, the name either starts with `SAMPLE_` or is PascalCase (a component).
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`.
- [x] **Implement** by porting the prototype's `shared.tsx`, with no `"use client"` and no hooks.
  - **Data:**
    - Keep `SAMPLE_TODAY = "2026-11-03"`.
    - Keep `SAMPLE_ACTIVITY` exactly as the prototype builds it (367 days, the `Math.imul` hash, `addDays` from `lib/activity`).
    - Move every other sample array or string into a `SAMPLE_*` constant: the prompt question, the journal body, the word count, the memories, the thoughts (type, title, excerpt, date), the wishes, and the home stat values.
  - **Frame:** `Frame({children, className})` renders `<div className={`landing-mock ${className}`} aria-hidden="true">`, with an optional `div.landing-mock-bar` holding three `<i />`, and a `div.landing-mock-body`.
  - **Allowed elements:** mockups use only `div`, `span`, `i`, `p`, `strong`, `small` and `svg`, plus `YearHeatmap` and `WordBars` with `today={SAMPLE_TODAY}`. Replace the prototype's `ul`, `li`, `h3` and `time` with `div`, `strong` and `span`.
  - **Labels** (Copy claims table; anything else comes from `SAMPLE_*`):
    - **`JournalMockup`** (`s-journal`, no section tag):
      - the prompt label is `Today’s prompt`, with a literal `’`;
      - the count is `{SAMPLE_WORDS} words`;
      - `{icons.check}Saved`.
    - **`ThoughtsMockup`:** type chips plus three cards. Drop the "All" chip.
    - **`WishlistMockup`:** use a span checkbox look, and render the percent as `{`${pct}%`}`, so no bare `%` text node is left.
    - **`MemoriesMockup`:** the gutters show "One year ago" and "2 years ago". Drop the `memory-kind` label.
    - **`HomeMockup`** (`s-home`):
      - a `.card.strip` whose labels are "Days written", "Words this month", "Current streak" and "Active goals", with values from `SAMPLE_*`;
      - a card titled "A year of pages" with `YearHeatmap`;
      - a card titled "Words per day" with `WordBars`.
  - **Classes:** keep the existing app classes (`.card .strip .note .bar .card-title .mark .paper .prompt .paper-foot .saved .chip .chip-N .progress .timeline-day .when .memory .memory-text`). Rename every `pl-*` class to `landing-*`.
- [x] **Run it and see it pass**, then run `npm --prefix apps/web test`. `activity.test.ts` must stay green.
- [ ] **Commit:** `feat(web): add static landing mockups with sample data`

### Task 4: Public shell, auth pages in the shell, and page titles

**Files:**
- Create: `apps/web/features/landing/public-shell.tsx`
- Modify: `apps/web/features/account/auth-page.tsx`
- Modify (exactly one added line each): `apps/web/app/sign-in/[[...sign-in]]/page.tsx`, `apps/web/app/sign-up/[[...sign-up]]/page.tsx`, `apps/web/app/forgot-password/page.tsx`, `apps/web/app/reset-password/page.tsx`, `apps/web/app/verify-email/page.tsx`
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/test/landing.test.ts`

**Covers:** AC-4, AC-8 (the deletion of the `.auth-*` rules)

**Difficulty:** medium

- [x] **Write the failing tests:**
  - `auth pages never read the cookie and each sets its title` (AC-4). For `auth-page.tsx`, `public-shell.tsx` and the five page files, assert that the source contains neither `cookies` nor `redirect(`. For each page file, assert that it includes `export const metadata` and its title:

    | Route | Title |
    | --- | --- |
    | `/sign-in` | `Sign in – Daybook` |
    | `/sign-up` | `Create account – Daybook` |
    | `/forgot-password` | `Reset password – Daybook` |
    | `/reset-password` | `Choose a new password – Daybook` |
    | `/verify-email` | `Confirm your email – Daybook` |

    The dash in each title is an en dash (U+2013).
  - `old auth layout rules are gone` (AC-8): `globals.css` contains none of `.auth-page`, `.auth-intro` or `.auth-brand`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`.
- [x] **Implement:**
  - **`public-shell.tsx`:** a server component, `PublicShell({ children })`.
    - The header is `<header className="public-nav"><div className="public-wrap">`, holding:
      - the wordmark `<a className="brand" href="/"><span aria-hidden="true">{logo}</span><span className="brand-name">Daybook</span></a>`;
      - `<ThemeToggle />`;
      - `<nav aria-label="Account" className="public-nav-links">` with `<a className="button-link" href="/sign-in">Sign in</a>` and `<a className="button-link primary" href="/sign-up">Create account</a>`.
    - Then `<main className="public-wrap">{children}</main>`.
    - The footer is `<footer className="public-footer"><div className="public-wrap public-footer-inner">`, holding a non-link wordmark (`<div className="brand">` with `logo` and "Daybook"), `<p>A private daily journal.</p>` and `<p>© {new Date().getFullYear()} Daybook</p>`. It has no links, no buttons and no second `nav` landmark, because Sign in and Create account already appear in the nav, the hero and the final CTA.
  - **`auth-page.tsx`:** keep the API. Render `<PublicShell><section className="public-auth"><div><h1 className="public-h1">{title}</h1><p className="public-lede">Your journal, thoughts, and plans are here when you are.</p></div><div className="public-auth-form">{children}</div></section></PublicShell>`.
  - **The five page files:** add only `export const metadata = { title: "… – Daybook" };`, with the title from the table above. Nothing else changes (AC-18).
  - **`globals.css`:**
    - Delete the `.auth-page`, `.auth-intro`, `.auth-brand`, `.auth-intro h1`, `.auth-intro p` and `.auth-form` rules (`:109-114`), and their overrides inside the 760px block (`:121-126`). Keep every `.daybook-auth-form` rule. If the 760px block is left empty, remove it.
    - Append a `.public-*` block that uses existing tokens only:
      - `.public-wrap { width: 100%; max-width: 72rem; margin-inline: auto; padding-inline: clamp(1rem, 4vw, 2.5rem); }`
      - `.public-nav > div`: a flex row, `min-height: 4.5rem`, `align-items: center`, `gap: .75rem`. `.brand` takes `flex: 1`.
      - `.public-nav-links`: flex, `gap: .4rem`.
      - `.public-theme`: an inline-flex row. Each `[role=radio]` is at least 44×44, with `display: inline-flex; align-items: center; gap: .4rem; padding-inline: .6rem`. `[aria-checked="true"]` uses `var(--select)` with a `var(--text)` border.
      - `.public-h1 { max-width: 12ch; margin: 0; font: 500 clamp(3rem, 6vw, 5.5rem)/1.02 var(--reading); letter-spacing: -.02em; }`
      - `.public-lede`: `max-width: 36rem`, `color: var(--text-muted)`, `font-size: clamp(1.05rem, 1.6vw, 1.25rem)`.
      - `.public-auth { padding-block: clamp(2rem, 6vw, 5rem); display: grid; grid-template-columns: minmax(0,1fr) minmax(0,29rem); align-items: center; gap: clamp(2rem, 8vw, 8rem); }`
      - `.public-auth > * { min-width: 0; }`
      - `.daybook-auth-form a { display: inline-flex; min-height: 44px; align-items: center; }`
      - `.public-footer`: a top border of `var(--border)`. `.public-footer-inner`: flex, `justify-content: space-between`, `align-items: center`, `flex-wrap: wrap`, `gap: 1rem`, `padding-block: 1.5rem 2.5rem`. `.public-footer .brand { flex: none; }`. `.public-footer p { margin: 0; color: var(--text-muted); font-size: .88rem; }`.
      - `@media (max-width: 760px)`: `.public-auth` becomes one column with `align-content: start`. `.public-h1` gets `font-size: clamp(2.7rem, 11vw, 4rem)`. `.public-auth-form` gets `display: flex; justify-content: center`.
      - `@media (max-width: 639px)`: `.public-nav-links { display: none; }`. `.public-theme-label` gets the same declarations as `.visually-hidden` (`:181`), so the text stays the radio's accessible name.
- [x] **Run it and see it pass**, then run `npm --prefix apps/web test`. `styles.test.ts` must stay unchanged and green.
- [ ] **Commit:** `feat(web): put the auth pages in the shared public shell with page titles`

### Task 5: Landing page markup and `.landing-*` styles

**Files:**
- Create: `apps/web/features/landing/landing-page.tsx`
- Modify: `apps/web/app/globals.css`
- Modify: `apps/web/test/landing.test.ts`

**Covers:** AC-8 (the 480px rule), AC-20

**Difficulty:** medium

- [x] **Write the failing tests:**
  - `phones hide the mockup month labels` (AC-8): `globals.css` matches `/@media \(max-width: 480px\)\s*\{[^@]*\.landing-mock \.heat-months\s*\{\s*display:\s*none/`.
  - `public copy comes only from the Copy claims table` (AC-20):
    - **Copy strings.** Declare `COPY`, an array of every Copy claims string for the five files `landing-page.tsx`, `public-shell.tsx`, `mockups.tsx`, `theme-toggle.tsx` and `auth-page.tsx`:
      - nav: "Daybook", "Sign in", "Create account"; footer: "Daybook", "A private daily journal.", "©";
      - toggle: "Light", "Dark", "Auto";
      - hero: the h1 and the lede;
      - journal: the caption and the labels "Today’s prompt", "words", "Saved";
      - the four stops: tag, verb, title and body for each;
      - mockups: the gutters, the Home stat labels and the Home card titles;
      - data strip: all three strings;
      - final CTA: all three strings;
      - auth: the lede.

      Write each string verbatim with a literal `’`.
    - **JSX text.** Add a helper `jsxText(src)`. It takes every `/>([^<>]*)</g` match, strips `\{[^{}]*\}` repeatedly, splits on newlines, trims each piece, and drops pieces with no letters. Every remaining piece must be a substring of some `COPY` entry.
    - **Every string appears.** Every `COPY` entry appears verbatim in the concatenated sources of the five files.
    - **No escaped apostrophes.** None of the five files contains `&apos;` or `&rsquo;`, and no `jsxText` piece contains a straight `'`.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`. `landing-page.tsx` and the CSS are missing.
- [x] **Implement `landing-page.tsx`.** It is a server component that renders `<PublicShell>` and adds no wrapper or `PageHeading` of its own. Follow the spec's "Landing order":
  1. `<h1 className="public-h1">Write a better tomorrow.</h1>`.
  2. `.landing-hero-row`: `<p className="public-lede">` with the lede, then a `.landing-actions` with the primary Create account (`/sign-up`) and Sign in (`/sign-in`) as `.button-link` anchors.
  3. `.landing-page-mock` (`width: min(100%, 760px); margin-left: auto`) holding `<JournalMockup />`, then `p.landing-caption` "One page a day, saved as you type.".
  4. `.landing-spine` with four `section.landing-stop.s-{key}` stops, in the order Thoughts, Wishlist, Memories, Home. Each stop holds:
     - a `div.landing-stop-text` with `span.landing-tag > span.mark{icons[key]}` and the label, then `h2.landing-verb`, `p.landing-stop-title` and the body `p`;
     - then a `div` holding the mockup.

     Keep the stop data in a local `STOPS` array: `{ key, label, verb, title, body, Mockup }`.
  5. `section.landing-data`: `h2` "Your data stays yours." and the two `p`s.
  6. Inside `section.landing-data`, a `div.landing-cta` card beside the data copy (no separate section): `h3` "Start your Daybook.", the primary Create account anchor, and `p` "We’ll email you a link to confirm your address.", all left-aligned.
- [x] **Append the `.landing-*` CSS** from `prototype.css:74-110`, renamed from `pl-c-*`, with these changes:
  - **Stops:**
    - `.landing-stop { position: relative; min-height: 32rem; padding: 0 0 clamp(3rem,7vw,6rem) clamp(1.5rem,3vw,2.5rem); display: grid; grid-template-columns: minmax(0,22rem) minmax(0,1fr); gap: … }`
    - `.landing-stop > * { min-width: 0; }`
    - The `::before` spine is 2px wide in `var(--border)`. The `::after` dot is 12px in `var(--sec, var(--text))`.
    - `.landing-stop-text { position: sticky; top: 1.5rem; align-self: start; }`
  - **Mockups:** `.landing-mock { min-width: 0; max-width: 100%; overflow: hidden; background: var(--page); border: 1px solid var(--border); border-radius: var(--radius-lg); }`. No ancestor of `.landing-spine` sets `overflow`, so do not port the prototype's `.pl { overflow-x: clip }`.
  - **`@media (max-width: 760px)`:**
    - `.landing-stop { grid-template-columns: minmax(0,1fr); min-height: 0; }`
    - `.landing-stop-text { position: static; }`
  - **`@media (max-width: 480px)`:** `.landing-mock .heat-months { display: none; }`
  - **Colour:** no `background` of `var(--c-*)` or `var(--sec)` on any `.landing-*` rule.
- [x] **Run it and see it pass**, then run `npm --prefix apps/web test`.
- [ ] **Commit:** `feat(web): add the sticky-narrative landing page`

### Task 6: Server `/` route and the legacy hash redirect

**Files:**
- Create: `apps/web/features/landing/legacy-hash-redirect.tsx`
- Modify: `apps/web/app/page.tsx` (replace the whole file)
- Modify: `apps/web/test/hash-redirect.test.ts`
- Modify: `apps/web/test/landing.test.ts`

**Covers:** AC-3, AC-5 (the browser half of both is AC-11 and AC-16 in Task 7)

**Difficulty:** hard (the auth hint and the caching of a cookie-dependent response)

- [x] **Write the failing tests:**
  - In `hash-redirect.test.ts`, add `assert.equal(mapLegacyHash(""), null);` (AC-5). It already passes; it pins behaviour the page now relies on.
  - `root route branches on the session cookie hint` (AC-3). Read `../app/page.tsx` and assert:
    - it does not include `"use client"` or `redirect(`;
    - it matches `/import \{[^}]*\bcookies\b[^}]*\} from "next\/headers"/`;
    - it includes `.has("daybook_session")`, `fallback="/dashboard"`, `fallback={null}` and `opening-status`.

    Then read `new URL("../../api/internal/auth/auth.go", import.meta.url)`, match `/const sessionCookie = "([^"]+)"/`, and assert that group 1 is `"daybook_session"`.
  - `legacy hash redirect uses only its fallback` (AC-5). Read `legacy-hash-redirect.tsx` and assert:
    - it includes `mapLegacyHash(location.hash) ?? fallback`;
    - it does not include `"/dashboard"`;
    - it matches `/if \(to\) router\.replace\(to\)/`, and `router.replace` occurs exactly once.
- [x] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`. The current `page.tsx` is `"use client"`, and the redirect file is missing.
- [x] **Implement:**
  - **`legacy-hash-redirect.tsx`:**
    - `"use client"`, then `useRouter` from `next/navigation` and `mapLegacyHash` from `lib/hash-redirect`.
    - `export function LegacyHashRedirect({ fallback }: { fallback: string | null })` runs `useEffect(() => { const to = mapLegacyHash(location.hash) ?? fallback; if (to) router.replace(to); }, [router, fallback])` and returns `null`.
  - **`app/page.tsx`:**
    - `export const metadata = { description: "A private daily journal with memories, thoughts and a wishlist." };`
    - Then:
      ```tsx
      export default async function Home() {
        if ((await cookies()).has("daybook_session")) return <><LegacyHashRedirect fallback="/dashboard" /><p className="opening-status" role="status">Opening Daybook…</p></>;
        return <><LegacyHashRedirect fallback={null} /><LandingPage /></>;
      }
      ```
    - Add no `headers()` to `next.config.ts`. `force-dynamic` in the layout plus `cookies()` gives `no-store`, and AC-11 checks it in Task 7.
- [x] **Run it and see it pass:** `npm --prefix apps/web test`, then `npm --prefix apps/web run build` (AC-10). The build must list `/` as dynamic (ƒ).
- [ ] **Commit:** `feat(web): serve the landing page at / and keep legacy redirects for sessions`

### Task 7: Signed-out e2e, part 1: HTTP contract, redirects and stale cookies

**Files:**
- Create: `apps/web/e2e/public-pages.spec.ts`

**Covers:** AC-11, AC-16, AC-17

**Difficulty:** hard (auth hint, stale sessions, cache headers)

- [x] **Write the tests.** Start the file with `test.use({ storageState: { cookies: [], origins: [] } })`. Never use the built-in `request` fixture, because the config gives it the signed-in state. For HTTP checks, use `request.newContext({ baseURL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders })`, with `request` imported from `@playwright/test`, and dispose it in `finally`.
  - `GET / depends on the session cookie and is never cached` (AC-11):
    - With no cookie, `get("/", { maxRedirects: 0 })` returns exactly 200. The body includes "Write a better tomorrow." and not "Opening Daybook".
    - With `extraHTTPHeaders: { cookie: "daybook_session=x" }`, it returns exactly 200. The body includes "Opening Daybook" and not "Write a better tomorrow.".
    - Both responses' `headers()["cache-control"]` contain `no-store`.
  - `legacy hash without a session goes to sign-in with the deep link` (AC-16): `page.goto("/#/journal/2026-09-07")`, then `page.waitForURL(/\/sign-in\?/)`. The `redirect_url` search parameter contains `/journal/2026-09-07`.
  - `signed-in visitors keep legacy deep links and reach the dashboard` (AC-16): use `browser.newContext({ baseURL, storageState: process.env.DAYBOOK_E2E_STORAGE_STATE })`.
    - After `goto("/#/journal/2026-09-07")`, `waitForURL((u) => u.pathname === "/journal/2026-09-07")`.
    - After `goto("/")`, `waitForURL((u) => u.pathname === "/dashboard")`.
  - `stale cookie on / lands on sign-in without a loop` (AC-16):
    - Add the stale cookie with `context.addCookies([{ name: "daybook_session", value: "stale", url: baseURL }])`.
    - `goto("/")`, then `waitForURL(/\/sign-in\?/)`. The `redirect_url` contains `/dashboard`.
    - After `waitForLoadState("networkidle")`, the pathname is still `/sign-in`, and the heading "Write a better tomorrow." is visible.
  - `stale cookie never redirects an auth page` (AC-16): for each of `/sign-in`, `/sign-up`, `/forgot-password`, `/reset-password` and `/verify-email`, with the stale cookie, `goto` the route and wait for `networkidle`. The pathname is unchanged and that page's h1 is visible.
- [ ] **Run them.** Start the stack with `start.cmd`, which rebuilds the images. Then, from `apps/web` with `DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318`, `DAYBOOK_E2E_ALLOW_RESTORE=1` and `DAYBOOK_E2E_STORAGE_STATE` set, run `npx playwright test e2e/public-pages.spec.ts e2e/auth.spec.ts --project desktop`.
  - Against `main`, AC-11 fails, because `/` was a client page for everyone.
  - On the branch, the new tests and the unchanged `auth.spec.ts` must pass (AC-17).
- [ ] **Commit:** `test(web): cover / cookie branching, legacy links and stale cookies`

### Task 8: Signed-out e2e, part 2: identical shell, themes, layout and sticky stops

**Files:**
- Modify: `apps/web/e2e/public-pages.spec.ts`

**Covers:** AC-12, AC-13, AC-14, AC-15 (and the browser halves of AC-7 and AC-8)

**Difficulty:** medium

- [x] **Write the tests:**
  - **Page table.** Declare `PAGES`, mapping each route to its title and h1:

    | Route | Title | h1 |
    | --- | --- | --- |
    | `/` | `Daybook` | "Write a better tomorrow." |
    | `/sign-in` | `Sign in – Daybook` | "Write a better tomorrow." |
    | `/sign-up` | `Create account – Daybook` | "Start your Daybook." |
    | `/forgot-password` | `Reset password – Daybook` | "Find your way back." |
    | `/reset-password` | `Choose a new password – Daybook` | "Start again securely." |
    | `/verify-email` | `Confirm your email – Daybook` | "Confirm your email." |
  - **`public pages share one shell in every viewport and theme` (AC-12).** Run each case of `[{1280,900},{360,740}] × ["light","dark"]` in a new context with that viewport, seeded with `addInitScript((m) => localStorage.setItem("daybook:theme", JSON.stringify({ appearanceMode: m })), mode)`. On each of the six pages:
    - `html[data-theme]` equals the seeded mode;
    - `document.title` equals the page's title;
    - there is exactly one `h1`;
    - `scrollWidth <= innerWidth`;
    - `header` contains `a[href="/"]` and `[role=radiogroup][aria-label=Appearance]`;
    - `footer` has the text "A private daily journal." and "©", and contains no `a`, `button` or `[role=radio]` (it must not repeat the nav's Sign in and Create account);
    - every visible `a`, `button`, `input` and `[role=radio]` has a box at least 44 tall, and radios are also at least 44 wide;
    - `[aria-hidden="true"] :is(a,button,input,select,textarea,[tabindex])` matches nothing;
    - exactly one radio has `aria-checked="true"`, it is the only one with `tabindex="0"`, and its name matches the mode (Light or Dark);
    - **contrast is at least 4.5** for the h1, the lede, the visible nav link text, the footer text, and the visible `.public-theme-label`s. Compute it in `page.evaluate`:
      - parse `rgb(a)` and `color(srgb …)` colours;
      - use the WCAG relative luminance;
      - take the background from the nearest ancestor whose computed `background-color` has alpha greater than 0.
    - **Collect** the h1's `font-family`, `font-size` and `line-height`, the `header` box height, the left offset of `header a.brand`, the `main` computed `max-width` and `padding-left`, and the `footer` text. All six pages must give equal values for each viewport and theme.
  - **Defaults on `/sign-in` at 1280 (AC-12).**
    - With nothing seeded, the checked radio is "Auto".
    - With nothing seeded and `colorScheme: "dark"` on the context, the `body` `background-color` equals the one seen with Dark seeded.
  - **`toggle is local, persistent and keyboard-operable` (AC-13, AC-7).** On `/sign-in` at 1280:
    - Record every request URL through `page.on("request")`.
    - Click `getByRole("radio", { name: "Dark" })`. Then:
      - `html[data-theme="dark"]` is set;
      - Dark has `aria-checked="true"`;
      - `localStorage["daybook:theme"]` is exactly `'{"appearanceMode":"dark"}'`;
      - no recorded URL contains `/api/`.
    - After `reload()`, the page is still dark and Dark is still checked.
    - With focus on Dark, `ArrowRight` checks and focuses "Auto" (`data-theme="system"`). `ArrowRight` again wraps to "Light".
  - **`phone layout` (AC-14, AC-8).**
    - `.public-nav-links` is hidden at 360 and visible at 1280. The "Light" label text is visible at 1280 only.
    - At 360×740 on `/`, before any scroll, the hero's `main .landing-hero-row a[href="/sign-up"]` and `a[href="/sign-in"]` boxes are inside the viewport.
    - `.landing-mock .heat-months` is computed `display: none` at 360 and at 390, and is visible at 1280.
    - At 1280 on `/`, in light and in dark:
      - resolve each of `--c-journal`, `--c-memories`, `--c-thoughts` and `--c-wishlist` to `rgb()` through a probe element's `style.color = "var(--c-…)"`;
      - no element in `main` outside `.landing-mock` has one of those colours as its computed `background-color`.
  - **`stops keep their text sticky while in view` (AC-15).** At 1280×900 on `/`, for each `.landing-stop` and its `.landing-stop-text`:
    - `stop.height >= text.height + 160`;
    - `scrollBy(0, stopTop - 200)`: the text top is greater than 24;
    - `scrollBy(0, 320)`: the text top is within 24 ± 1;
    - scroll toward the stop's bottom (the last stop cannot reach y = 100, because too little page is below it): the text bottom is at most the stop's bottom + 1.

    At 360, every `.landing-stop-text` is computed `position: static`.
- [ ] **Run them** with the same command as Task 7. Fix any CSS gap in `globals.css`, for example the 44px boxes, contrast, or nav fit at 360. Then re-run `npm --prefix apps/web test`.
- [ ] **Commit:** `test(web): pin the shared public shell, themes and sticky landing stops`

### Final Task: verification and documentation

**Files:**
- Modify: `docs/CODEBASE.md`
- Modify: `apps/web/test/landing.test.ts`

**Covers:** AC-9, AC-10, AC-17, AC-18, AC-19

**Difficulty:** easy

- [ ] **Write the failing test** `codebase doc describes the public pages` (AC-9). Read `new URL("../../../docs/CODEBASE.md", import.meta.url)` and assert:
  - it does not include "there is no separate public landing page";
  - it includes `features/landing`, `daybook:theme`, `SMTP_` and `password reset`.
- [ ] **Run it and see it fail:** `cd apps/web && npx tsx --test test/landing.test.ts`.
- [ ] **Update `docs/CODEBASE.md`** to match the spec's "Verification and documentation" list.
  - **:13.** Replace the "root `/` route redirects…" sentence with these facts:
    - Without a `daybook_session` cookie, `/` is a server-rendered landing page from `apps/web/features/landing/`.
    - With the cookie, it renders "Opening Daybook…" and redirects on the client to the mapped legacy `/#/...` hash or to `/dashboard`. The cookie is only a hint, and the shell still checks the session.
    - Signed-out visitors with a legacy hash are mapped the same way and then sent to sign-in.
    - A stale cookie is never cleared, because the Middleware 401 does not clear it and sign-out runs behind Middleware. The usual cause is a password reset or a password change on another device. Until the visitor signs in again or the cookie expires (at most 30 days), `/` and the wordmark lead to `/sign-in`.
    - The auth pages never redirect on the cookie.
  - **:11.**
    - `/` and the five auth pages share `PublicShell`: the nav (wordmark, Appearance toggle, account links) and the footer, inside one `.public-wrap`.
    - `AuthPage` wraps the forms in it, and each auth page sets its own `<title>`.
    - The public toggle writes only `localStorage["daybook:theme"] = {appearanceMode}` through `savePublicTheme` in `lib/theme.ts`. The signed-in shell overwrites that key from the account setting at sign-in.
  - **:25.** New accounts must verify by email before they can sign in, so `/` must not be publicised until the five `SMTP_*` values and a non-localhost `DAYBOOK_ORIGIN` are set.
  - **Verification section.** Name `apps/web/e2e/public-pages.spec.ts` as the signed-out check for `/` and the auth pages.
- [ ] **Run the gate:** use `daybook-verify` with `{build: true}`, or run the commands directly:
  - `npm test` from the repository root (AC-1 to AC-9, AC-20);
  - `npm --prefix apps/web run build` (AC-10);
  - `npx playwright test e2e/public-pages.spec.ts e2e/auth.spec.ts --project desktop` against a fresh `start.cmd` (AC-11 to AC-17).

  The Go gate (`bash scripts/test-api.sh`) and the sqlc `diff` are optional, because nothing under `apps/api` changed.
- [ ] **Review checks (AC-18):**
  - `git diff main -- apps/web/features/account/auth-forms.tsx apps/web/components/app-shell.tsx apps/web/public/theme-bootstrap.js apps/web/next.config.ts apps/api` is empty;
  - `git diff main` of the five auth page files shows exactly one added `export const metadata` line each, and no removed lines;
  - `git ls-files apps/web/app/prototype` is empty.
- [ ] **Screenshot review (AC-19):** take screenshots of `/` and `/sign-in` at 1280 and 360, in light and in dark, for a human to compare with prototype C. Ask the user to confirm that the six pages read as one system. Do not self-approve.
- [ ] **Compare `docs/CODEBASE.md` with `git diff main...HEAD`**, and fix any stale statement.
- [ ] **Commit:** `docs: describe the public landing page, shared shell and public theme toggle`
