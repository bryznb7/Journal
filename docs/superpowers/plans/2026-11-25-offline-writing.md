# Offline Writing Plan

Spec: `docs/superpowers/specs/2026-11-25-offline-writing-design.md`.

1. **Helpers.** `OFFLINE_USER_KEY`, `rememberOfflineUser`, `forgetOfflineUser` and the blank-day rule in `restoredDraftState` (`apps/web/lib/drafts.ts`); `signOutDevice` forgets the id.
2. **Shell and account.** Remember the id after `GET /api/auth/me`; forget it on account deletion.
3. **Offline page.** Writing section in `public/offline.html`, logic in `public/offline.js`; bump `CACHE` and the precache hash in `public/sw.js`.
4. **Journal.** Pass the server text to `restoredDraftState`; `DraftConflict` gains `onAppend`.
5. **Tests.** `test/offline-write.test.ts` runs `offline.js` against fake elements and storage; cache-name pins move to v6.
6. **Docs.** Privacy text and its claims table, `docs/codebase/web.md`.
7. **Verify.** `npm test`, web build, a rendered check of the offline page in both themes; CI on the pull request.
