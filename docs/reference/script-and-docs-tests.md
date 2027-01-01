# Script and docs tests

Use this page to look up what the tests under `test/` cover, and how the docs and comments are checked.

## Scripts

- Root tests cover `scripts/ops-check.mjs` (`test/ops-check.test.js`, against a local HTTPS server with the test-only self-signed localhost certificate in `test/fixtures/ops-check/`, which the command-line run trusts through `NODE_EXTRA_CA_CERTS`, including the landing page's nonce CSP cases), `scripts/ops-alert.sh` (`test/ops-alert.test.js`, with Git Bash on Windows, against a stub `docker` and `openssl` on the `PATH`), `scripts/backup-postgres.sh` (`test/backup-postgres.test.js`, the same way, with stub `docker`, `restic`, `curl` and `df`: the `OK` line, the `media.tar` copy in the restic backup and the prune of a good run, the `FAILED` line, `/fail` ping and kept aged dump when the config or the restic copy fails, and `FAILED media` with no partial file, no restic copy and the aged dump kept when the media copy fails), `scripts/backup-postgres.ps1` (`test/backup-postgres-windows.test.js`, with Windows PowerShell on Windows and `pwsh` elsewhere, against stub `docker` and `restic`: the media copy, the checks before any deletion, the server job's retention numbers, older files left alone, leftovers of a killed run, missing photos, `-Setup`, overlapping runs, the choice between the `nowment-self` and `daybook-self` projects, and the ping), `scripts/load-test.mjs` (`test/load-test.test.js`, against a fake API), the Play listing images in `store/google-play/` and `scripts/store-assets.mjs` (`test/store-assets.test.js`: file names, PNG sizes, and that the script answers every `/api` request itself), and the web checks.
- `test/move-to-nowment.test.js` covers `scripts/move-to-nowment.ps1` the same way, against a stub `docker` that keeps a list of containers and volumes: the order of the steps, each refusal, a failure at each step and what is left after it, the rollback, and that nothing Docker prints reaches the output.
- `test/start.test.js` covers when `start.cmd` refuses and names the data move; it runs on Windows only.
- These two and `test/backup-postgres-windows.test.js` run one after another, after the other root tests, because their processes would disturb the request spacing that the load test checks.
- `test/linux.mjs` runs `test/backup-postgres.test.js`, `test/ci-plan.test.js`, `test/coverage.test.js`, `test/n1.test.js` and `test/ops-alert.test.js`: in a Linux container on Windows, and directly anywhere else, without Docker or with `NOWMENT_TEST_NATIVE=1` ([ADR 0103](../adr/0103-bash-tests-run-in-linux-on-windows.md)).
  `test/linux.test.js` covers that choice and the mounts a worktree needs, and fails when a root test file is run twice or not at all.
- `test/coverage.test.js` covers `scripts/coverage.mjs` in throwaway repositories.
- `test/n1.test.js` covers `scripts/n1.mjs` with a fake `gh` and a throwaway repository, reading a `release.env` with the old or the new names, the N-1 job in `ci.yml`, and, with a stub `docker` on the `PATH`, the `release.env` checks in `scripts/e2e-ci.sh` and that it starts beside a running `nowment-self` on its own project and signs up one account for each worker.
- `test/ci-plan.test.js` covers `scripts/ci-plan.mjs` the same way: which changes and events skip `e2e` and N-1, which records of an earlier pass count, what the N-1 key covers, and the verdict of the `result` job.
  It also checks the wiring in `ci.yml`, and fails when something that `e2e` or N-1 runs names a path on the skip list.
- `test/old-names.test.js` fails when a file git tracks says one of the two older product names, in its content or its path and in any letter case, where `test/old-names.json` does not allow that name.
  Each entry of the list gives a reason, `endsWithWindow` (`true` for what goes when the transition window of [ADR 0098](../adr/0098-internal-names-are-nowment.md) ends) and the names each place may say: an exact name, or a name between two `*`, which allows every form of it, in paths too; an entry that matches nothing fails too.
