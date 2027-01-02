# Installed app and service worker

Use this page to look up how Nowment installs, what the service worker caches, and what the offline page does.

## Manifest and icons

- The web app is installable.
- `apps/web/app/manifest.ts` serves `/manifest.webmanifest` (name Nowment, `start_url` `/dashboard`, standalone, 192 and 512 PNG icons from `apps/web/public/`, the 512 also listed as maskable).
- `apps/web/app/icon.svg` (the N-with-a-dot mark on a dark `#1c1c1e` tile, [ADR 0086](../adr/0086-one-brand-mark.md)) is the tab icon and the source the PNGs and `app/apple-icon.png` (the 180px iOS icon) were rendered from, full-bleed, with Playwright's Chromium; nothing regenerates them automatically, and `test/brand-mark.test.ts` samples each PNG for the tile, the N and the dot.
- The header, sidebar and landing page draw the same mark with `brandMark` from `components/icons.tsx`, in `--ink` with a `--red` dot; `public/offline.html` draws the same paths inline.
- The manifest also lists two `shortcuts` (`/journal` for today's entry and `/thoughts/new`) and two `screenshots` of the public landing page in `public/screenshots/` (1280×720 wide, 390×844 narrow), captured by hand and not regenerated.

## Theme colour and viewport

- `app/layout.tsx` adds `appleWebApp` metadata, the viewport `interactiveWidget: "resizes-content"` (Android shrinks the layout for the keyboard, so the journal footer with word count and save status, `.foot` in `features/journal/day-editor.module.css`, sticky at the bottom of the leaf with `html:has(...)` scroll padding above it, stays visible) and light and dark `themeColor` tags that start from the OS colour scheme; `applyThemeColor` in `lib/theme.ts` (and the theme bootstrap at load) puts a media-less `theme-color` tag with id `nowment-theme-color` in front of them for an explicit Light or Dark choice, because the first matching tag wins, and removes it for System; it does not edit the two React-managed tags, since React then inserts duplicates when it hydrates.
- The tag carries a `property` attribute because React adopts any head meta whose content, name, property, http-equiv and charset match one it renders, and removing an adopted tag makes React throw on the next client navigation.
- The colours are `#f3f4f6` (light) and `#121417` (dark), equal to `--ground` in `globals.css` and repeated in `layout.tsx`, `lib/theme.ts`, `app/manifest.ts`, `components/theme-bootstrap.tsx` and `public/offline.html` (a unit test checks all six).

## Service worker

- The service worker cache is `nowment-static-v15`; `activate` deletes every other cache whose name starts with `nowment-` or the old `daybook-`.
- A hand-written service worker, `public/sw.js` (scope `/`), is registered by `components/service-worker.tsx` in production and only in a secure context.
  It precaches `/offline.html`, `/icon-192.png`, `/offline-theme.js`, `/offline.js`, `/fonts/Figtree-Variable.woff2` and `/fonts/Literata-Variable.woff2` (the page has no inline script, so the nonce CSP needs no exception; the two scripts and the two fonts are answered cache-first), serves the offline page for navigations that fail or get 502-504 and for app pages that stall, and caches nothing else; it calls `skipWaiting` and `clients.claim`.
- A page of the signed-in app (the folders of `app/(authenticated)`, listed in `APP_PAGE`) that gets no answer within 4 seconds (`WAIT_MS`) opens as the offline page; every other page waits as long as the browser does.
  When the whole page comes in the 30 seconds after that (`LATE_MS`), the worker holds it in memory for 4 seconds and posts `answered` to the offline page, whose reload then opens it without a second request ([ADR 0036](../adr/0036-offline-page.md)).
- When any precached file changes, bump `CACHE` and the `// precache-hash` line (SHA-256 over the six files' bytes in `PRECACHE` order; `apps/web/test/service-worker.test.ts` checks it, and `.gitattributes` pins the three text files to LF so the hash is the same on every checkout); any change to `sw.js` itself also bumps `CACHE`.
- Kill switch: deploy a `sw.js` whose `activate` deletes the `nowment-*` and `daybook-*` caches and calls `registration.unregister()`.
- The worker also has `push` and `notificationclick` listeners: a push is empty and shows fixed text, and a click focuses an open `/journal/…` window or opens `/journal`.

## Offline page

- `offline.html` is a static Day Leaf page with its own copy of the tokens: the leaf mark and Nowment wordmark, one perforated leaf on a stack with "Can't reach Nowment" and Try again, Figtree for the interface, Literata on ruled lines for today's entry, and `/icon-192.png` as its tab icon.
- An offline cold start shows only `offline.html`, which also offers "Write today's entry" when `localStorage["nowment:offline-user"]` holds a numeric account id (`OFFLINE_USER_KEY` in `lib/drafts.ts`: the shell sets it from every successful `GET /api/auth/me`, and sign-out and account deletion remove it).
- `public/offline.js` then writes the text, as typed, to that account's draft key `nowment:<id>:journal:<local YYYY-MM-DD>` with no `:base`, continues an existing draft for the day, and removes a draft it started when it is cleared.
- `public/offline-theme.js`, the page's first script, begins with a copy of `moveOldStorageScript` from `lib/old-names.ts`, so values under old names have moved before `offline.js` reads them; `apps/web/test/service-worker.test.ts` checks that the copy matches.
- While `navigator.onLine` is true, "Save to my journal", a full load of `/journal/<day>`, shows as soon as there is text, because a stalled connection fires no `online` event.
- Text that another tab keeps for the day shows in the box until something is typed there; typed text that did not grow from it loses the draft's `:base`, so the app asks, and the page writes nothing once the account is signed out on the device.
- On `online` and on the worker's `answered` message the page reloads, unless the person has typed or the cursor is in the text; then it says so and shows "Save to my journal".
- Try again always reloads; both buttons read "Trying…" until the next page opens, and the text stays in the draft whatever the try brings.

## Installing

- Web Push needs HTTPS or localhost, like install; on iOS it works only in the Home Screen app on 16.4 or later, after signing in there.
- Browsers install only from HTTPS or localhost, so a phone cannot install it from the default `127.0.0.1` origin; it needs an HTTPS `NOWMENT_ORIGIN` (see [Settings](settings.md)).
- `components/install-button.tsx` renders an "Install app" button in the landing page's closing section and in the sidebar account menu.
- `lib/install.ts` holds the browser's `beforeinstallprompt` event at module level, because it fires once per page load and client-side navigation would otherwise lose it.
- Chrome, Edge and Android open the real install dialog, iPhone and iPad show an "Add to Home Screen" hint, and other browsers or an already-installed app (`display-mode: standalone`) show nothing.
