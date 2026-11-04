# Public Landing, Auth Pages and Theme Toggle Design

Supersedes the untracked `2026-11-03-landing-page-design.md` (deleted) and `docs/superpowers/plans/2026-11-03-landing-page.md` (to be replaced by the plan written from this spec). Every 2026-11-03 decision holds unless changed here.

## Goal and boundary

Problem: `/` is a client component that shows "Opening Daybook…" and forwards to `/dashboard`, so an anonymous visitor bounces to `/sign-in` and never learns what Daybook is. The five auth pages use a different look (big brand word, no nav, no footer), and a signed-out visitor cannot pick light or dark mode.

For: members of the public without an account (goal: create one), and returning users signing in or recovering access. Signed-in users still go straight to the dashboard, or to the page their legacy bookmark names.

In scope:
- `/` becomes an async server component. Without the `daybook_session` cookie it renders the landing page in layout variant C ("sticky narrative", prototype commit `9234dc0`, reimplemented, not merged). With the cookie it renders today's "Opening Daybook…" status and a client redirect to `mapLegacyHash(hash) ?? "/dashboard"`, so legacy bookmarks keep working for signed-in users.
- One shared public shell (nav, `main`, footer) used by `/` and by `/sign-in`, `/sign-up`, `/forgot-password`, `/reset-password` and `/verify-email`. They share one page wrapper, one headline class, the tokens and the focus ring, and each auth form sits in a card.
- A per-page `<title>` on the five auth pages.
- An Appearance toggle (Light, Dark, Auto) in the public nav. It is stored only in `localStorage`.
- Unit tests, the signed-out Playwright spec `apps/web/e2e/public-pages.spec.ts`, and `docs/CODEBASE.md`.

Non-goals:
- Any change to form behavior, fields, validation, error text, headings, API paths or `returnTo()` in `features/account/auth-forms.tsx`.
- Any API, database, migration or backup change.
- A cookie redirect on any auth page.
- Clearing stale cookies. This ships with a known defect for stale-cookie holders (see Edge cases and Open questions).
- Real SMTP, hosting, analytics, pricing, testimonials, screenshots or images.
- New dependencies.
- Cross-tab live theme sync. The other tab picks the theme up on its next load.
- `aria-current` on nav links, since the shell does not know the path and the auth pages keep their `{title, children}` API.
- Any change to the signed-in shell or the Settings page.

## Current evidence

- `apps/web/app/page.tsx:1-15`: `"use client"`, `router.replace(mapLegacyHash(location.hash) ?? "/dashboard")`, plus `p.opening-status[role=status]` "Opening Daybook…". That class is also used at `components/app-shell.tsx:327`.
- `apps/web/lib/hash-redirect.ts:11` `mapLegacyHash(hash): string | null`; `test/hash-redirect.test.ts` does not assert `""`.
- `apps/web/app/layout.tsx:19-20`: `metadata = { title: "Daybook" }` (no title template), `export const dynamic = "force-dynamic"`, `<html lang="en" data-theme="system" suppressHydrationWarning>`, `theme-bootstrap.js` loaded `beforeInteractive`. `public/theme-bootstrap.js:1-9` applies `localStorage["daybook:theme"].appearanceMode` (only `light|dark|system`) to `document.documentElement.dataset.theme` before paint.
- `components/app-shell.tsx`:
  - `:52` names the dashboard "Home" with the `home` icon; `globals.css:148` `.s-home { --sec: var(--text); }`.
  - `:58` `themeChoices` = `[["light","Light","sun"],["dark","Dark","moon"],["system","Auto","system"]]`. `:131-140` `applySettings` writes the same dataset key and `localStorage["daybook:theme"] = JSON.stringify({ appearanceMode })` inside try/catch. `:315-322` `moveTheme` is a radiogroup with roving focus whose arrow keys wrap and ignore ctrl, meta and alt.
  - `:66-70` `redirectToSignIn` (called on a 401 at `:113` and `:144`) sends the visitor to `/sign-in?redirect_url=…` and clears nothing. `:122-124` `signOut` ignores the sign-out response and goes to `/sign-in`.
- `lib/theme.ts:3` has only `createAppearanceChoice`, which is signed-in only and needs the settings.
- Session cookie lifecycle in `apps/api/internal/auth/`:
  - `auth.go:63-79` `Middleware` answers 401 when the session row is missing or expired and does not clear the cookie. `auth.go:120-122` `clearCookie` sets `MaxAge -1`.
  - `routes.go:30` wraps `POST /api/auth/sign-out` in `s.Middleware`, so `signOut` (which calls `clearCookie` at `:352`) never runs for a stale cookie.
  - Password reset (`routes.go:401`) and password change (`account.go:74`) run `DELETE FROM sessions WHERE user_id = $1`. Only the requesting browser gets `clearCookie` (`account.go:83`; account deletion `:156`). Every other browser of that user keeps a dead cookie until it signs in again or the cookie expires (at most 30 days).
