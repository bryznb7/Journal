# Public pages

Use this page to look up what the landing page, Help, the account deletion page, the 404 pages and the well-known files show.

## Shared frame

- `/`, the five auth pages, `/privacy`, `/terms`, `/help`, `/delete-account` and the 404 page share `PublicShell` (`features/landing/public-shell.tsx`): a header with the wordmark and, unless `accountLinks={false}` (on the auth pages), a Sign in text link and a Create account button (hidden below 480px), and a footer with Help, Privacy and Terms links and the Appearance toggle (Light, Dark, System); the account menu also links Help, after Settings.
- The shell is a column at least the viewport's height (`.page` in `public-shell.module.css`, `100dvh`) whose `main` grows, so on a short page the footer sits at the bottom of the screen.
- The header, `main` and footer each sit inside the shell module's `.wrap` (1200px wide), so all eleven pages share one width and gutter.

## Landing page

- Without a session cookie (`hasSessionCookie` in `lib/session-cookie.ts`, which also counts the old `daybook_session`), `/` is a server-rendered landing page from `apps/web/features/landing/`, with one kept copy for signed-out and one for signed-in visitors ([Pages rendered once](app-shell.md#pages-rendered-once)) because `app/page.tsx` reads the cookie; `LandingPage` reads no owner settings, so it never answers 500 for them.
- `app/page.tsx` calls `await connection()` and, for a signed-out visitor, renders `SiteNotice` (`features/landing/site-notice.tsx`) above the landing page with `NOWMENT_NOTICE`, the owner's outage notice, read when the page is rendered, so a change needs a web restart.
- `noticeText` makes it one line of at most 280 characters (a longer one ends in `…`); an unset or blank value renders nothing, the text is never read as markup, and a signed-in visitor does not get it.
- The landing page (`features/landing/landing-page.tsx`) is the marketing page, kept to five short sections.
- The hero has an "End-to-end encrypted" label, the h1 "A private daily journal, one page a day.", one sentence, three calls to action ("Ask for an invitation" to `/help#invitation`, Sign in, and "Invited already? Create your account" to `/sign-up`), three checked points (free, no ads or tracking, phone and computer) and a hero leaf (`HeroLeaf` in `mockups.tsx`) dated on the client with the visitor's today (`HeroDate` in `local-date.tsx`, through `useClientValue`).
  Then come Home shown in HTML and CSS (`HomeMockup`, under "Today’s page, and the days around it."), six feature cards in a three-column grid (`FEATURES`: one page a day, on this day, thoughts and goals, photos audio and places, week and year, import), a privacy band in ink ("Private by design.", "Free to use. For ages 13 and up. Run by an individual, not a company.", a link to the Privacy Policy and the three `PRIVACY` points), and a centred close ("Start your first page.") with the same three calls to action and `InstallButton`.
- The mockups use made-up sample content fixed to `SAMPLE_TODAY` and are hidden from assistive technology except their captions.
- The auth pages, the legal pages and the 404 page each draw one perforated leaf on a stack of leaves.

## Help and account deletion

- `/help` answers six questions (an invitation, under `#invitation`, then email not arriving, a forgotten password, a lost authenticator, export, and account deletion under `#delete`, which links to `/delete-account`), ends with Send feedback, and passes its own one-sentence `lede` with no date or banner.
- The export answer (`#export`) also says that photos and audio are not in the backup file, that "Download photos and audio" gives a zip that cannot be restored, that a restore keeps the photos and audio on days and deletes those on thoughts, and the limits of 1 GiB per account and 25 MiB per file.
  It also says that the place of a day or a thought is in the backup file, and a day's place in the Markdown export and on printed pages.
- The invitation answer offers a `mailto:` to `NOWMENT_CONTACT_EMAIL` with the subject "Invitation to Nowment", or, without a contact address, says to ask the person who runs this Nowment.
- `/delete-account` (`app/delete-account/page.tsx`, `features/help/delete-account-text.tsx`, a dynamic server page like `/help`) is the account deletion page the Google Play listing links to: the steps, what is deleted (photo and audio files within about 2 hours, from `media.OrphanAge` and the hourly sweep), what the encrypted backups (about 8 weeks, from `--keep-weekly 8`, then about 30 days at the provider), the server's own database copies (about 8 days), logs (14 days) and browsers keep, and a `mailto:` to the contact address for people who cannot sign in; it is linked from Help, not from the footer.

## 404 pages

- The 404 page (`app/not-found.tsx`) answers unknown URLs with HTTP 404; it is built on `PublicShell` with "Back to home", and with the same session cookie hint "Go to dashboard" as the primary link.
- An invalid param of a signed-in route (`/journal/{date}`, `/year/{year}`, `/thoughts/{id}`) renders `app/(authenticated)/not-found.tsx` inside the app shell instead: one leaf with the focused h1 "Page not found.", "Go to Home" as the primary link and "Open today’s page".
  Its HTTP 404 comes from `proxy.ts`, which checks those params with `invalidRouteParam` (`lib/route-params.ts`, the same validators the pages use) before rendering starts, because the shell has streamed before the page's `notFound()` runs; a client navigation's RSC request keeps its 200, so the router does not fall back to a full page load (ADR 0074).
- Next.js sends each not-found boundary with every route under its segment, so neither `app/not-found.tsx` nor `app/(authenticated)/not-found.tsx` imports a stylesheet: each renders its `<title>` and a `next/dynamic` view (`LazyNotFound` and `LazyAppNotFound` in `features/not-found/lazy-not-found.tsx`, loading `NotFoundView` and `AppNotFoundView`), whose stylesheets load only when a 404 renders, so no page preloads a stylesheet it does not apply (ADR 0073).

## Well-known files

- `/.well-known/assetlinks.json` (`app/.well-known/assetlinks.json/route.ts`, `lib/assetlinks.ts`) answers the Digital Asset Links statement for the Play app from `NOWMENT_ANDROID_PACKAGE` (a Java-style package name) and `NOWMENT_ANDROID_CERT_SHA256` (one to five comma-separated `AA:BB:…` SHA-256 fingerprints), read per request, and 404 when either is unset or invalid.
- `/.well-known/security.txt` (`app/.well-known/security.txt/route.ts`, `lib/security-txt.ts`) answers the RFC 9116 security contact as plain text, built per request: `Contact` from `NOWMENT_CONTACT_EMAIL`, `Expires` at the UTC midnight 30 days after the request's day, `Preferred-Languages: en`, and `Canonical` only when `NOWMENT_ORIGIN` is an `https:` URL with no path.
  It answers 404 when `NOWMENT_CONTACT_EMAIL` is unset or invalid, and needs no session.
