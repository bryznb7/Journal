# Regenerate the Play listing images

Use this guide when the app's look changes and the images in the Google Play listing no longer match it.

## Steps

1. Build the web app with `npm --prefix apps/web run build`.
2. Run `node scripts/store-assets.mjs`.
3. Look at the new images in `store/google-play/` before you commit them.

## What the script does

`scripts/store-assets.mjs` regenerates the Play listing images: it runs `next start` from the production build on `127.0.0.1:4319`, answers every `/api/*` request with invented demo data, blocks the service worker, and writes five 1080x1920 phone screenshots and the 1024x500 feature graphic; run it after `npm --prefix apps/web run build`, by hand, when the app's look changes.
It loads Playwright through `apps/web`'s `@playwright/test`, so it needs Chromium from `npx --prefix apps/web playwright install chromium`.
