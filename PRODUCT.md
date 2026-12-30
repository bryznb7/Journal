# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Nowment journal users.** Invite-only today (a sign-up allowlist on a self-hosted production server); the journal is meant to open to the public later. They write daily entries, thoughts and wishlist items and come back to read them.
- **The owner.** One person who builds and runs Nowment, working with Claude Code (desktop app and terminal) on Windows.

## Product Purpose

Nowment is a self-hosted multi-user journal: daily entries, thoughts, wishlist, dashboard, calendar, year in review, memories, search, reminders with push notifications, and export or restore of a user's own content.

## Operating Context

- Production is the `nowment-self` stack on the owner's Windows PC. No Linux server runs Nowment yet; the server runbook and `scripts/ops-check.mjs` are for when one does.

## Evidence on Hand

- No customers, testimonials, revenue or benchmarks exist for Nowment; none may be invented.

## Product Principles

1. The owner decides; agents propose. Anything only the owner may do is presented as a decision, never done for them.
2. Personal data stays private. Tooling never shows journal content or personal data.

## Accessibility & Inclusion

WCAG 2.2 AA for text contrast, keyboard use and screen-reader names on owner and user surfaces; reduced motion is respected.
