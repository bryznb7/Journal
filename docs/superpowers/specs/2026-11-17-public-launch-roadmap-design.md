# Public Launch Roadmap Design

Daybook goes from "runs on the owner's PC" to a free app anyone in the world can use on the web, Google Play and the Apple App Store. This is a roadmap of four stages run in order. Each stage gets its own spec and plan (through `daybook-spec`, then `daybook-feature` / `daybook-bugfix` via the agent company) when it starts; this document fixes the order, the scope boundaries and the decisions already made. It builds on, and does not replace, `2026-11-06-private-production-launch-design.md`.

## Intent

- **Why:** the owner wants Daybook to be a real public product, not a private tool.
- **For whom:** anyone, worldwide. Expected 100-1000 users in the first months, arriving from the owner's social media posts.
- **Money:** free on all three platforms. A paid premium tier is a separate future feature, designed only after all three launches are done.

## Goals

1. Daybook runs on a public HTTPS domain, on a server the owner controls, with nightly off-server backups.
2. Anyone can sign up, verify their email and use every feature, without the owner's involvement.
3. Daybook is listed on Google Play.
4. Daybook is listed on the Apple App Store and passes review.

## Non-goals

- Paid premium, billing, in-app purchases (later feature).
- Translations; English only at launch.
- Multi-server, autoscaling, managed Postgres, CDN (one server is enough for 1000 users).
- Social features, sharing entries, public profiles.
- A fully native rewrite of the app.

## Anti-goals (failure even if it "works")

- Any user can read, or take over, another user's journal. A journal is private writing; one leak ends the product.
- Sign-up or reset emails land in spam, so new users cannot get in.
- A social-media spike or bot wave takes the site down or fills the database with junk accounts.
- Losing user data with no restorable backup.
- An app store rejection that blocks the stages before it (why Apple goes last).

## Constraints

- The owner works on Windows. iOS builds need macOS, so stage 3 uses a cloud Mac build service.
- Store fees: Google Play $25 one-time; Apple Developer $99/year.
- One API instance; the auth rate limiter is process-local (`apps/api/internal/auth`), which is fine on one server.
- Agents never touch production, push, deploy or handle owner credentials; owner-only steps stay owner-only (company rulebook).
- `docs/CODEBASE.md` must be updated with every stage that changes documented facts.

## Approaches considered

- **A. Web first, then Google Play, then Apple (chosen by the owner).** Real users within weeks; each stage de-risks the next; Apple's review, the riskiest step, can't hold up the rest.
- **B. Both stores at once with one Capacitor shell.** One native codebase and native push everywhere, but nothing launches until the iOS work passes review.
- **C. Web only with "Add to home screen" instructions.** Cheapest, but drops the owner's store goal; rejected.

## The stages

### Before stage 0 - Product name: Dearo (decided by the owner)

An established journal app named "Daybook" (Daybook Labs Inc., daybook.app) already sells on both Google Play and the App Store, with tens of thousands of reviews. Launching under the same name risks store rejection or removal and a trademark complaint, and it makes Daybook hard to find. The public name is **Dearo**.

