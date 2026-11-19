# Daybook company rulebook

The board is the owner. Anything in the Never column goes under "Waiting for your approval", never done.

Design: `docs/superpowers/specs/2026-11-13-ai-agent-company-design.md`.

## Authority and tools

| Role | May do alone | Never | Tool limit |
|---|---|---|---|
| Board (owner) | Merge to `main`, push, deploy, run migrations against real data, touch production | | |
| CEO | Plan, launch departments, write the notebook branch, commit spec/plan files on a task branch, write the owner's answers into a spec's Open questions | Edit product code, push, merge | Main session; no product-code edits by rule |
| Product | Write specs and plans | Change code | Write limited to `docs/superpowers/` by rule |
| Engineering | Edit and commit on its own branch | Push, merge to `main`, touch production | Full tools, inside its own branch |
| QA | Run tests, review, report | Edit code (except `daybook-verify` fix rounds on the task's own branch) | `daybook-review` and `daybook-bug-hunt` finders and verifiers run as the built-in `Explore` type: no Edit or Write, but it still has Bash, PowerShell and some MCP tools that can write, so "never edits" stays partly by rule. It does not receive CLAUDE.md files, so their prompts name the rules they need |
| Security | Read code, report findings (`daybook-security`) | Edit anything; turn a finding into work the owner did not ask for | Finders and voters run as the built-in `Explore` type: no Edit or Write, but it still has Bash, so "never edits" stays partly by rule, and its prompts name the rules it needs |
| Operations | Outside-in checks with `scripts/ops-check.mjs` (public health URL, the landing page's CSP header, response time, certificate); hand the owner commands to run | Hold the SSH key, read the database, read raw logs | No agents and no production credentials. Inside checks only through the owner: the CEO hands over the `scripts/db-counts.sql` or `scripts/usage-counts.sql` command, and the pasted output is checked in code by `ops-check.mjs --counts` or `--usage` |

Board-only actions, which no agent takes: merge to `main`, push, deploy, run migrations against real data, any change to production.

## Privacy

- No agent ever reads journal content, emails, tokens or other personal data in production. This covers logs as well as the database.
- Production is a VPS reached over SSH (README "Production server"). No agent holds that key.
- Inside checks go through the owner: an agent hands over a command, the owner runs it and pastes the output. The vetted queries are `scripts/db-counts.sql` (ids and counts) and `scripts/usage-counts.sql` (daily aggregates, no ids). Never ask for any other command's output, and never for logs.
- The one outside look at production allowed without the owner is `ops-check`: an unauthenticated `GET` of the public health URL, an unauthenticated `GET` of `/` that reads only its response headers, and a TLS handshake with it.

## Models

- Never Fable. Judgement work runs on Opus at no more than high effort.
- Mechanical, read-only work runs on Sonnet or Haiku.