- `features/account/auth-page.tsx:3-11`: `AuthPage({title, children})` renders `main.auth-page > .auth-intro (a.auth-brand, h1, p) + .auth-form`. The five server pages (`app/sign-in/[[...sign-in]]/page.tsx`, `app/sign-up/[[...sign-up]]/page.tsx`, `app/forgot-password/page.tsx`, `app/reset-password/page.tsx`, `app/verify-email/page.tsx`) pass these titles: sign-in "Write a better tomorrow.", sign-up "Start your Daybook.", forgot-password "Find your way back.", reset-password "Start again securely.", verify-email "Confirm your email.". None reads cookies or exports `metadata`.
- `features/account/auth-forms.tsx`: each form is `.daybook-auth-form` with its own `h2` ("Sign in", "Create account", "Reset password", "Choose a new password", "Verify email"). Standalone links: "Forgot password?" (`:52`), "Back to sign in" (`:96,136`), verify-email "Sign in" (`:115`). Sentence links: "New here? Create an account" (`:53`), "Already have an account? Sign in" (`:77`). All are plain text links under 44px today.
- `app/globals.css`:
  - `:105` sets the focus ring.
  - `:100-101` give buttons and inputs a 44px height.
  - `:109-126` hold the `.auth-page`, `.auth-intro` and `.auth-brand` rules and their 760px override. Nothing else references them.
  - `:134-136` define `.brand`, `.brand-logo` and `.brand-name`.
  - `:181` defines `.visually-hidden`.
  - `:229-232` define `.button-link` (44px) and `.primary`.
  - Separately, `test/styles.test.ts` regex-matches the file.
- `components/charts.tsx:10,33` `YearHeatmap`, `WordBars`. `YearHeatmap`'s month labels are `div.heat-months` (`:20`), already `aria-hidden`. `features/dashboard/dashboard-page.tsx:107-110` stat labels: "Days written", "Words this month", "Current streak", "Active goals"; card titles "A year of pages" (`:115`) and "Words per day" (`:120`).
- `apps/web/playwright.config.ts:33` sets a signed-in `storageState` globally; it applies to every `page`, `context` and the built-in `request` fixture unless overridden.
- `e2e/auth.spec.ts:16,32` asserts h1 "Write a better tomorrow." on `/sign-in` and "Start your Daybook." on `/sign-up`, plus no horizontal scroll, and clicks the link named "Create an account".
- Prototype C (`git show prototype/landing-page:apps/web/app/prototype/landing/{shared,variants}.tsx`, `prototype.css:74-110`): mockups, `SAMPLE_TODAY="2026-11-03"`, deterministic `SAMPLE_ACTIVITY` (367 days, `Math.imul` hash, `addDays`), `LEDE`, `FEATURES`, `DataStrip`, `FinalCta`, `Footer`.
- Reused unchanged: `YearHeatmap`, `WordBars`, `icons` and `logo` (`components/icons.tsx`), `addDays` (`lib/activity.ts`), `.card .strip .note .bar .card-title .mark .paper .prompt .paper-foot .saved .s-* .brand* .button-link .primary .visually-hidden .opening-status`, the `AppearanceMode` type (`lib/types.ts:1`).

### Copy claims

Every visible string the new files render comes from this table, written verbatim with the typographic apostrophe `’` (U+2019) as a literal character, not an HTML entity. Mockup sample data (entry bodies, prompt question, item titles, dates and numbers) lives only in `SAMPLE_*` constants in `mockups.tsx`, is invented, and makes no claim. AC-20 checks this.

| Where | Exact text | Source |
| --- | --- | --- |
| Nav | "Daybook" (wordmark), "Sign in", "Create account" | existing app names; `auth-forms.tsx:46,70` |
| Footer | "Daybook" (wordmark, not a link), "A private daily journal.", "© {current year} Daybook"; no links or buttons | the hero lede; the footer repeats nothing the page already offers |
| Toggle | "Light", "Dark", "Auto" | `app-shell.tsx:58` |
| Hero | h1 "Write a better tomorrow."; lede "A private daily journal that remembers your past years, keeps your thoughts in order and tracks what you want next."; buttons "Create account", "Sign in" | the stop rows below |
| Journal mockup and caption | caption "One page a day, saved as you type."; mockup labels "Today’s prompt", "words", "Saved". No section tag on this mockup. | `features/journal/journal-page.tsx:74,212,218,220` |
| Thoughts stop | tag "Thoughts"; h2 "Capture."; "Capture ideas and sort them by types you define." / "Jot a thought down when it arrives. Make your own types, then filter by them later." | `thought-list-page.tsx:40,50,100` (`typeId` filter, type chips) |
| Wishlist stop | tag "Wishlist"; h2 "Plan."; "Keep the things you want, and tick them off when they’re done." / "List what you want to do or have, track your progress, and check items off as you finish them." | `wishlist-page.tsx:143,154` |
| Memories stop | tag "Memories"; h2 "Remember."; "See what you wrote on this day in past years." / "Each day, Daybook gathers what you wrote on the same date in earlier years into one timeline."; mockup gutters "One year ago", "2 years ago" (no `memory-kind` label) | `lib/memories.ts:39` |
| Home stop | tag "Home" with the `home` icon in `s-home`; h2 "Look back."; "See your whole year at a glance." / "A heatmap of the days you wrote, bars for how much you wrote, and your current streak." | `app-shell.tsx:52`; `dashboard-page.tsx:94,109,115,121`; activity covers 370 days (`docs/CODEBASE.md:29`) |
| Home mockup | stat labels "Days written", "Words this month", "Current streak", "Active goals"; card titles "A year of pages", "Words per day" | `dashboard-page.tsx:107-110,115,120` |
| Verb headings | "Capture.", "Plan.", "Remember.", "Look back." | framing only; each is backed by its stop's title and body |
| Data strip | h2 "Your data stays yours."; p "Export everything you’ve written to a backup file, and restore it later. Restoring replaces what’s there."; p "Delete your account with your current password, and everything you wrote goes with it." | `backup.go:29`; `settings-page.tsx:115`; `apps/api/internal/auth/account.go:133-143` |
| Final CTA | h2 "Start your Daybook."; button "Create account"; p "We’ll email you a link to confirm your address." Nothing else. | `routes.go:198-203,284` |
| Auth pages | lede "Your journal, thoughts, and plans are here when you are." and the five existing h1 strings | existing `auth-page.tsx:8` and the page files |
| Page titles | "Daybook" (`/`), "Sign in – Daybook", "Create account – Daybook", "Reset password – Daybook" (`/forgot-password`), "Choose a new password – Daybook" (`/reset-password`), "Confirm your email – Daybook" | each form's own `h2` or h1 |

