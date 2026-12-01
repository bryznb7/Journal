# Web app

## Pages and shell

`apps/web` is the Next.js 16 browser application.
Its authenticated shell calls `GET /api/auth/me` before loading private data and redirects unsigned users to `/sign-in` with a same-origin return URL.
The app implements dashboard, year in review (`/year/{year}`, four digits only: `GET /api/review/year/{year}` and `GET /api/wishlist`; "Previous year" always, "Next year" only before the current year; linked from Home's "Your year" line, to the previous year in January; under the year's sentences it shows the last twelve months as a heatmap and Life in weeks, from an optional `GET /api/dashboard` that is left out when it fails), week review (`/week`: the last seven days from `GET /api/dashboard`, `GET /api/thoughts?from=&to=` and `GET /api/wishlist`, linked from Home ("Review your week")), journal, memories, thoughts, wishlist, settings, search, account, sign-in, sign-up, verification, and password recovery routes.
Home (`features/dashboard/home-view.tsx`, fed by `dashboard-page.tsx`) is an open two-page spread: the left page is today, with the shared `DayEditor` passed in as the `editor` slot so today can be written in place, and the right page holds the greeting, the week in sentences, the last 7 days, "On this day", up to four goals in progress (each one quiet line, "75% · Behind", with no pill) and the latest thoughts; below the spread, "Your year" is one line with the pages so far this year and a link to Year in review.
On phones the last-7-days strip shows above today's page: `HomeView` renders it twice (`.strip-phone` before the spread, `.strip-wide` on the facing page) and CSS shows one at each width.
Today's page keeps its own height, so its footer (word count, save state, Open full page) stays in the first screen on a laptop.
Its statistics and sentences come from pure helpers in `lib/dashboard-stats.ts`, computed from the browser's today (a one-day skew with the server is accepted; missing dates count as 0 words).
On a fine pointer (a mouse or trackpad) the Home editor takes focus once today's text has loaded; touch screens skip this so no keyboard opens.
Goals in progress use `goalStatus` and `goalsInProgress` from `lib/wishlist.ts` (which also holds `wishlistEmptyText`, the `/wishlist` empty-state text) and `components/status-pill.tsx`, which `/wishlist` and the landing preview also use.
The sidebar and account menu are implemented in `apps/web/components/app-shell.tsx`, styled by `components/app-shell.module.css`.
The shell provides the local date as `today` on `DaybookContext` (`useLocalToday`, built on `watchLocalDay` in `lib/dates.ts`): it changes at local midnight and is re-checked on `visibilitychange`, `focus` and `pageshow`, because timers pause while a device sleeps.
The sidebar, Home and `/week` use it, and Home and `/week` refetch when it changes; memories only update their labels.
At 1024px and wider the sidebar (landmark "Sidebar", its column painted full height in `--ground-2`) holds the wordmark with the leaf mark, a Search button showing Ctrl K (⌘ K on Apple devices), the five sections Home, Journal, Thoughts, Memories and Wishlist with their icons in a navigation labelled "Primary navigation", a "Reviews" navigation with This week (`/week`) and This year (`/year/<the current year>`), and at the foot Settings and the account button.
Journal carries a red dot while today has no entry, with ", today not written yet" in its accessible name.
From 768px to 1023px the sidebar is a labelled icon rail (each icon with its label under it); at 1024px and wider the sidebar can collapse to the same rail, and the preference is stored in `localStorage` as `daybook:sidebar-collapsed`.
Below 768px the sidebar gives way to a top bar (wordmark, search, account) and a fixed bottom tab bar with the same five sections, also labelled "Primary navigation"; the tab bar hides while a text field has focus on a touch screen, so the keyboard keeps the space, and the phone grid keeps the top bar at its own height.
The account menu (`role="group"`, "Account") opens from the account button at the foot of the sidebar (on phones, the avatar in the top bar) and holds the Appearance choice (Light, Dark, Auto), on phones the Reviews links, then Account settings, Settings, Help, Install app when the browser offers it, and Sign out; Escape closes it and returns focus to the button that opened it.
Today's question has an "Another question" button, on Home and on today's journal page alike, whose offset is kept per user in `localStorage` as `daybook:${userId}:prompt-shuffle` (`{date, offset}`, reset daily; the server renders offset 0).

