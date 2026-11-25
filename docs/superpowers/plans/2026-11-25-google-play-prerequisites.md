# Google Play Prerequisites Plan

Spec: `docs/superpowers/specs/2026-11-25-google-play-prerequisites-design.md`.

1. **Asset links.** `apps/web/lib/assetlinks.ts` with validation, `app/.well-known/assetlinks.json/route.ts`, Compose and `.env.example`; `test/assetlinks.test.ts`.
2. **Deletion page.** `features/help/delete-account-text.tsx`, `app/delete-account/page.tsx`, the Help link, the e2e page lists; `test/delete-account.test.ts` pins the retention numbers.
3. **Images.** `scripts/store-assets.mjs`, `store/google-play/*.png`; root `test/store-assets.test.js`.
4. **Runbook.** README "Google Play".
5. **Fixes found in the screenshots.** Account card insets and wrapping on phones; Markdown headings in the reading font.
6. **Docs.** `docs/codebase/web.md`, `operations.md`, `testing.md`, the map.
7. **Verify.** `npm test`, web build; CI on the pull request.
