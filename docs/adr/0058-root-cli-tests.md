# 0058. Root script tests run the real CLI asynchronously against in-process fake servers

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

`test/ops-check.test.js` and `test/load-test.test.js` run `scripts/ops-check.mjs` and `scripts/load-test.mjs` as child processes against `node:https` and `node:http` servers started inside the test process.
`spawnSync` blocks the test process's event loop, so a server in that process could not answer while the CLI runs.
`scripts/load-test.mjs` paces registrations on an absolute schedule from the run's start, so when the first request, a cold one, is slow on a busy machine, the gap to the next one shrinks.

## Decision

A CLI run that talks to an in-process server is spawned asynchronously (`cli` in `test/ops-check.test.js`, `run` in `test/load-test.test.js`); `spawnSync` is used only for runs that reach no server, such as bad usage or `--counts` and `--usage` on a file.
`cli` passes the test certificate to the child process through Node's own `NODE_EXTRA_CA_CERTS`, which adds it to the trusted roots for that run; `scripts/ops-check.mjs` reads no certificate setting of its own.
The load test runs at `--rate 120`, 500 ms between registrations, and asserts that each measured gap is at least 300 ms: enough slack for a cold first request, still strict enough to rule out a burst or a doubled rate.

## Consequences

Switching `cli` or `run` to `spawnSync` hangs the test until the CLI's own deadline.
A certificate switch inside `scripts/ops-check.mjs`, as it once had, would let a stray variable in the owner's shell replace the trusted roots of the production check; Node's own variable only adds to them.
Raising the gap threshold to the nominal 500 ms makes the load-test test flaky on a busy machine; lowering it far below 300 ms stops it catching a doubled rate.

## Code

- `test/ops-check.test.js`: `serve`, `cli`
- `test/load-test.test.js`: `serve`, `run`, `load`, the register gap assertion