## Behavior

Flows:
1. **Anonymous visitor opens `/`.** With no `daybook_session` cookie, the server renders the landing page (200). "Create account" goes to `/sign-up` and "Sign in" goes to `/sign-in`.
2. **Visitor with a cookie opens `/`.** The server renders 200 with only `p.opening-status[role=status]` "Opening Daybook…" and `<LegacyHashRedirect fallback="/dashboard" />`. After hydration it calls `router.replace(mapLegacyHash(location.hash) ?? "/dashboard")`, exactly as today, so `/#/journal/2026-09-07` opens that journal day for a signed-in user. The shell then checks the session through `GET /api/auth/me` as it does today. There is no server 307: the server never sees the fragment, so a server redirect would drop legacy deep links.
3. **Legacy link without a cookie** `/#/journal/2026-09-07`. The landing page renders with `<LegacyHashRedirect fallback={null} />`. After hydration it calls `router.replace("/journal/2026-09-07")`, and the shell sends the visitor to `/sign-in?redirect_url=…`. If the hash is empty or unknown, `mapLegacyHash` returns `null`, nothing happens, and the landing page stays.
4. **Auth pages.** They render the same shell as `/`: nav, an h1 with the lede on the left, the unchanged form inside the `.daybook-auth-form` card on the right, and the footer. They never read the cookie. The nav wordmark links to `/`. Each has its own `<title>` from the Copy claims table.
5. **Theme choice.** The visitor picks Dark, either by clicking or with the arrow keys.
   - `savePublicTheme("dark")` sets `document.documentElement.dataset.theme = "dark"`, then writes `localStorage["daybook:theme"] = '{"appearanceMode":"dark"}'` inside try/catch. No request is sent.
   - On the next load of any page, `theme-bootstrap.js` applies the saved choice before paint, so the page does not flash.
   - After sign-in, `applySettings` in the shell overwrites the key and the dataset value with the account's stored mode (often `system`), so the page can change theme at the moment of sign-in. This is accepted: the account setting is the one record that follows the user across devices and backups, and merging the device choice into it would mean changing the shell and Settings (non-goal). A signed-in user makes the choice permanent with the shell's own Appearance toggle or in Settings.

Edge cases:
- **Stale, expired or revoked cookie (common, not rare):**
  - Usual causes: a password reset or password change on one device revokes every session of that user (`routes.go:401`, `account.go:74`), but only the device that made the change gets `clearCookie` (`account.go:83`). Every other browser of that user keeps a dead cookie.
  - The cookie is never cleared afterwards: the Middleware 401 branch (`auth.go:74`) does not clear it, and sign-out runs behind Middleware (`routes.go:30`), so a stale cookie cannot reach `clearCookie` (`routes.go:352`). Having the shell POST `/api/auth/sign-out` on a 401 would therefore not help.
  - Effect: `/`, the nav wordmark and every `href="/"` go to "Opening Daybook…" → `/dashboard` → 401 → `/sign-in?redirect_url=…/dashboard`. The visitor stays there; there is no loop, because auth pages never redirect. The landing page cannot be seen, and the wordmark looks broken, until the visitor signs in again (the new cookie replaces the dead one) or the cookie expires (at most 30 days).
  - Decision: this ships with that known behaviour, pinned by AC-16. The one-line API fix is an open question with a recommended priority.
- **Storage blocked (private mode or a throwing `localStorage`):** the theme still changes for this page view, and the error is swallowed. The next load falls back to `system`.
- **Concurrent tabs:** each tab applies the theme on its next load. There is no `storage` listener (non-goal).
- **Hydration:** the toggle renders with `system` checked on the server and on first render. A mount effect then reads `document.documentElement.dataset.theme`, which the bootstrap has already validated. Only `aria-checked` and `tabIndex` update; the colours are already correct, so nothing flashes.
- **Dates and time zones:** the mockups use the fixed `SAMPLE_TODAY` and sample activity. `heatmapDays` and `lastDays` work in UTC, and nothing uses `Date.now`. Month labels follow the server locale (accepted), and the mockups hide them below 480px.
- **Empty, duplicate, long-text and deleted-item cases:** none apply, because the pages read no data. A long server error message in the auth forms already wraps inside the card.

## Data model

There is no change to any of these:
- tables, columns, constraints or indexes;
- migrations (the latest stays `000007_drop_clerk_user_id`);
- tenant scoping;
- the backup format (`schemaVersion` 1..4, with `settings.appearanceMode` still `light|dark|system`).

The only signed-out state is the browser key `localStorage["daybook:theme"]`. It holds exactly `{"appearanceMode":"light"|"dark"|"system"}`, with no other fields. That shape is the one the shell writes and the bootstrap reads.

## API contract