The journal editor is `DayEditor` (`features/journal/day-editor.tsx`): the day's load, draft restore and conflict, autosave, the other-device note, onboarding, today's question, the footer and Version history; `JournalPage` adds the date bar, the date picker and that day's thoughts, and re-exports the editor's helpers.
The journal page names the day once (the weekday as the heading, the date beside it, "Today" or "Yesterday" under it, the year only for other years), with Previous day, the calendar picker (a button named by the short date) and Next day in one row; Write and Read are text tabs, and that day's thoughts are ruled rows on their own page.
`PageHead` (`components/page-head.tsx` with `page-head.module.css`) sets the title in Figtree 800 and takes the page's `section`, drawn as a small dot in the section colour before the title (Settings and Account have none); the thought list is one page of ruled rows (title in Literata, an excerpt only when the thought has its own title, tags, then the type and date; a thought is deleted from its own page, not the list), type filters and the wishlist status tabs are underlined text tabs, and the thought editor sets the title as a Literata line above the same ruled writing lines as the journal.
The week review opens with one sentence (days written, words, thoughts captured, goals due or overdue) above the journal days, thoughts and due goals on one page; the year review tells the year as sentences (days and words, the longest entry with a link to its day, the busiest weekday, the longest run, goals completed) instead of number tiles.
Memories shows one page per day: "Today" or "N years ago" above the date as a Literata heading, then the entries as ruled rows, with the bold title kept for journal days and titled thoughts.
The wishlist is one page of ruled goal rows (the markup keeps its `card wishlist-card` articles): the check and title in Literata with notes and category, a green progress bar and the dates, and the status pill; the complete checkbox is the row's one quick action, and an invisible full-row button named "Edit <title>" opens the item, whose dialog holds Status (to drop or restore it) and Delete item; on phones the status and type tabs stay on one line and scroll sideways.
Settings and Account keep their section elements but draw them as one page: the sections join with hairlines between them, only the outer corners are rounded, and both pages share their heading's left edge; the Appearance radio group keeps its legend for screen readers only, since the section heading already says it.
The shell's unsaved-writing note skips today's draft on `/dashboard` and `/journal`, which both edit it.

## Markdown reading

