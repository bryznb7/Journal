# Local gate

Use this page to look up what `scripts/ci.sh` and the pre-push hook run, and what each step fails on.
To run them, follow [Run the checks](../how-to/run-the-checks.md).

## The gate

- `scripts/ci.sh`, which CI's `ci` job runs, is also the local gate.
  It needs Docker, and runs the gitleaks scan of every commit reachable from `HEAD`, a tag or a remote-tracking ref (a shallow clone fails it), `npm test`, actionlint over `.github/workflows/`, the Vale prose lint, the production overlay check, `scripts/test-api.sh`, the coverage floors, the sqlc drift check, the schema reference check and the web production build, stopping at the first failure, and `--fast` runs only the gitleaks scan of the commits that no tag or remote-tracking ref holds yet, `npm test` and the web coverage floor.
  The gate runs in four parts, one after another: `checks` (the secret scan, the root tests, the two lints, the overlay, sqlc and schema checks, and the web build), `scripts` (the tests of the Windows scripts), `web` (the web type-check, ESLint, unit tests and coverage floor) and `go` (`scripts/test-api.sh` and the Go coverage floor).
  `--part <name>` runs one of them, which is how CI runs all four at once.
  Without Docker, `--fast` says that it did not scan, and goes on.

## Prose lint

- `scripts/prose.sh` runs Vale, from an image pinned by digest and with no network, over the tracked tutorial, how-to, reference and explanation pages, `docs/CODEBASE.md`, `README.md`, `SECURITY.md` and `CODING_STANDARDS.md`.
  It unpacks the Google style from `.vale/Google-0.8.0.zip` inside the container, reads the rules that are switched off from `.vale.ini` and the names Vale must accept from `.vale/config/vocabularies/Nowment/accept.txt`, and ignores quoted and bold text, which holds labels of the app.
  Any finding fails it, and so does a canary sentence with a known fault that Vale does not report ([ADR 0092](../adr/0092-docs-pages-are-checked-against-their-source.md)).

## Secret scan

- The gitleaks scan leaves out other local branches, the stash and Orca checkpoint refs, because other sessions' work there is not this change's; it redacts what it finds, and also fails when it cannot read the history or scanned no commit.
- `.gitleaks.toml` extends the default rules with allowlists of one rule and one file each, and `.gitleaksignore` ignores two historical findings, each by the fingerprint of its commit, file, rule and line.

## Coverage floors

- `scripts/coverage.mjs` holds the floors in `coverage-floor.json`: Go statement coverage from the profile `scripts/test-api.sh` writes and web line coverage from the `lcov.info` report the web unit tests write (`--web-only` checks only the web one and `--go-only` only the Go one), each floor starting from that suite's measured total rounded down to a whole percent and the web floor then one point lower, because web coverage counts only the files the tests load and differs between Windows and Linux.
  It fails when a report is missing or older than the `ci.sh` run (`COVERAGE_SINCE`), when a suite is below its floor, and when a floor is lower than the one at the merge base of `HEAD` and `origin/main`; when it cannot read that copy it prints `not compared:` with the reason.
- Web coverage counts only the files the unit tests load, without stylesheets, `test/` and `e2e/`, so it shows drops, not how much of the app is tested.

## Production overlay check

- The production overlay check writes a temporary env file with dummy values and passes it with `--env-file`, so it never reads `deploy/.env`, and runs only `config --images` and `config -q`, which print no secrets.
  It fails unless `config --images` lists the api and web `ghcr.io` images by tag and digest and no other `nowment` or `daybook` image, and unless `config -q` fails with `NOWMENT_API_DIGEST` empty.

## Schema reference check

- `scripts/schema-doc.sh` migrates a throwaway PostgreSQL from the Compose image, on an internal network, writes the tables, constraints, indexes, triggers and functions it finds as Markdown with `scripts/schema-doc.sql`, and fails with a diff when [Database schema](database-schema.md) differs.
  With `write` it replaces the page instead.

## Pre-push hook

- `.githooks/pre-push` runs the fast gate before every push once a clone has `git config core.hooksPath .githooks`.
  It first unsets the repository variables git exports to hooks, such as `GIT_DIR`, so a test that runs git in a throwaway repository cannot write to this one.

## Line endings

- `.gitattributes` checks out `*.sh` and `.githooks/*` with LF, because Bash fails on CRLF scripts and `core.autocrlf` would convert them on a Windows checkout.
  It also checks out the API shape fixtures in `apps/api/internal/httpapi/testdata/shapes/` with LF, because `TestResponseShapes` compares their bytes with what the API writes, and the Vale configuration, because Vale runs on Linux.
