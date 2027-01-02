# 0058. Root script tests run the real CLI asynchronously against in-process fake servers

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Amended: 2027-01-01, the load test checks each registration against the run's schedule instead of the gap to the one before it.

## Context

`test/ops-check.test.js` and `test/load-test.test.js` run `scripts/ops-check.mjs` and `scripts/load-test.mjs` as child processes against `node:https` and `node:http` servers started inside the test process.
`spawnSync` blocks the test process's event loop, so a server in that process could not answer while the CLI runs.
`scripts/load-test.mjs` paces registrations on an absolute schedule from the run's start, so when one request is slow on a busy machine, the gap to the next one shrinks, by any amount.
A check that each gap was at least 300 ms failed two CI runs in December 2026 for that reason alone.

## Decision

A CLI run that talks to an in-process server is spawned asynchronously (`cli` in `test/ops-check.test.js`, `run` in `test/load-test.test.js`); `spawnSync` is used only for runs that reach no server, such as bad usage or `--counts` and `--usage` on a file.
`cli` passes the test certificate to the child process through Node's own `NODE_EXTRA_CA_CERTS`, which adds it to the trusted roots for that run; `scripts/ops-check.mjs` reads no certificate setting of its own.
The load test runs at `--rate 120`, 500 ms between registrations, and asserts that no registration arrives before its turn: the one at index `i` comes at least `i * 500` ms after the test started the run.
A slow machine only makes a request later, so it cannot fail the check, while a burst or a doubled rate sends the second request too early.
The runs that do not check latency pass `--p95-ms 10000`, so a slow machine does not fail them on the default limit either.

## Consequences

Switching `cli` or `run` to `spawnSync` hangs the test until the CLI's own deadline.
A certificate switch inside `scripts/ops-check.mjs`, as it once had, would let a stray variable in the owner's shell replace the trusted roots of the production check; Node's own variable only adds to them.
A rate that is too low passes the check, as it did before.
No root test depends on a quiet machine, so `npm run test:windows` runs its three files side by side.

## Code

- `test/ops-check.test.js`: `serve`, `cli`
- `test/load-test.test.js`: `serve`, `run`, `load`, the register schedule assertion