No `/api` route is added or changed, and the public pages make no `/api` call. The only server behavior is the Next route `GET /`:
- no `daybook_session` cookie: `200 text/html`, the landing page;
- cookie present (any value): `200 text/html`, the "Opening Daybook…" status plus the client redirect, and no landing content.

Both responses depend on the cookie, so both must carry a `Cache-Control` containing `no-store`. `force-dynamic` (`layout.tsx:20`) plus `cookies()` make Next send `private, no-cache, no-store, max-age=0, must-revalidate`. No `headers()` entry is added to `apps/web/next.config.ts`, because Next overwrites `Cache-Control` for pages in production (confirm in `node_modules/next/dist/docs` before building, per `apps/web/AGENTS.md`). AC-11 pins the header. The auth forms keep posting to the unchanged `/api/auth/*` routes, and errors keep the `{"error":{"code","message"}}` envelope.

## UI

Files:

| File | Contents |
| --- | --- |
| `apps/web/features/landing/public-shell.tsx` | Server component `PublicShell({children})`. It renders `header.public-nav > div.public-wrap`, then `main.public-wrap` with the children, then `footer.public-footer > div.public-wrap`. The nav holds the wordmark (`a.brand` → `/`, with `logo` in an `aria-hidden` span and `.brand-name` "Daybook"), `<ThemeToggle/>`, and `nav[aria-label="Account"].public-nav-links` with Sign in (`a.button-link`) and Create account (`a.button-link.primary`). The footer holds a non-link wordmark (`div.brand` with the same `logo` and "Daybook"), a `p` "A private daily journal." and a `p` "© {year} Daybook" (`new Date().getFullYear()`, safe because the route is `force-dynamic`). It has no links, buttons or second `nav` landmark: Sign in and Create account already appear in the nav, the hero and the final CTA, and repeating them under the final CTA looked wrong in review. |
| `apps/web/features/landing/theme-toggle.tsx` | `"use client"`. A `div[role=radiogroup][aria-label="Appearance"].public-theme` with three `button[role=radio]` built from a local copy of `themeChoices`. Each button has `aria-checked` and a roving `tabIndex` (the checked one is 0), and shows its icon plus `<span className="public-theme-label">Light</span>`. That text is the accessible name, visible at 640px and up and given the `.visually-hidden` styles below 640px. `onKeyDown` copies `moveTheme`: ArrowRight/ArrowDown +1, ArrowLeft/ArrowUp −1, wrapping, ignored when ctrl, meta or alt is held. The next radio is chosen and focused. |
| `apps/web/lib/theme.ts` | Adds `export function savePublicTheme(mode: AppearanceMode)`. It sets `document.documentElement.dataset.theme = mode`, then runs `try { localStorage.setItem("daybook:theme", JSON.stringify({ appearanceMode: mode })); } catch {}`. |
| `apps/web/features/landing/legacy-hash-redirect.tsx` | `"use client"`. `LegacyHashRedirect({ fallback }: { fallback: string \| null })` renders `null` and runs `useEffect(() => { const to = mapLegacyHash(location.hash) ?? fallback; if (to) router.replace(to); }, [router, fallback])`. |
| `apps/web/features/landing/landing-page.tsx` | A server component with variant C inside `PublicShell`. It adds no wrapper of its own, since `main.public-wrap` provides the gutter. It does not use `PageHeading`, which focuses itself on mount. |
| `apps/web/features/landing/mockups.tsx` | Ported from the prototype's `shared.tsx`: `SAMPLE_TODAY`, `SAMPLE_ACTIVITY`, other `SAMPLE_*` sample data, `Frame` (`aria-hidden="true"`, root class `landing-mock`), and the `Journal`, `Thoughts`, `Wishlist`, `Memories` and `Home` mockups. Mockups contain only `div`, `span`, `i`, `p`, `strong`, `small` and `svg`, plus the real charts. Labels come from the Copy claims table. |
| `apps/web/app/page.tsx` | `export const metadata = { description: "A private daily journal with memories, thoughts and a wishlist." }`, then `export default async function Home() { if ((await cookies()).has("daybook_session")) return <><LegacyHashRedirect fallback="/dashboard" /><p className="opening-status" role="status">Opening Daybook…</p></>; return <><LegacyHashRedirect fallback={null} /><LandingPage /></>; }`. Check `node_modules/next/dist/docs` for `cookies` and `metadata` first (`apps/web/AGENTS.md`). |
| The five auth page files | Each gains exactly one line, `export const metadata = { title: "… – Daybook" };`, with the title from the Copy claims table. Nothing else changes. |
| `apps/web/features/account/auth-page.tsx` | Same API. Renders `<PublicShell><section className="public-auth"><div><h1 className="public-h1">{title}</h1><p className="public-lede">Your journal, thoughts, and plans are here when you are.</p></div><div className="public-auth-form">{children}</div></section></PublicShell>`. The `.auth-brand` link is removed, since the nav carries the wordmark. |
| `apps/web/app/globals.css` | Deletes `:109-114` (`.auth-page`, `.auth-intro`, `.auth-brand`, `.auth-intro h1`, `.auth-intro p`, `.auth-form`) and their 760px overrides at `:121-126`. Keeps the `.daybook-auth-form` rules. Appends `.public-*` and `.landing-*` blocks that use only existing tokens. |

