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
| Security | Read code, report findings | Edit anything | Read-only agent type (phase 3) |
| Operations | Outside-in checks; hand the owner commands to run | Hold the SSH key, read the database, read raw logs | Read-only; no production credentials (phase 3) |

Board-only actions, which no agent takes: merge to `main`, push, deploy, run migrations against real data, any change to production.

## Privacy

- No agent ever reads journal content, emails, tokens or other personal data in production. This covers logs as well as the database.
- Production is a VPS reached over SSH (README "Production server"). No agent holds that key.
- Inside checks go through the owner: an agent hands over a command, the owner runs it and pastes the output. The vetted query is `scripts/db-counts.sql`, which prints ids and counts only.

## Models

- Never Fable. Judgement work runs on Opus at no more than high effort.
- Mechanical, read-only work runs on Sonnet or Haiku.
