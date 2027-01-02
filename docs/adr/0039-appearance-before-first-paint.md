# 0039. The stored appearance is applied before first paint, and the title-bar colour tag lives outside React

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2027-01-02, on a kept page the bootstrap script is allowed by its hash instead of the nonce ([ADR 0121](0121-a-page-is-rendered-once-per-web-container.md)).

## Context

The Appearance choice (Light, Dark, Auto) is stored per account by the API and cached in `localStorage["daybook:theme"]`.
The server cannot read `localStorage`, so a server-rendered page would first paint in the wrong theme.
Browser and app title bars follow `<meta name="theme-color">`, and the manifest and Next's viewport tags can only follow the OS colour scheme, since they cannot read `localStorage` either.
React owns the head tags it renders and adopts matching ones it finds.

## Decision

`app/layout.tsx` renders `ThemeBootstrap` (`components/theme-bootstrap.tsx`) in `head`: the `themeBootstrap` source as a plain inline script with the request's nonce, which the browser runs while parsing, so it sets `data-theme` before first paint; `next/script` would run it too late, and an external file would cost a request before the first paint.
The viewport's two `theme-color` tags follow the OS colour scheme.
For an explicit Light or Dark choice, `applyThemeColor` and `themeBootstrap` put one media-less `theme-color` tag with id `daybook-theme-color` in front of that pair, because the first matching tag wins; Auto removes it.
Neither edits the React-managed pair, since React would insert duplicates when it hydrates.
The tag carries `property="daybook-theme-color"`: React adopts any head meta whose content, name, property, http-equiv and charset match one it renders, and throws on the next client navigation once such a tag is removed; browsers ignore the attribute.
Signed-out visitors have no settings API, so `savePublicTheme` writes the same key as the shell's `applySettings`, with the `appearanceMode` field that `themeBootstrap` reads (the shell adds a `saving` mark while a choice is unconfirmed, ADR 0089), and the landing `ThemeToggle` shows the theme the bootstrap script painted until a choice is made there.
Every settings write sends `accentColor` too, because the API still requires it in each write, though the browser ignores the value (`createAppearanceChoice`).

## Consequences

The bootstrap is a string, so ESLint and TypeScript never see it; `apps/web/test/theme.test.ts` and `apps/web/test/sidebar.test.ts` run it against a stub document instead.
The page colours appear in `globals.css`, `layout.tsx`, `lib/theme.ts`, `app/manifest.ts`, `components/theme-bootstrap.tsx` and `public/offline.html`, and `apps/web/test/theme.test.ts` checks they match.

## Code

- `apps/web/app/layout.tsx`: `viewport`, `RootLayout`
- `apps/web/components/theme-bootstrap.tsx`: `themeBootstrap`, `ThemeBootstrap`
- `apps/web/lib/theme.ts`: `applyThemeColor`, `savePublicTheme`, `createAppearanceChoice`
- `apps/web/components/app-shell.tsx`: `AppShell` (`applySettings`)
- `apps/web/features/landing/theme-toggle.tsx`: `ThemeToggle`