Landing order:
1. The `h1.public-h1` "Write a better tomorrow.".
2. `.landing-hero-row`: the lede on the left; Create account (primary) and Sign in on the right. It wraps on narrow screens.
3. `JournalMockup` right-aligned (`width:min(100%,760px); margin-left:auto`), then the caption.
4. `.landing-spine` with four `section.landing-stop.s-{key}` stops: Thoughts, Wishlist, Memories, and Home (`s-home`, `home` icon). Each stop has:
   - a `.landing-stop-text` holding the section tag (`span.mark` icon plus its text label), `h2.landing-verb`, the title `p` and the body `p`;
   - then the mockup.
5. The data strip (`h2` and two `p`).
6. The final CTA is a card beside the data strip, not a separate section (prototype variant B): `h3` "Start your Daybook.", Create account, and the confirmation-email line, all left-aligned. It stacks under the data copy on a phone.
7. The shell footer (wordmark, tagline and copyright; no links).

Layout:
- **Page wrapper:** `.public-wrap` sets `max-width: 72rem; margin-inline: auto; padding-inline: clamp(1rem, 4vw, 2.5rem)`, which gives a 16px gutter at 360px. `PublicShell` applies it to the header inner `div`, `main` and the footer inner `div`, so all six pages share one max-width, gutter and wordmark position. No page applies it again.
- **Headline:** `.public-h1` uses Newsreader (`var(--reading)`), `clamp(3rem, 6vw, 5.5rem)` with `line-height: 1.02; max-width: 12ch`. Below 760px it is `clamp(2.7rem, 11vw, 4rem)`. All six pages use it.
- **Auth pages:**
  - At 760px and up, `.public-auth` is `grid-template-columns: minmax(0,1fr) minmax(0,29rem)`. Below that it is one column, with the form centred.
  - `.daybook-auth-form a` gets `display: inline-flex; min-height: 44px; align-items: center`, so every form link reaches 44px with CSS only. The two sentence links ("Create an account", "Sign in") become unbreakable 44px boxes inside their one-line sentences. That is accepted: both sentences are short enough to stay on one line in the card at 360px, and a larger target is better on touch.
  - The form `h2`s stay as they are. The resulting pairs ("Confirm your email." over "Verify email", "Find your way back." over "Reset password") are accepted: the h1 frames the page and the h2 names the card's task.
- **Landing stops:**
  - At 760px and up, each `.landing-stop` is `grid-template-columns: minmax(0,22rem) minmax(0,1fr)` with `min-height: 32rem`. `.landing-stop-text` is `position: sticky; top: 1.5rem; align-self: start`. The min-height guarantees at least 160px of sticky travel at 1280 (AC-15): the tallest text is about 255px and the stop keeps about 90px of bottom padding outside the sticky range, so 512 − 90 − 255 = 167px.
  - The spine is drawn as a 2px `var(--border)` line, with a 12px dot in `var(--sec)` drawn as a pseudo-element. That dot is the only use of section colour outside the tags.
  - Below 760px a stop is one column with `position: static` and no min-height.
  - No ancestor of the spine sets `overflow`, and every grid child has `min-width: 0`.
  - Mockup frames get `max-width: 100%; overflow: hidden` so the 53-column heatmap cannot widen the page. That is safe, because they are not ancestors of the sticky text.
- **Phones:** below 480px, `.landing-mock .heat-months { display: none; }`.
- **Nav fit at 360px:** below 640px, `.public-nav-links` is `display: none` and the toggle shows icons only. That leaves the wordmark (about 130px) plus 3 × 44px radios (132px) plus gaps, within the 328px content width. On `/` the hero row shows both Create account and Sign in in the first screen at 360×740 (AC-14); on the auth pages the form's own cross-links do (the footer carries no links).
- **Colour:** a neutral base. `--c-*` appears only on tag icons, spine dots and sample data, never as a background, and the heatmap keeps its single-hue `--heat-*` ramp. Dark mode comes from the existing `[data-theme]` token blocks, and no new hex values are added.

States: none. The pages are server-rendered with no loading, empty or error states. The auth forms keep their own pending, error and `role="status"` states.

Accessibility:
- **Page titles:** every public page has a distinct `<title>` (Copy claims table), so tabs, history, bookmarks and screen-reader page announcements tell them apart (WCAG 2.4.2).
- **Headings:** each page has exactly one `h1`. Under it, landing uses `h2` and the auth forms keep their own `h2`.
- **Landmarks:** `header`, `main`, `footer`, plus the Account `nav`.
- **Labels:** the auth inputs keep their wrapping labels. The toggle is a labelled radiogroup, and its state is exposed through `aria-checked`.
- **Focus:** the toggle takes one Tab stop. Every interactive element shows the global 3px `:focus-visible` ring.
- **Targets:** links, buttons and radios are all at least 44px tall; radios are 44×44.
- **Contrast:** text on the public pages is at least 4.5:1 in both themes (AC-12).
- **Mockups:** they add no tab stops and are hidden from assistive technology.
- **Colour signals:** colour is never the only signal; every section icon has a text label.
- **Motion:** `position: sticky` is not motion, and the existing `prefers-reduced-motion` rule covers the colour transitions.

## Security and privacy

- **Tenant isolation:** the public pages read no user data. `/` checks only `has("daybook_session")` and never reads or logs the value. The theme toggle writes only the visitor's own `localStorage`.
- **Auth and Origin:** the cookie check on `/` only picks which page to render; the shell still decides through `/api/auth/me`. The auth pages never redirect on the cookie. The forms keep their same-origin JSON POSTs, so the exact-match `Origin` check (`auth.go:99-106`) is unaffected. The toggle sends no request, so it cannot hit a 401 or 403.
- **Caching:** the response to `/` depends on the cookie, so AC-11 asserts `no-store` on both responses.
- **What could leak:** nothing about accounts. The mockups use invented sample data. Storing the theme in `localStorage` reveals only a colour preference.
- **Launch dependency:** new accounts must verify by email before they can sign in (403 `email_unverified`). The default configuration delivers mail only to Mailpit (`docs/CODEBASE.md:25`), so `/` must not be publicised until the five `SMTP_*` values and a non-localhost `DAYBOOK_ORIGIN` are set. This is an operator gate, recorded in the docs, and no copy promises more than the confirm-link line.