- `test/sdlc-labels.test.js` pins the 27 labels in `scripts/sdlc-labels.mjs`, their colours and description lengths, and the `gh label create --force` arguments.
- `test/sdlc-measures.test.js` covers the error budget, the DORA definitions, the `none yet` report and the usage errors of `scripts/sdlc-measures.mjs`.
- `test/flags.test.js` covers `scripts/flags.mjs` (a registry entry's name, date, issue and `on`, and a flag older than 60 days), checks the committed `apps/web/lib/flags.json`, and checks that `scripts/e2e-ci.sh` and `deploy/compose.yaml` pass `NOWMENT_FLAGS`.

## Skills

- `test/skills.test.js` checks every skill under `.claude/skills/`: frontmatter whose `name` matches the folder and a description, relative links that resolve, and every file under a `.claude/skills/<skill>/references/` folder linked from its `SKILL.md`; for `sdlc` it also checks `disable-model-invocation: true`, that the small and bug paths and `ticket.md` commit before they review (the code review and the security scan read committed changes only), that every `stage:` and `size:` label it names exists in `scripts/sdlc-labels.mjs`, and that it names every size.
  It also checks that every size has a built path, that preflight's table names every `mattpocock-skills:` skill the `sdlc` files use, that the large path gates its requirements, spec and tickets, orders migration tickets and hands tickets out through `orchestration`, that the privacy questions are asked at sizing and the spec and the release check names `privacy-impact`, the incident path's steps and gate and the release stage's skip of `size:incident` issues, that the deps path reads changelogs as data and never merges, and that `bug-hunt` and `docs-drift` stay model-invoked and keep their verifiers, the `unverified` verdict, the privacy, outside-text and Fable rules and the owner's yes.
- For the verify stage it checks that the change is staged before the first check, that `verify.md` and the verification gate in `AGENTS.md` name the same commands for each tier, and that `n-1 compatibility` is left to CI for every path in `n1Inputs` of `scripts/ci-plan.mjs`.
- For the improve path it checks only that `improve.md` names the three sweeps and links `sizing.md`, has a gate, and keeps the privacy, outside-text and Fable rules.

## Docs

- `test/docs-paths.test.js` checks that every relative link in `README.md`, `AGENTS.md`, `CODING_STANDARDS.md`, `SECURITY.md` and `docs/` (except `docs/superpowers/`) resolves to a file git tracks, anchors included, with `scripts/docs-check.mjs`.
- It also checks the paths named in `docs/CODEBASE.md`, the pages under `docs/tutorials/`, `docs/how-to/`, `docs/reference/` and `docs/explanation/`, and what agents read first: `README.md`, `AGENTS.md`, `CODING_STANDARDS.md`, `SECURITY.md`, `PRODUCT.md`, `docs/agents/` and `.claude/skills/`.
  A path is each backticked token outside a fenced block that contains a `/`, does not start with one, and holds only letters, digits, `_`, `.`, `@`, `-`, `/`, parentheses and square brackets, after a trailing `:line` is dropped.
  It skips packages that start with `@` or `next/`, media types, `linux/` platforms, `.com`, `.co` and `.io` hosts, `origin/` and `bryznb7/` git refs, and tokens that hold `vX.Y.Z`, `YYYY` or `...`.
- Each remaining path must be tracked by git under the repository root, `apps/web/`, `apps/api/` or `apps/api/db/`, except the run-time paths `deploy/.env`, `data/`, `apps/web/.auth/` and `apps/web/test-results/`.
- An ignored or not yet added file on disk does not count, so the check gives the same answer locally as on a clean CI checkout.
- A third check fails when a maintained doc or a skill names a section that moved out of the README into `docs/how-to/` or `docs/reference/`.
- `apps/web/test/docs.test.ts` checks that `docs/CODEBASE.md` and the pages under `docs/tutorials/`, `docs/how-to/`, `docs/reference/` and `docs/explanation/` keep one sentence per line, and that the facts moved out of the README are in the how-to and reference pages.
  It checks that each of those folders has a `README.md` that links every page in it.
  It also fails when a page is under no area of `docs/reference/code-areas.md`, because `docs-drift` would then never check it.
  It also checks that `SECURITY.md` names `/.well-known/security.txt`, the 7 days and the supported versions, links the breach plan and holds no email address.
- `apps/web/test/markdown-lint.test.ts` lints the tracked maintained Markdown (`README.md`, `AGENTS.md`, `CODING_STANDARDS.md`, `SECURITY.md` and `docs/` except `docs/superpowers/`) with `.markdownlint.json`, which turns off only MD013 (line length), and ignores inline disable comments.
- `apps/web/test/openapi.test.ts` reads every `Handle` and `HandleFunc` registration in the non-test Go files of `apps/api/internal/auth` and `apps/api/internal/httpapi` and checks that `docs/reference/openapi.yaml` lists the same methods and paths, each public or behind a session as the code registers it (ADR 0095).
  It reads a call split over several lines, and skips the catch-alls `/` and `/api/`.
  A route is public when its handler is wrapped in `s.public(...)`, or is a function literal on the `public` mux; it needs a session when its handler is wrapped in `s.Middleware(...)`, goes through `authenticated`, or is registered on the `protected` mux or the `mux` of a `register...Routes` function in `apps/api/internal/httpapi`.
  Any other registration fails the test: a pattern that is not one `"METHOD /path"` literal, or a handler whose access the reader cannot tell.
  It also checks that the document is OpenAPI 3.1 with a session default, that every operation has a unique `operationId` of letters and digits starting lower case, a summary and answers, that path parameters match the path, and that every `$ref` resolves; it does not check bodies.
- `test/architecture.test.js` checks that `docs/explanation/architecture.md` holds a C4 context diagram with the outside parties and a container diagram whose encryption boundary holds only the browser app and the service worker; it does not render the Mermaid.

## Comments

- `test/comments.test.js` runs first and enforces ADR 0001: code carries no comments.
- `test/comments.test.js` calls `scripts/comments.mjs`, which finds the comments in every tracked or untracked-but-not-ignored code file (Go, TypeScript and JavaScript through the TypeScript parser, SQL, shell, YAML including `run:` blocks, CSS, Dockerfiles, the Caddyfile, PowerShell, `.cmd`, HTML and the ignore files), skipping generated Go and tool directives.
  That test fails when a file holds more comments than `scripts/comments-baseline.json` allows, a file with no entry allowing none, and when an entry is higher than what is left.
- `node scripts/comments.mjs list [paths]` prints them, `stats` totals them, and `update` lowers the baseline to what is left and never raises it; `/delete-comment` clears them.
