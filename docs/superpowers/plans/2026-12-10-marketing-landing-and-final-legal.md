# Marketing Landing Page and Final Legal Pages Implementation Plan

**Goal:** `/` reads as a short marketing page, and `/privacy` and `/terms` read as finished documents with no draft state.

**Spec:** `docs/superpowers/specs/2026-12-10-marketing-landing-and-final-legal-design.md`

## Tasks

1. API: remove the `DAYBOOK_LEGAL_STATUS` check from `config.Load`, the status cases from `testdata/legal-values.json`, and `TestLegalStatusSignupGate`; run `go test ./internal/config`.
2. `lib/legal.ts`: export `legalText` and `legalDate`, make `legalValues` return seven strings and throw on any unset one; drop `legalShown`.
3. `LegalPage`: remove the `draft` prop, the banner and its CSS.
4. Rewrite `privacy-text.tsx` and `terms-text.tsx` with numbered sections, keeping every fact the tests tie to the code.
5. Landing: rewrite `landing-page.tsx` and its CSS module; delete the four crops, the settings crop, `TomorrowDate` and `landingHost`; add the photo, lock, eye-off, upload and download icons.
6. Tests: `legal.test.ts`, `landing.test.ts` (copy table and section checks), `a11y.test.ts`, `docs.test.ts`, `e2e/public-pages.spec.ts`.
7. Deploy: drop `DAYBOOK_LEGAL_STATUS` from `deploy/compose.yaml` and `deploy/.env.example`; give `scripts/e2e-ci.sh` example values.
8. Docs: `docs/codebase/web.md`, `docs/codebase/accounts.md`, ADR 0031 and its index line, README "Production server", `handoff.md`, `apps/web/DESIGN.md`; recapture `public/screenshots/`.
9. Verify: `npm test`, the Go config tests, the web production build.