## Acceptance criteria

The web-unit tests live in `apps/web/test/landing.test.ts` unless another file is named, and run under `npm test`.

The e2e tests live in `apps/web/e2e/public-pages.spec.ts`. The file sets `test.use({ storageState: { cookies: [], origins: [] } })`, so every `page` and `context` starts signed out. HTTP checks never use the built-in `request` fixture; they create `playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders })`. "Stale cookie" means `context.addCookies([{ name: "daybook_session", value: "stale", url: baseURL }])`. The one signed-in check builds its context from `process.env.DAYBOOK_E2E_STORAGE_STATE`.

- AC-1 (web-unit): with stub `document.documentElement.dataset` and `localStorage` on `globalThis`, `savePublicTheme("dark")` sets `dataset.theme === "dark"` and stores exactly `'{"appearanceMode":"dark"}'` under `daybook:theme`.
- AC-2 (web-unit): with a `localStorage.setItem` that throws, `savePublicTheme("light")` does not throw and still sets `dataset.theme === "light"`.
- AC-3 (web-unit, source read): `app/page.tsx` has no `"use client"`, imports `cookies` from `next/headers`, does not contain `redirect(`, and contains `.has("daybook_session")`, `fallback="/dashboard"`, `fallback={null}` and `opening-status`. The `const sessionCookie = "…"` value extracted from `apps/api/internal/auth/auth.go` equals `daybook_session`.
- AC-4 (web-unit, source read): none of the following contains `cookies` or `redirect(`: `auth-page.tsx`, `public-shell.tsx`, and the five auth page files under `app/`. Each of the five page files contains `export const metadata` with its title from the Copy claims table.
- AC-5 (web-unit, source read and `hash-redirect.test.ts`): `legacy-hash-redirect.tsx` contains `mapLegacyHash(location.hash) ?? fallback`, does not contain `"/dashboard"`, and calls `router.replace` only under `if (to)`. `mapLegacyHash("")` returns `null`.
- AC-6 (web-unit, source read): `features/landing/mockups.tsx` contains `aria-hidden="true"` and none of `<a `, `<a>`, `<button`, `<input`, `<select`, `<textarea`, `tabIndex`, `Date.now` or `new Date(`.
- AC-7 (web-unit, source read): `theme-toggle.tsx` contains `role="radiogroup"`, `aria-label="Appearance"`, `role="radio"`, `aria-checked` and `savePublicTheme`, and contains neither `fetch(` nor `/api/`.
- AC-8 (web-unit, source read of `globals.css`): it no longer contains `.auth-page`, `.auth-intro` or `.auth-brand`. It contains `.landing-mock .heat-months` inside a `max-width: 480px` block. The unchanged `test/styles.test.ts` still passes. (The colour rule is checked in the browser by AC-14.)
- AC-9 (web-unit, source read): `docs/CODEBASE.md` does not contain "there is no separate public landing page", and does contain `features/landing`, `daybook:theme`, `SMTP_` and `password reset`.
- AC-10 (web-unit and build): `npm test` passes and `npm --prefix apps/web run build` succeeds.
- AC-11 (e2e, HTTP):
  - With no cookie, `GET /` with `maxRedirects: 0` returns exactly 200, and the body contains "Write a better tomorrow." and not "Opening Daybook".
  - With `extraHTTPHeaders: { cookie: "daybook_session=x" }`, `GET /` with `maxRedirects: 0` returns exactly 200, and the body contains "Opening Daybook" and not "Write a better tomorrow.".
  - Both responses' `cache-control` contains `no-store`.
