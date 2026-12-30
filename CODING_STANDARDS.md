# Coding standards

The judgement calls a reviewer applies to every Nowment change.
Each standard gives the rule, why it holds, and where it comes from.
Rules a tool can enforce are checks instead; they are listed at the end so a reviewer knows they are already covered.

## Standards

1. **Docs move with the code.**
   A change updates, in the same PR, every doc its diff makes untrue: the pages `docs/reference/code-areas.md` lists for the area, and that list itself when a page or a code folder is added.
   Why: docs that lag the code send the next agent or person down a wrong path.
   Source: ADR 0083.

2. **One kind per doc page.**
   A new doc page is exactly one Diátaxis kind: tutorial, how-to, reference or explanation.
   Why: a page that mixes kinds serves no reader well and goes stale fastest.
   Source: ADR 0083.

3. **Decisions get an ADR.**
   A decision a careful engineer could undo is recorded in `docs/adr/`, with its row in `docs/adr/README.md`.
   Why: code carries no comments, so the ADR is the only place the reason survives.
   Source: ADR 0001.

4. **The commit type decides the release.**
   release-please ships only `feat` (MINOR), `fix` and `perf` (PATCH), and a breaking change (MAJOR).
   A change to what runs in production uses one of them: the api and web images (including wording or a colour people see, which is `fix:`), `deploy/`, scripts the server runs, and migrations.
   `docs`, `test`, `chore`, `refactor`, `build`, `ci`, `style` and `revert` never release; a revert that changes behaviour is a `fix:`.
   A change that breaks the public API carries `!` after its type (`feat!:` or `fix!:`).
   The public API is the HTTP API with the web contract number, the backup format, and the encrypted data format.
   Why: release-please derives the version and the changelog from these types alone.
   Source: the SDLC design, Releases; ADR 0084.

5. **Accessibility holds on every visible change.**
   Keyboard focus stays visible (ADR 0044), colour is never the only signal (0045), accessible names come from visible text (0075), and text sizes are in rem (0080).
   Read focus order and screen reader wording on the changed screen.
   Why: Nowment also ships as an Android app, and these are what scanners cannot judge.

6. **Logs carry codes, never personal data.**
   Logs and error messages carry codes and types: never journal text, email addresses, tokens or row values.
   Why: journals are private and end-to-end encrypted, and logs leave that protection.
   Source: ADRs 0014, 0017, 0051.

7. **Tests prove behaviour through the highest seam.**
   A test exercises what a caller or a person observes, through the highest seam available, so a refactor that keeps the behaviour keeps the test green.
   Source: Matt Pocock's `tdd` skill.

8. **One product name: Nowment.**
   User-facing text and identifiers say Nowment.
   An old name that a client, a device or a settings file may still hold is accepted until the transition window ends, only in the places `test/old-names.json` marks `endsWithWindow`, chiefly the modules that exist for it: `apps/api/internal/oldnames/`, `apps/web/lib/old-names.ts`, its copy in `apps/web/public/offline-theme.js`, `apps/web/public/sw.js`, and the database function `count_storage_bytes`.
   The encryption labels stay `dearo` byte for byte.
   Why: a search finds everything, ending the window is a deletion, and changing a label makes journals unreadable.
   Source: ADR 0098.

9. **Docs read plainly.**
   Docs follow the Google developer documentation style guide, in plain words.
   Source: ADR 0083.

10. **Unfinished work hides behind a flag, never security.**
    A change's first ticket creates its flag in `apps/web/lib/flags.json` with `"on": false`, its last ticket sets `"on": true`, and a follow-up ticket removes the flag once it has shipped.
    The flag's unit tests cover both states.
    A flag never guards sign-in, sessions, encryption, the backup format or data-format code: those changes ship complete or not at all.
    `bug-hunt` reports a flag older than 60 days.
    Why: the e2e run turns every flag on, so only unit tests see a flag off, and a half-shipped security or data change can lose journals.
    Source: the SDLC design, Feature flags.

## Enforced by checks

- No comments in code: `scripts/comments.mjs`, run by `npm test` (ADR 0001).
- ESLint with no suppressions: `apps/web/eslint.config.mjs`, run by `npm --prefix apps/web test`.
- `staticcheck` and `go vet`: `scripts/test-api.sh`.
- Generated SQL matches its source: the sqlc drift step in `scripts/ci.sh`.
- The database schema page matches the migrations: `scripts/schema-doc.sh`, run by `scripts/ci.sh` (ADR 0092).
- The docs pages follow the Google style rules that `.vale.ini` leaves on: `scripts/prose.sh`, run by `scripts/ci.sh` (ADR 0092).
- One sentence per line in `docs/CODEBASE.md` and the tutorial, how-to, reference and explanation pages: `apps/web/test/docs.test.ts`.
- The maintained Markdown passes markdownlint, line length aside: `apps/web/test/markdown-lint.test.ts`, run by `npm test`.
- Every docs page is in its folder's index and under a code area: `apps/web/test/docs.test.ts`.
- Doc links resolve and named paths exist: `test/docs-paths.test.js`, run by `npm test`.
- The OpenAPI document lists exactly the API's routes and which of them are public: `apps/web/test/openapi.test.ts`, run by `npm test` (ADR 0095).
- Old journals still decrypt: `apps/web/test/decrypt-fixtures.test.ts`, run by `npm test` (ADR 0087).
- No `daybook` or `dearo` name outside the places that `test/old-names.json` lists with a reason: `test/old-names.test.js`, run by `npm test` (ADR 0098).
- No secrets in git history: the gitleaks step in `scripts/ci.sh`.
- Coverage stays at or above its floor, and a floor only goes up: `scripts/coverage.mjs`, run by `scripts/ci.sh`.
- No new accessibility violations, and the baseline only goes down: `apps/web/e2e/a11y.spec.ts` in the e2e run, and `apps/web/test/a11y-routes.test.ts`.
