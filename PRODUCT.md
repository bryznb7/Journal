# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Daybook journal users.** Invite-only today (a sign-up allowlist on a self-hosted production server); the journal is meant to open to the public later. They write daily entries, thoughts and wishlist items and come back to read them.
- **The owner.** One person who builds and runs Daybook. They run an AI agent company that does the engineering work and review it through the company dashboard, alone, mostly on a laptop or desktop monitor, once or twice a day. A phone check is occasional.

## Product Purpose

Daybook is a self-hosted multi-user journal: daily entries, thoughts, wishlist, dashboard, calendar, year in review, memories, search, reminders with push notifications, and export or restore of a user's own content.

The AI agent company builds and maintains Daybook. A CEO agent plans the owner's requests and launches department workflows (Engineering for fixes and features, QA for bug hunts and reviews, Security, Operations), within a token budget per cycle. It records its state in a notebook (`board.md`, `scorecard.md`, `decisions.md`) on the `company/notebook` branch. The company dashboard (`npm run dashboard`, `scripts/company-dashboard.mjs`) is the owner's read-only briefing on that work. Success for the dashboard: in one short visit the owner knows what needs their decision, whether finished work reached `main` and GitHub, what it cost, and whether the company can be trusted with more autonomy.

## Positioning

Daybook's engineering is run by an agent company whose authority is written down: only the owner merges, pushes, deploys or touches production, and no agent ever reads journal content or other personal data. The dashboard checks the company's notes against git instead of trusting them, so a held change that reached `main` surfaces as urgent.

## Operating Context

- The owner works with Claude Code (desktop app and terminal) on Windows. Every company action happens in a Claude session; the dashboard only copies `/daybook-company` instructions for the owner to paste.
- Work moves in cycles with a token cap (10m by default, or one the owner sets). Fix branches are merged into local `main`, then pushed on the owner's instruction; deploys are not tracked by the company today.
- Production is a VPS reached over SSH by the owner only. Operations checks it from outside (`scripts/ops-check.mjs`).

## Capabilities and Constraints

- The dashboard is local (bound to 127.0.0.1), read-only, and re-reads the notebook and git history on every page load. It has no database, no login and no write path.
- The notebook is written only by the CEO agent; its tables and column names are a contract the dashboard parses.
- Token figures are price-weighted token counts (input 1, cache write 1.25, cache read 0.1, output 5), not money. No dollar prices are recorded.
- Open: whether deploys will be tracked; whether the dashboard should ever trigger actions itself (today it never does).

## Brand Commitments

The owner has stated, repeatedly, how the company dashboard must feel: friendly, professional, attractive, modern; nothing exaggerated, nothing that reads as generic AI output. A mostly neutral base with several purposeful colours used in small amounts; never one hue saturating the page. Design alternatives must differ in structure, not just palette.

## Evidence on Hand

- The live notebook at `.worktrees/company-notebook/company/` (board, scorecard, decision log) and git merge history on `main` and `origin/main`.
- Per-agent workflow transcripts under `~/.claude/projects/.../subagents/workflows/wf_*` (used by `scripts/run-tokens.mjs`).
- No customers, testimonials, revenue or benchmarks exist for Daybook or the company; none may be invented.

## Product Principles

1. The owner decides; the company proposes. Anything only the owner may do is presented as a decision, never done for them.
2. Verify, don't trust. Show what git and the notebook prove, and say plainly what is not tracked.
3. Personal data stays private. Company tooling never shows journal content or personal data.
4. Respect the owner's time. A visit answers "does anything need me?" first; detail is there for when it is wanted.
5. Earn autonomy with evidence. Reverts, overrules, first-pass rate and cost per fix are how trust is judged.

## Accessibility & Inclusion

WCAG 2.2 AA for text contrast, keyboard use and screen-reader names on owner and user surfaces; reduced motion is respected.