- AC-12 (e2e): runs on each of `/`, `/sign-in`, `/sign-up`, `/forgot-password`, `/reset-password` and `/verify-email`, at viewports 1280×900 and 360×740, in light and in dark. The theme is set by `addInitScript` writing `daybook:theme`, then `html[data-theme]` is asserted to match. Each run checks:
  - `document.title` equals the page's title from the Copy claims table;
  - exactly one `h1` exists;
  - `scrollWidth <= innerWidth`;
  - `header` contains `a[href="/"]` and `[role=radiogroup][aria-label=Appearance]`;
  - `footer` has the text "A private daily journal." and "©", and contains no `a`, `button` or `[role=radio]` (it must not repeat the nav's Sign in and Create account);
  - every visible `a`, `button`, `input` and `[role=radio]` has a bounding box at least 44 tall, and radios are also at least 44 wide;
  - nothing focusable sits inside `[aria-hidden="true"]`;
  - exactly one radio has `aria-checked="true"`, it is the only radio with `tabindex="0"`, and it matches the seeded mode;
  - computed contrast is at least 4.5:1 for the h1, the lede, the visible nav link text, the footer text and the visible toggle labels, measured against the nearest ancestor with a non-transparent `background-color`.
  - Identity across pages: for each viewport and theme, the following values are collected on all six pages and must be equal: the h1's computed `font-family`, `font-size` and `line-height`; the `header` bounding-box height; the nav wordmark's left offset; the `main` computed `max-width` and `padding-left`; and the footer text.
  - Extra cases on `/sign-in` at 1280: with nothing seeded, Auto is the checked radio; with nothing seeded and `colorScheme: "dark"` emulated, the `body` computed `background-color` equals the one seen with Dark seeded.
- AC-13 (e2e, 1280, `/sign-in`):
  - Clicking the radio named "Dark" sets `html[data-theme="dark"]` and `aria-checked="true"` on Dark, and stores `'{"appearanceMode":"dark"}'` as `localStorage["daybook:theme"]`.
  - A `page.on("request")` listener records no URL containing `/api/`.
  - After `page.reload()`, the page is still dark and Dark is still checked.
  - With focus on the checked radio, `ArrowRight` selects and focuses "Auto" (`data-theme="system"`). Pressing `ArrowRight` again wraps to "Light".
- AC-14 (e2e):
  - `.public-nav-links` is hidden at 360 and visible at 1280; the "Light" label text is visible at 1280 only.
  - At 360×740 on `/`, the hero "Create account" and "Sign in" links are both inside the viewport without scrolling.
  - `.landing-mock .heat-months` has computed `display: none` at 360 and 390, and is visible at 1280.
  - At 1280 in light and in dark on `/`, no element inside `main` outside `.landing-mock` has a computed `background-color` equal to a resolved `--c-journal`, `--c-memories`, `--c-thoughts` or `--c-wishlist` value.
- AC-15 (e2e, 1280×900, `/`), for each of the four `.landing-stop`s:
  - `stop.height >= text.height + 160`, where `text` is its `.landing-stop-text`.
  - Scroll so the stop's top is at y=200 (`scrollBy(0, stopTop - 200)`); the text top is greater than 24.
  - `scrollBy(0, 320)` (stop top now at −120); the text top is 24 ± 1.
  - Scroll toward the stop's bottom (the last stop cannot reach y=100, because too little page is below it); the text bottom is at most the stop's bottom + 1 (the sticky text has left with its stop).
  - At 360 every `.landing-stop-text` has computed `position: static`.
- AC-16 (e2e):
  - Signed out, `page.goto("/#/journal/2026-09-07")` ends on `/sign-in?` with a `redirect_url` containing `/journal/2026-09-07`.
  - Signed in (`DAYBOOK_E2E_STORAGE_STATE`), `page.goto("/#/journal/2026-09-07")` ends with pathname `/journal/2026-09-07`, and `page.goto("/")` ends with pathname `/dashboard`.
  - With a stale cookie, `page.goto("/")` then `page.waitForURL(/\/sign-in\?/)` ends with a `redirect_url` containing `/dashboard`; after `page.waitForLoadState("networkidle")` the URL is still `/sign-in` and h1 "Write a better tomorrow." is visible (this pins the known stale-cookie behaviour and proves there is no loop).
  - With a stale cookie, `page.goto` each of the five auth routes, then `waitForLoadState("networkidle")`: the pathname is unchanged and the page's h1 is visible.
- AC-17 (e2e): the unchanged `apps/web/e2e/auth.spec.ts` passes.
- AC-18 (review): `git diff main -- apps/web/features/account/auth-forms.tsx apps/web/components/app-shell.tsx apps/web/public/theme-bootstrap.js apps/web/next.config.ts apps/api` is empty; `git diff main` of the five auth page files adds exactly one `export const metadata` line each and removes nothing; nothing under `apps/web/app/prototype` exists on the branch.
- AC-19 (review): a human compares screenshots of `/` and `/sign-in` at 1280 and 360 in light and dark against prototype C and confirms the six pages read as one system.
- AC-20 (web-unit, source read of `landing-page.tsx`, `public-shell.tsx`, `mockups.tsx`, `theme-toggle.tsx` and `auth-page.tsx`):
  - every non-empty JSX text node (text between `>` and `<` outside `{}`), trimmed, is a string from the Copy claims table or a fragment of one, and `SAMPLE_*` constants are the only other string data rendered;
  - every Copy claims string for those files appears verbatim in them;
  - none of the files contains `&apos;`, `&rsquo;` or a straight `'` inside JSX text.

## Alternatives considered

- **Server 307 to `/dashboard` for cookie holders:** simpler, but the server never sees the URL fragment, so signed-in users with old `/#/journal/…` or `/#/thoughts/12` bookmarks would land on `/dashboard` and lose the deep link. Those users are the only ones who still hold legacy links.
- **Shell POSTs `/api/auth/sign-out` on a 401 to clear a stale cookie:** it does not work, because sign-out sits behind `s.Middleware` (`routes.go:30`), which answers 401 before `clearCookie` runs.
- **A `headers()` entry in `next.config.ts` for `Cache-Control`:** Next overwrites `Cache-Control` for pages in production; `force-dynamic` already yields `no-store`.
- **Data-first:** it adds a parse/serialize/apply theme module that duplicates `theme-bootstrap.js` and `applySettings`, reads the initial state from `localStorage` instead of the already-validated `dataset.theme`, and turns sticky off under reduced motion even though sticky is not motion.
- **User-first:** it adds a separate `features/public/` directory, a `public-theme.ts` file and extra metadata and cache plumbing. That is a larger diff for the same result.
- **Changing the sign-in h1 so it differs from the landing h1:** it would break `auth.spec.ts:16` for no user gain, since each page still has a single h1.
- **Importing `themeChoices` and `moveTheme` from `app-shell.tsx`:** they are internal to the shell, and `test/theme.test.ts` regex-reads that file. A small copy is safer.
- **Server-side `/api/auth/me` check on `/`:** it fixes stale cookies, but adds a server-to-server call to every anonymous view.
- **Keeping Sign in in the nav at 360px:** wordmark, three 44px radios and a Sign in link need about 320px of the 328px content width with near-zero gaps; too tight to hold across fonts. The hero row covers it.
- **Rendering mockups in unit tests with `renderToStaticMarkup`:** no existing test renders JSX. Source reads match the house style.

## Open questions

- **Clear a revoked or expired cookie in `s.Middleware`'s 401 branch** (`auth.go:74`, call `s.clearCookie(w)` when a `daybook_session` cookie was sent and the lookup returned `pgx.ErrNoRows`)? Default: not in this change, which stays free of API edits and ships with the known dead-wordmark behaviour. Recommended as the next bugfix, at high priority: every password reset or password change leaves each of the user's other browsers unable to see `/` or use the wordmark for up to 30 days. Once it lands, the first 401 clears the cookie and AC-16's stale-cookie case changes to "the next visit to `/` shows the landing page".
- **Gate `/` until real SMTP is configured?** Default: yes, as an operator step documented in `docs/CODEBASE.md`. No code gate.
- **Legacy deep links for signed-in users:** keep them (cookie holders get today's client redirect) at the cost of the server 307? Default: yes, keep them.
- **Nav fit at 360px?** Default: hide the nav account links below 640px and show the toggle as icons only. The hero row and final CTA on `/` (AC-14) and the forms' cross-links keep both destinations reachable; the footer carries no links.
- **Dashboard stop label:** "Home" (the app's own nav name, `home` icon, neutral `s-home`) rather than the prototype's "Dashboard" with `s-journal`? Default: "Home".
- **Should the sign-in h1 stay "Write a better tomorrow.", the same as the landing h1?** Default: yes. `auth.spec.ts` asserts it, and the two pages never appear together; the distinct `<title>`s tell them apart.
- **The old `docs/superpowers/plans/2026-11-03-landing-page.md`?** Default: the plan step writes `docs/superpowers/plans/2026-11-04-landing-page.md` from this spec and deletes the old plan.

## Verification and documentation

Commands, from the repository root:
- `npm test` covers AC-1 to AC-9 and AC-20.
- `npm --prefix apps/web run build` covers AC-10.
- `start.cmd`, then from `apps/web` run `npx playwright test e2e/public-pages.spec.ts e2e/auth.spec.ts --project desktop` with `DAYBOOK_E2E_BASE_URL=http://127.0.0.1:4318`, `DAYBOOK_E2E_ALLOW_RESTORE=1` and `DAYBOOK_E2E_STORAGE_STATE` set. This covers AC-11 to AC-17. The spec sets its own viewports, so the project only picks the config.
- `git diff` covers AC-18, and the screenshot review covers AC-19. There is no Go change, so `scripts/test-api.sh` is optional.

`docs/CODEBASE.md` changes:
- **:13:** replace "The root `/` route redirects to the signed-in dashboard; there is no separate public landing page." with:
  - `/` is a server-rendered landing page from `apps/web/features/landing/` when no `daybook_session` cookie is sent. With the cookie it renders "Opening Daybook…" and redirects client-side to the mapped legacy `/#/...` hash or `/dashboard`. The cookie is only a hint, and the shell still verifies the session. Signed-out visitors with a legacy hash are mapped the same way and then sent to sign-in.
  - A stale cookie is never cleared: the Middleware 401 does not clear it and sign-out runs behind Middleware. The usual cause is a password reset or password change, which revokes every session but clears the cookie only on the device that made the change. Until the visitor signs in again or the cookie expires (at most 30 days), `/` and the wordmark lead to `/sign-in`.
  - Auth pages never redirect on the cookie.
- **:11:**
  - `/` and the five auth pages share `PublicShell`, which holds the nav with the wordmark, the Appearance toggle and the account links, plus the footer, all inside one `.public-wrap`.
  - `AuthPage` wraps the forms in it; each auth page sets its own `<title>`.
  - The public toggle writes only `localStorage["daybook:theme"] = {appearanceMode}` through `savePublicTheme` in `lib/theme.ts`, and the signed-in shell overwrites that key from the account setting at sign-in.
- **:25:** new accounts must verify by email before they can sign in, so `/` must not be publicised until the five `SMTP_*` values and a non-localhost `DAYBOOK_ORIGIN` are set.
- **Verification section:** add `apps/web/e2e/public-pages.spec.ts` as the signed-out check for `/` and the auth pages.

## Prototype record (2026-11-04)

Two throwaway prototypes settled the design. Both are frozen as annotated tags, outside the branch list, and none of their code is in `main`.

- Tag `archive/prototype-landing-page` (commit `f20c54c`): three landing layouts A, B and C at `/prototype/landing?variant=`, and the final public-page set at `/prototype/final`. Variant C ("sticky narrative") won and was rebuilt in `apps/web/features/landing/`.
- Tag `archive/prototype-landing-cta` (commit `f2cff8f`): three structures for the closing call-to-action at `/?variant=A|B|C`. Variant B won over a separate closing band (A) and an empty-journal-page card (C): the "Start your Daybook." card sits beside the data strip, so the page still ends without a second row of sign-in and sign-up buttons.

To run one, recreate a branch from its tag, for example `git switch -c prototype/landing-cta archive/prototype-landing-cta && npm --prefix apps/web run dev`. Expect small fixes if `main` has moved on.