- **Why Dearo:** it echoes "Dear diary", is short (5 letters, said "DEER-oh"), is spelled as it sounds so people who hear it in a social post can type it, and returned no app on either store when checked (2026-11-17), so a store search for it shows only this app.
- **Domains:** `dearo.app` is the main address. `dearo.com` is taken, so `dearojournal.com` (or `getdearo.com`) redirects to it. All three were free on 2026-11-17.
- **Store title:** "Dearo: Private Journal" (22 characters, under both stores' 30-character limit). Tagline: "Dear diary, just for you."
- **Owner checks before buying:** a trademark search for "Dearo" in the WIPO Global Brand Database (class 9), the social handles the owner will use, and no bad meaning in other major languages. If any check fails, the name is reopened.
- **Code change (stage 1):** the rename touches `PRODUCT_NAME` (`apps/web/lib/brand`), the web manifest, icons and the legal pages. Internal names (repo, Compose project, `daybook-*` workflows, `DAYBOOK_*` env vars, Go packages) stay, since users never see them.

### Stage 0 - Private server launch (mostly owner work)

Already designed in `2026-11-06-private-production-launch-design.md`; its code (T1-T4: `deploy/compose.prod.yaml`, `DAYBOOK_SIGNUP_ALLOWLIST`, `scripts/backup-postgres.sh`, README runbook) is built. Remaining are the owner tasks O1-O7: VPS, domain and DNS, SMTP, hardening, restic and monitors, drills, data migration.

Decided here:
- Server size: 2 vCPU / 4 GB RAM (raised from the 2 GB minimum in the private spec, for build headroom and traffic spikes). Owner's call on provider and region.
- Run it privately (invite-only, owner plus a few people) for about a week before stage 1 opens it.
- SMTP for stage 0 should already be the transactional provider chosen for stage 1, so the email setup (SPF, DKIM, DMARC) is done once.

### Stage 1 - Public web launch

Turn the invite-only server into an open one.

Plans: stage 1 is split into plans 1a-1e. 1a (`docs/superpowers/plans/2026-11-17-stage-1a-safe-open-signup.md`) covers items 1, 2, 8 and the unverified-account cleanup from item 3, and lists what 1b-1e cover. 1b (`docs/superpowers/plans/2026-11-17-stage-1b-bot-check-and-email.md`) covers the bot check from item 3, item 4, the Budget section's daily-send alert, and the bot-check test mode item 14 needs. 1c (`docs/superpowers/plans/2026-11-17-stage-1c-dearo-legal-help-first-run.md`, spec `docs/superpowers/specs/2026-11-17-stage-1c-dearo-legal-help-first-run-design.md`) covers the Dearo rename, item 5 (legal text drafts for the lawyer, with the processors 1b added), the first-run part of item 15, the feedback link from item 16, and items 18 and 19. 1d (`docs/superpowers/plans/2026-11-18-stage-1d-operations.md`, spec `docs/superpowers/specs/2026-11-18-stage-1d-operations-design.md`) covers items 6, 11, 12, 13 with 17, the usage numbers from item 16, and item 14. 1e (`docs/superpowers/plans/2026-11-18-stage-1e-hardening.md`, spec `docs/superpowers/specs/2026-11-18-stage-1e-hardening-design.md`) covers items 7, 9 (as an owner step), 10, 20 and 21.

Scope:
1. **Fix `auth-unverified-squatter` first (hard requirement).** Today, someone can register with an address before its owner verifies it, and the last registrant's password wins. With open sign-up that becomes an account-takeover path. The parked WIP (`fix/auth-unverified-squatter`, commit `2728ce3`) is not green and needs a redesign; start from the bug, not the branch.
2. **Open sign-up.** Allow running without `DAYBOOK_SIGNUP_ALLOWLIST` in production (or an explicit "open" setting); keep the allowlist path working for stage 0.
3. **Bot protection on sign-up** (and probably password reset), e.g. Cloudflare Turnstile verified server-side, on top of the existing per-IP rate limits. Unverified accounts that never verify are cleaned up after a time limit.
4. **Transactional email provider** (e.g. Resend or Postmark free tier) instead of personal Gmail; SPF/DKIM/DMARC set up by the owner. Check the open "`Date` / `Message-ID` headers in `mail.go`" item from the private spec against the provider's deliverability check.
5. **Legal text for a worldwide audience.** Agents draft; a lawyer reviews before stage 1 opens sign-up (owner's decision, paid one-off). Gaps found in the current `app/privacy/page.tsx` and `app/terms/page.tsx` (2026-11-17):
   - "Children: not intended for children" contradicts the 13+ decision; replace with the age rule.
   - No server country or international-transfer statement; add once stage 0 picks the region.
   - No legal basis for processing and no list of user rights (access, correction, deletion, portability, objection, complaint to a data protection authority).
   - Processors are not named: VPS host, backup storage, email provider, and Cloudflare Turnstile (new; it sees IP and browser signals, so "no third-party embeds" becomes false).
   - Backup retention is vague; state it (restic keeps 14 daily and 8 weekly snapshots, so deleted data can remain up to about 8 weeks), and state the cleanup period for never-verified accounts.
   - "HTTPS when the operator sets it up" becomes "always over HTTPS".
   - Terms lack the age rule, governing law, and notice of changes; App Store needs either Apple's standard EULA or our own.
   - Operator anonymity versus GDPR's requirement to identify the controller: the lawyer decides what identity, if any, the pages must give.
6. **Monitoring and alerts:** uptime check on the public URL, API error alerting, backup heartbeat (already in `backup-postgres.sh`), disk alerts.
7. **Clear the open review findings that matter for strangers:** the 50 MiB export limit also blocking Markdown export (`backup-export-restore-size`), and the remaining medium findings listed on the company board, triaged as fix or accept.
8. **Age gate:** the 13+ sign-up checkbox (see Minimum age).
9. **A pre-launch security sweep:** run `daybook-security` over the whole repo and `daybook-bug-hunt`, fix confirmed findings.

10. **Per-user storage limits.** A verified bot account must not be able to fill the server disk; cap what one account can store (check today's per-field and request limits first) and keep the disk alert.
11. **Content-Security-Policy header** in `deploy/Caddyfile` alongside the existing `X-Frame-Options` and `Referrer-Policy`, tested against the app (service worker, push, inline theme bootstrap).
12. **Logs without private data.** API, web and proxy logs never contain entry text and no more email addresses than needed; log retention stated (Docker json-file rotation already caps size).
13. **Release runbook.** Repeatable deploy of a new version after launch: build tagged images, run migrations, switch, roll back by tag; plus a check that the offline service worker cannot keep an old app version talking to a changed API.
14. **Load test** on the real server before the first public post, at roughly 50 sign-ups per minute plus normal reading and writing, with the bot check in a test mode.
15. **First-run experience for strangers:** landing page that explains Dearo, a guided first entry, helpful empty states, a check on iPhone Safari and Android Chrome, and a basic accessibility pass.
16. **Private usage numbers:** a daily count from the database (sign-ups, verified accounts, people who wrote that day), no trackers; plus a feedback link to the contact address.
17. **Security patching routine** in the release runbook: a monthly pass that updates Go modules, npm packages and pinned Docker images (Postgres, Caddy, migrate), runs `govulncheck` and `npm audit`, then releases through the normal runbook; urgent advisories handled the same week.
18. **Inactive account policy** stated in the privacy page (Claude's call: accounts are kept until the user deletes them; never-verified accounts are removed after the cleanup period).
19. **Help page:** "didn't get the email", "forgot password", "how to export", "how to delete my account".
20. **Nonce-based Content-Security-Policy (1e, before sign-up opens).** 1d ships an enforcing CSP that still allows `'unsafe-inline'` in `script-src`; 1e replaces it with per-request nonces and removes `'unsafe-inline'` from `script-src`.
21. **Version handshake (1e, before sign-up opens).** The web build sends its version and the API answers when it is too old, so an old tab (or an offline service worker) cannot keep talking to a changed API. Until it lands, the Deploy runbook's expand-then-contract rule (a contract step ships at least two releases and 30 days after its expand step) stands in for it.

Owner tasks in stage 1:
- **Account security:** two-factor login and stored recovery codes on the domain registrar, VPS host, email provider, GitHub and Cloudflare (and the store accounts when created); a password manager for all of them.
- **Breach plan:** one page, kept with the README runbook, covering how to contain a leak, who to tell, and the EU 72-hour notification rule.

Done when: a stranger on a phone can sign up from a social-media link, get the verification email in their inbox, write an entry, export and delete their account; monitors are green; a backup restore drill passed.

### Stage 2 - Google Play

Package the existing installable web app (manifest at `apps/web/app/manifest.ts`, service worker `apps/web/public/sw.js`) as a Trusted Web Activity (Bubblewrap / PWABuilder). Web push reminders already work on Android Chrome, so no native code is expected.

Scope: Digital Asset Links file served by the web app, store listing assets (icons exist; screenshots and feature graphic needed), Play data-safety form, content rating, privacy policy URL, the in-app account deletion (exists) plus the web deletion URL Play requires.

Note: a new **personal** Play account must run a closed test (about 12 testers for 14 days in a row) before production access; an **organization** account does not. If the owner stays personal, recruit testers from followers during stage 1 so the 14 days overlap the web launch.

Done when: the app is live on Play in all countries and works like the web app, reminders included.

### Stage 3 - Apple App Store

A thin web wrapper fails Apple's review (guideline 4.2), and iOS web push only works for home-screen web apps. So: a Capacitor shell around the web app with real native value, at least native push notifications for reminders (APNs) and native share/haptics where natural.

Scope: Capacitor iOS project; an APNs push path alongside web push in `apps/api/internal/push` (a device can be either kind); App Store privacy labels; cloud Mac builds (e.g. Codemagic or Ionic Appflow); TestFlight beta before review. Sign in with Apple is not required because Daybook offers no third-party sign-in.

Done when: the app passes review and is live worldwide.

Decided in stage 3's own spec: how the iOS app gets updates. If the shell loads the live site, web deploys reach it at once (but Apple must still see enough native value); if the web app is bundled, every update goes through Apple review. A bundled app also loads from `capacitor://localhost`, which is not the Turnstile widget's hostname (plan 1b), so sign-up, password reset and resend-verification inside the app must be checked and, if needed, loaded from the live site.

Decided later in stage 3's own spec: whether the Android app also moves from TWA to the same Capacitor shell, for one codebase and native push on both.

## Owner identity (decided by the owner)

- Stages 0-1: the web app launches anonymously under the "Dearo" name. No personal name on the site; the legal pages list only the contact email; the domain uses WHOIS privacy.
- Before stage 2: the owner decides whether to register a company. Both stores show a personal account's legal name (Apple as seller, Google Play on the developer profile), and an Apple individual account converted later may keep showing the personal name. So if anonymity is wanted, both store accounts start as organization accounts, never as individual ones.

## Privacy and encryption (decided by the owner)

"Private from other users and outsiders" is the promise; end-to-end encryption is not built. Protection at launch:
- In transit: HTTPS via Caddy with HSTS (exists).
- Disk: the VPS provider's at-rest disk encryption (owner checks when renting in stage 0).
- Backups: restic, which always encrypts (exists); the owner keeps the restic password and `deploy/.env` safe and off the server.
- Passwords hashed with Argon2id; sessions are random HttpOnly tokens (exist).
- No application-level database encryption (the key would sit on the same server).
The privacy text states plainly that entries are stored unencrypted on the server, that the operator can technically access them and does not, and how backups are protected.

## Minimum age (decided by the owner)

- Audience is teenagers to adults; minimum age 13.
- Stage 1 adds a required sign-up checkbox: "I'm 13 or older, and if I'm under the age of digital consent in my country, my parent or guardian agrees." The API rejects sign-up without it; existing accounts are not asked.
- Terms and privacy pages state the same rule; the legal review in stage 1 confirms it.
- Stores: target audience "13 and up", outside Google Play's Families program.
- A helpline ("Need to talk to someone?") link is a possible later feature, not in stage 1 (Claude's call; the owner did not ask for it at launch).

## Budget (decided by the owner)

- Running cost ceiling: $30 per month while Daybook is free (server, backup storage, domain amortised, email if upgraded). Store fees ($25 once, $99/year), any company registration and the lawyer are separate one-off owner costs.
- Email: start on the provider's free tier, alert when daily sending nears the limit, and upgrade the same day if it does ("watch and upgrade"). Stage 1 adds that alert.
- Free tiers for monitoring, Turnstile and cloud Mac builds unless they run out.

## Owner-only work across stages

Accounts and payments (VPS, domain, email provider, Google Play, Apple Developer, cloud Mac builds), DNS, credentials, the legal review, store submissions, deploys and every production step.

## What is left to the builder

The exact design of each stage, inside the scope above, in that stage's own spec. Stage specs must keep the anti-goals as acceptance checks.

## Calls made by Claude (owner can override)

- Stage 0 runs privately for about a week before stage 1.
- Server 2 vCPU / 4 GB.
- Turnstile as the bot check; Resend or Postmark as the email provider.
- The squatter fix is a launch blocker for stage 1.
- Android ships first as a TWA, not Capacitor.
- English only at launch.
- Domain, VPS provider, region and email provider are picked by the owner during stage 0; stage 1 specs read them from the live setup.
- The squatter fix is non-disruptive for existing accounts: verified accounts are untouched; the few existing unverified ones may be asked to verify again.
- Support and data requests go to the address in `DAYBOOK_CONTACT_EMAIL`, watched by the owner, handled from a manual README runbook (no admin tool at launch).
- Store review needs a pre-verified demo account on production; the owner creates it before each submission (stages 2 and 3).