The journal page (not Home's today page, which links to it with "Open full page") and the thought editor show `EditorMode` (`components/editor-mode.tsx`) above the text: Write shows the text box, Read hides it (`hidden`) and shows the same text through `Markdown` (`components/markdown.tsx`), and a Formatting note lists what is understood; Write is the default each time and autosave is unaffected.
`lib/markdown.ts` parses into a tree that `Markdown` renders as React elements only, so stored text never becomes HTML, and `safeHref` lets only `http:`, `https:` and `mailto:` links through (new tab, `rel="noopener noreferrer nofollow"`).
It reads paragraphs with single line breaks kept, `#` headings (rendered from `h3`), bold, italic (not inside words), strike, inline and fenced code, quotes to four levels, bullet, numbered and task lists, rules, links and bare `https://` addresses; a `#tag` is never a heading, and each inline rule's next match is cached so a long entry is read in linear time.
The thought list, memories and the Home "On this day" quote show `markdownToPlain` text (marks dropped, task boxes as ☐ and ☑, line breaks kept); the memories excerpt arrives with whitespace collapsed, so it cannot keep block structure.
Version history keeps the raw text.

## Public and legal pages

Account and auth forms live in `apps/web/features/account/`.
The Account page's "Signed-in devices" card (`features/account/sessions-card.tsx`, helpers in `lib/sessions.ts`) lists the account's sessions through the shell's API client; this device's row signs out through the shell's `signOut`, so the unsaved-drafts check still runs, and "Sign out of all other devices" asks in a `ConfirmDialog` first.
The "Two-factor sign-in" card (`features/account/two-factor-card.tsx`, helpers in `lib/two-factor.ts`) posts with plain `fetch` like the rest of the Account page, shows the setup QR code as an inline SVG path built by `lib/qr.ts` with `qrcode-generator` (kept out of `lib/two-factor.ts`, so the sign-in page does not load it), and shows new recovery codes once with Copy and Download (`dearo-recovery-codes.txt`).
After `two_factor_required` the sign-in form keeps the email and password and adds an "Authentication code" field (`autocomplete="one-time-code"`) that also takes a recovery code.
`/`, the five auth pages, `/privacy`, `/terms`, `/help`, `/delete-account` and the 404 page (`app/not-found.tsx`: unknown URLs with HTTP 404, and invalid route params under the signed-in routes, which render the same page with status 200; links to `/` and, with the `daybook_session` cookie hint, `/dashboard`) share `PublicShell` (nav with the wordmark and, except on `/`, a Sign in text link and a Create account button, plus a footer with Help, Privacy and Terms links and the Appearance toggle; the account menu also links Help, after Settings) with the header, `main` and footer each inside a `.public-wrap`, so all eleven pages share one width and gutter.
`/privacy`, `/terms` and `/help` (`app/privacy/page.tsx`, `app/terms/page.tsx`, `app/help/page.tsx`) are server components that call `await connection()` so the owner settings are read per request, and render `PrivacyText`, `TermsText` and `HelpText` (`features/legal/privacy-text.tsx`, `features/legal/terms-text.tsx`, `features/help/help-text.tsx`) on the `LegalPage` frame (`features/legal/legal-page.tsx`: h1, a lede (the optional `lede` prop, else "Effective <date>" when given), a draft banner, the sections, and a contact section unless `email` is omitted, as on Help).
`/help` answers five questions (email not arriving, forgotten password, a lost authenticator, export, account deletion; the `#delete` anchor, which links to `/delete-account`) and passes its own one-sentence `lede` and has no date or banner.
`/delete-account` (`app/delete-account/page.tsx`, `features/help/delete-account-text.tsx`, a dynamic server page like `/help`) is the account deletion page the Google Play listing links to: the steps, what is deleted, what backups (about 8 weeks, from `--keep-weekly 8`) and logs (14 days) keep, and a `mailto:` to the contact address for people who cannot sign in; it is linked from Help, not from the footer.
`/.well-known/assetlinks.json` (`app/.well-known/assetlinks.json/route.ts`, `lib/assetlinks.ts`) answers the Digital Asset Links statement for the Play app from `DAYBOOK_ANDROID_PACKAGE` (a Java-style package name) and `DAYBOOK_ANDROID_CERT_SHA256` (one to five comma-separated `AA:BB:…` SHA-256 fingerprints), read per request, and 404 when either is unset or invalid.
The product name comes from `PRODUCT_NAME` and `lib/contact.ts` validates `DAYBOOK_CONTACT_EMAIL`.
The owner's legal facts come from eight variables passed to `web` by `deploy/compose.yaml`: `DAYBOOK_LEGAL_STATUS` (`draft` or `final`, empty means draft; all eight are also passed to `api`), `DAYBOOK_LEGAL_OPERATOR`, `DAYBOOK_LEGAL_REGION`, `DAYBOOK_LEGAL_HOST`, `DAYBOOK_LEGAL_BACKUP_PROVIDER`, `DAYBOOK_LEGAL_EMAIL_PROVIDER`, `DAYBOOK_LEGAL_GOVERNING_LAW` and `DAYBOOK_LEGAL_EFFECTIVE_DATE` (`YYYY-MM-DD`, a real day).
`legalValues(env)` in `lib/legal.ts` trims each value and treats one as unset when it is empty, over 120 characters, or holds a control character, `<` or `>`; an invalid status throws.
`legalShown(values)` returns display strings with `[owner to set: DAYBOOK_LEGAL_X]` for each unset value.
In draft the pages show the `.legal-draft` banner and those markers; in `final` an unset value makes `legalValues` throw, so `/privacy` and `/terms` answer 500 instead of showing a placeholder.
Values render only as React text.
A value that does not apply must be explicit text, never blank.
The privacy text states the backup retention in code terms (7 days local, 14 daily and 8 weekly restic snapshots), so a `DAYBOOK_BACKUP_KEEP_DAYS` above 7 makes it wrong.
`AGE_RULE` in `lib/brand.ts` is the one age sentence the sign-up checkbox and the legal text share.
The sign-up form has a required age checkbox (13 or older, with parent or guardian agreement under the age of digital consent; it sends `ageConfirmed: true`) and, for the terms, a notice (not a checkbox) that creating an account means agreeing to both pages.
The legal text is a plain-language draft until the owner has had it reviewed for their jurisdiction and set `final`; update it whenever data handling changes.

## Auth forms and the bot check

`AuthPage` wraps the forms, and each auth page sets its own `<title>`.
The sign-up, sign-in, forgot-password and verify-email pages call `await connection()` and pass `TURNSTILE_SITE_KEY` (trimmed, unset when empty) to their form per request, so changing the key needs a web restart but no rebuild.
When it is set, `useBotCheck` (`features/account/bot-check.tsx`) loads Cloudflare's Turnstile script once per page and each form shows the widget just above its submit or resend button (sign-in only while unverified, verify-email only in the resend form).
The button stays disabled until a token arrives, the token is sent as `botCheckToken`, and every response, success or failure, renews it with `spent()` because tokens are single use.
A blocked script shows a message in `role="alert"` instead of a silently disabled button.
Without the key the forms render no widget and the button is enabled.
The public toggle writes only `localStorage["daybook:theme"] = {appearanceMode}` through `savePublicTheme` in `lib/theme.ts`, and the signed-in shell overwrites that key at sign-in.

## Search

Search is a window (`apps/web/components/search-palette.tsx`) opened by the header search button or Ctrl/Cmd K; it debounces `GET /api/search` (word-prefix matches first, then substring matches, ranked and without an index; optional `section` and `from`/`timeZone` date filters chosen with the window's Section and Date buttons, `more` flags per group, and up to 50 results in one section; a hashtag is `#` plus a letter then up to 49 letters, digits, `_` or `-`, not preceded by a letter, digit, `_`, `/`, `&` or `#`, matched case-insensitively and checked against `apps/api/internal/readmodels/testdata/hashtags.json` on both sides; the `tag=` parameter filters journal entries and thoughts to those containing the tag, combines with `q`, and returns no wishlist results; `TagList` buttons under thoughts, journal entries and day-thought rows open this window with `#tag` already typed), aborts superseded requests, and with an empty query lists actions, recent entry dates from `GET /api/journal/month/{month}`, and sections.
While the query is a tag search, a chosen Wishlist section is set aside (`searchSection` in `lib/search.ts`): the request carries no `section`, the window shows All, and Wishlist returns when the tag is removed.

## Autosave, drafts and version history

Autosave drafts live in `localStorage` under `daybook:${userId}:journal:<date>` and `daybook:${userId}:thought:<id|new>`, with `:base` and `:created` siblings, and are excluded from backups.
When Dearo cannot be reached the status reads "Can't reach Dearo. Kept on this device, will retry"; the saver retries with a backoff from 2 s capped at 60 s and also on `online` and on visibility, each retry first checking the account with `GET /api/auth/me`.
Other failures keep "Retry save".
A failed account check (401 or a different user) stops the saver and shows "Your account changed. Reload to continue." with no Retry button.
A 413 `storage_full` shows the server message in the toast, "Not saved" and Retry save, and is not retried automatically.
A 426 `client_outdated` (see the version handshake) makes the saver stop and report "Outdated" ("Reload to continue", no Retry button, no toast); it is not pending while its draft is stored, so the `beforeunload` guards stay as they are, and `UpdateBanner` (`components/update-banner.tsx`, rendered by `app-shell.tsx` before `main`) shows "Dearo has been updated. Reload to continue." with a Reload button.
A restored draft saves on its own unless the server copy changed, in which case a conflict notice shows.
A draft with no `:base` (written by the offline page) saves on its own only onto a blank day (`restoredDraftState` gets the server text); otherwise it is a conflict, and on a day with saved text the journal's notice also offers "Add this device's text below", which saves the saved text, a blank line and the draft as one save.
A save that succeeds after the editor moved to another day still removes that day's draft and `:base` when storage holds exactly the saved text; when another tab wrote a different draft to the same key during the save, the saving tab reports "Saved securely" and leaves that draft's `:base` alone, so it still opens as a conflict; the shell lists unsaved writing.
A new thought is retried automatically only when nothing was sent or its POST got a 503 `busy`; a 4xx or busy POST created nothing, so it keeps its error and clears the `:created` marker, and a busy one is then retried like an unreachable save.
Its created id survives a kill; while the `:created` marker reads "sending" no save posts again, and only "Retry save" clears it.
Once a new thought is saved, the editor clears the `:created` marker and stays disabled until `/thoughts/{id}` replaces it, so no keystroke can leave a new-thought draft that the next visit would post again.
A thought draft that cannot be read is shown as text with a "Discard draft" button, which removes the draft with its `:base` and `:created` siblings and unlocks the editor.
Sign-out asks first when drafts exist, removes drafts only after it succeeds, and stays put on failure; account deletion, thought deletion and restore also remove drafts.
When a journal day is saved from two open devices the later save wins, and the replaced text is kept in Version history (`GET`/`DELETE /api/journal/versions/{date}`, newest 20 per day).
A save of a non-blank, changed day copies the replaced text when the sender's `base` (the `updatedAt` it last saw) differs from the stored `updatedAt`, on restore, "Load the other text" and "Use this device's text" (which send `snapshot`), when the new text is empty, when it is shorter than half the old text, or when the latest copy is 10 minutes old.
The replacing device is told (`otherDevice`) and can load the other text in one click.

## Landing page and stale sessions

Without a `daybook_session` cookie, `/` is a server-rendered landing page from `apps/web/features/landing/`.
With the cookie it shows "Opening Dearo…" and redirects on the client to the mapped legacy hash or `/dashboard`; the cookie is only a hint and the shell still verifies the session.
Signed-out visitors with a legacy hash are mapped the same way and then sent to sign-in.
When the page runs as an installed app (`display-mode: standalone`, or `navigator.standalone` on iOS), a signed-out `/` without a hash is replaced with `/sign-in` by `features/landing/standalone-redirect.tsx`, so the landing page is only for browser visitors; it flashes briefly first, because the server cannot tell whether the app is installed.
A stale cookie is never cleared (the Middleware 401 does not clear it, and sign-out runs behind Middleware); the usual cause is a password reset or change on another device.
Until the visitor signs in again or the cookie expires (at most 30 days), `/` and the wordmark lead to `/sign-in`.
Auth pages never redirect on the cookie.

## Appearance and design tokens

`apps/web/app/globals.css` holds the Day Leaf design (spec `docs/superpowers/specs/2026-12-02-day-leaf-redesign-design.md`, ADR 0061): the tokens for light and dark, the resets, the focus ring and the shared primitives; screen styles move into CSS modules beside their components.
The page is a cool neutral `--ground` (`#f3f4f6`, dark `#121417`) with no grid; `--ground-2` paints flat panels and the sidebar, content sits on `--leaf` (white, dark `#1c1f24`) with `--hairline` borders and one soft shadow (`--shadow-near` and `--shadow-far`), `--rule` draws ruled lines, `--line` outlines buttons, and `--control` (`#7d8490`, dark `#737b88`) outlines fields at 3:1.
`--ink` and `--on-ink` are the text and the ink fill of the one primary action per view, `--ink-2` is secondary text, `--muted` is quiet text, and `--faint` is decoration only.
The calendar colours have jobs: `--red` marks today and written days, `--red-text` is the darker red for red text, `--blue` is Saturday initials and `--focus` the 2px focus ring with a 2px offset; `--amber` and `--green` are small section marks, green also progress, and `--amber-text` and `--green-text` are their text shades.
The shared primitives are `.primary` (ink), `.secondary` (outlined), `.plain` (a text button that takes a chevron icon), `.danger` (quiet red text, filled only inside a dialog's actions), `.field`, `.leaf` with `.leaf-perforated` (the perforated top edge) and `.leaf-stack` (the stacked edges beneath), `.panel`, `.chip-button`, and the `#status` toast (`.toast` for one with an Undo button).
The Open Planner names stay as aliases in `:root` until every screen has moved (`--page`, `--grid`, `--surface`, `--frame`, `--surface-subtle`, `--select`, `--control-border`, `--text`, `--text-muted`, `--accent`, `--on-accent`, `--accent-mark`, `--tab-journal`, `--tab-thoughts`, `--tab-memories`, `--tab-wishlist`, `--ok`, `--warn`, `--bad`, `--shadow`, `--shadow-lg`), and `--heat-0` to `--heat-4` keep the heat ramp.
Section accents are small marks only: Journal red, Thoughts blue, Memories amber, Wishlist green, Home ink, set through a `data-section` attribute.
The interface uses Figtree (`--ui`) and what people write and read uses Literata (`--reading`), both self-hosted as subset woff2 files in `public/fonts`; `styles.test.ts` checks the token values, the aliases and their WCAG 2.2 AA contrast in both themes.
`apps/web/DESIGN.md` (with `apps/web/.impeccable/design.json`) still records the Open Planner system until the redesign's integration step rewrites it from the built Day Leaf screens; the root `DESIGN.md` describes the company dashboard, not the web app.
Light and dark tones are defined together.
Users can choose light, dark, or system appearance.
The API and backups retain the historical `accentColor` setting for compatibility, but the browser ignores the legacy `accentColor` field: it offers no accent customization and never uses that value for styling.
The landing page shows the Open Planner screens as static previews (`features/landing/mockups.tsx`: the Home spread in the hero, then thoughts, wishlist and memories as ruled rows and the "Your year" page), each section heading carrying its section tab, its hero holds the one Create account button and a Sign in text link under the subhead (the header leaves them out there), and it closes on an ink call-to-action page; the auth pages use a raised page with one primary submit, and the legal pages use hairlines.
Memories label each day by its distance from today (`yearsAgoLabel` in `lib/memories.ts`: "Yesterday", days, weeks or months inside the first year, then whole years), because the day heading beside it already gives the full date.
Each card on the thoughts list has a quiet Delete (`.thought-delete`: muted text, red only on hover), because a red button on every card turned the list into a wall of warnings.

## Installable app and service worker

The web app is installable.
`apps/web/app/manifest.ts` serves `/manifest.webmanifest` (name Dearo, `start_url` `/dashboard`, standalone, 192 and 512 PNG icons from `apps/web/public/`, the 512 also listed as maskable).
`apps/web/app/icon.svg` (a 3×3 grid of days with today in teal, its own colours rather than the app palette) is the tab icon and the source the PNGs and `app/apple-icon.png` (the 180px iOS icon) were rendered from with `sharp`; nothing regenerates them automatically.
`app/layout.tsx` adds `appleWebApp` metadata, the viewport `interactiveWidget: "resizes-content"` (Android shrinks the layout for the keyboard, so the journal footer with word count and save status, sticky at the bottom of the editor card, stays visible) and light and dark `themeColor` tags that start from the OS colour scheme; `applyThemeColor` in `lib/theme.ts` (and `public/theme-bootstrap.js` at load) puts a media-less `theme-color` tag with id `daybook-theme-color` in front of them for an explicit Light or Dark choice, because the first matching tag wins, and removes it for Auto; it does not edit the two React-managed tags, since React then inserts duplicates when it hydrates.
The tag carries a `property` attribute because React adopts any head meta whose content, name, property, http-equiv and charset match one it renders, and removing an adopted tag makes React throw on the next client navigation.
The colours are `#f3f4f6` (light) and `#121417` (dark), equal to `--ground` in `globals.css` and repeated in `layout.tsx`, `lib/theme.ts`, `app/manifest.ts`, `public/theme-bootstrap.js` and `public/offline.html` (a unit test checks all six).
The service worker cache is `daybook-static-v9`.
The manifest also lists two `shortcuts` (`/journal` for today's entry and `/thoughts/new`) and two `screenshots` of the public landing page in `public/screenshots/` (1280×720 wide, 390×844 narrow), captured by hand and not regenerated.
A hand-written service worker, `public/sw.js` (scope `/`), is registered by `components/service-worker.tsx` in production and only in a secure context.
It precaches `/offline.html`, `/icon-192.png`, `/offline-theme.js` and `/offline.js` (the page has no inline script, so the nonce CSP needs no exception; the two scripts are answered cache-first), serves the offline page for navigations that fail or get 502-504, and caches nothing else; it calls `skipWaiting` and `clients.claim`.
When any precached file changes, bump `CACHE` and the `// precache-hash` line (SHA-256 over the four files' bytes in `PRECACHE` order; `apps/web/test/service-worker.test.ts` checks it, and `.gitattributes` pins the three text files to LF so the hash is the same on every checkout); any change to `sw.js` itself also bumps `CACHE`.
Kill switch: deploy a `sw.js` whose `activate` deletes the `daybook-*` caches and calls `registration.unregister()`.
An offline cold start shows only `offline.html`, which also offers "Write today's entry" when `localStorage["daybook:offline-user"]` holds a numeric account id (`OFFLINE_USER_KEY` in `lib/drafts.ts`: the shell sets it from every successful `GET /api/auth/me`, and sign-out and account deletion remove it).
`public/offline.js` then writes the text, as typed, to that account's draft key `daybook:<id>:journal:<local YYYY-MM-DD>` with no `:base`, continues an existing draft for the day, and removes a draft it started when it is cleared.
Back online while writing, it does not reload but shows "Save to my journal", a full load of `/journal/<day>`; Try again always reloads.
The worker also has `push` and `notificationclick` listeners: a push is empty and shows fixed text, and a click focuses an open `/journal/…` window or opens `/journal`.
Web Push needs HTTPS or localhost, like install; on iOS it works only in the Home Screen app on 16.4 or later, after signing in there.
Browsers install only from HTTPS or localhost, so a phone cannot install it from the default `127.0.0.1` origin; it needs an HTTPS `DAYBOOK_ORIGIN` (see Accounts and security for the SMTP and origin settings).
`components/install-button.tsx` renders an "Install app" button in the hero actions of `/` and in the sidebar account menu (the public nav is hidden on phones, so it is not used).
`lib/install.ts` holds the browser's `beforeinstallprompt` event at module level, because it fires once per page load and client-side navigation would otherwise lose it.
Chrome, Edge and Android open the real install dialog, iPhone and iPad show an "Add to Home Screen" hint, and other browsers or an already-installed app (`display-mode: standalone`) show nothing.

## Daily reminder card

Settings has a "Daily reminder" card (`features/settings/reminder-card.tsx`, helpers in `lib/push.ts`); after a successful sign-out the browser's push subscription is unsubscribed (waiting at most 2 s); a failed sign-out leaves reminders untouched, and the server row stays until the scheduler gets 404/410 for that endpoint and removes it.
