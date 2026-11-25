# Google Play Prerequisites Design

## Goal and boundary

**Problem:** stage 2 of the public launch roadmap packages Dearo for Google Play as a Trusted Web Activity. The roadmap lists what the store needs from the web app (`docs/superpowers/specs/2026-11-17-public-launch-roadmap-design.md`, Stage 2): a Digital Asset Links file, listing images, and a web page for account deletion. None existed.

**In scope:** everything the repository can provide before the owner opens Play Console.
**Out of scope (owner steps, listed in the README "Google Play" section):** the developer account, Bubblewrap, the signing key, the Play Console forms, reviewers' demo account, testers.

## Design

- **Asset links.** `GET /.well-known/assetlinks.json` (an App Router route handler) answers one `delegate_permission/common.handle_all_urls` statement built from `DAYBOOK_ANDROID_PACKAGE` and `DAYBOOK_ANDROID_CERT_SHA256`, read per request; 404 while either is unset or invalid, so a wrong link is never published. Both go to the web container only, through `deploy/compose.yaml`.
- **Deletion page.** `/delete-account`, a public server page on the Help frame: the steps in the app, what is deleted at once, what backups (about 8 weeks) and logs (14 days) keep, and how to ask by email when signing in is impossible. Linked from Help's deletion answer; the footer keeps its three links.
- **Listing images.** `scripts/store-assets.mjs` runs the production build and answers every `/api` request with invented demo data, then captures five 1080x1920 phone screenshots (Home, Journal in Read view, Thoughts, Memories, Account security) and a 1024x500 feature graphic into `store/google-play/`. No database or real account is involved.
- **Runbook.** README "Google Play": the owner's steps in order, and data-safety answers derived from what the code does.

Capturing the screenshots showed two phone-width flaws in the Account cards added in steps 1 and 2 (inconsistent inset, two-factor buttons overflowing), and Markdown headings in the UI font; all three are fixed here.

## Acceptance

1. `assetlinks.json` matches Google's format with valid settings and is 404 otherwise.
2. `/delete-account` names the app, gives the steps, and states what is deleted and kept, with numbers pinned to the backup job.
3. The images exist at Play's sizes.
4. `bash scripts/ci.sh` passes.

## Decisions (Claude's call, owner can override)

- Up to five fingerprints, so the upload key can be listed beside the app signing key.
- The feature graphic uses the tagline from the roadmap, "Dear diary, just for you."
