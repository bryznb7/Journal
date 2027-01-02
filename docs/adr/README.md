# Architecture decision records

Each record holds one decision about the code, why it was made, what it costs, and where it lives, named by path and symbol.
Code carries no comments (ADR 0001), so this is where the reasons are.
Read the records for an area before changing a decision there.

## Writing one

Number the next record `NNNN-kebab-title.md` and add its row below.
Use the sections Context, Decision, Consequences and Code, put each sentence on its own line, and name code by path and symbol, never by line number.
A record that no longer holds is not deleted: set its status to `Superseded by NNNN` and write the new record.
`/delete-comment` (`.claude/skills/delete-comment/`) moves a decision found in a code comment into a record.

## Index

| ADR | Area | Decision |
| --- | --- | --- |
| [0001](0001-code-carries-no-comments.md) | Repository | Code carries no comments; decisions live in ADRs and shortcuts in issues |
| [0002](0002-verify-needs-signup-password.md) | Accounts | A sign-up link verifies an account only together with the sign-up password |
| [0003](0003-session-start-rechecks-credentials.md) | Accounts | A new session is stored only while the credentials it checked are still current |
| [0004](0004-credential-change-revokes.md) | Accounts | A credential change ends every session and pending link issued before it |
| [0005](0005-sign-in-lockout.md) | Accounts | Sign-in limits slow guessing without letting strangers lock the owner out |
| [0006](0006-mail-and-signup-budgets.md) | Accounts | Mail and sign-up budgets are per address and spent only by the requests they guard |
| [0007](0007-client-address.md) | Accounts | Rate limits key on X-Real-IP only behind Caddy, and on an IPv6 client's /64 |
| [0008](0008-turnstile-verdicts.md) | Accounts | The Turnstile check blames the visitor only for visitor error codes and fails closed otherwise |
| [0009](0009-totp-codes.md) | Accounts | TOTP codes use the authenticator-app defaults, work once, and are limited per account |
| [0010](0010-recovery-codes.md) | Accounts | Recovery codes are hand-copyable, hashed, single-use and replaced as a set |
| [0011](0011-purge-unverified-and-expired.md) | Accounts | An hourly purge deletes never-verified accounts after seven days and expired sessions and links |
| [0012](0012-signed-in-devices.md) | Accounts | The signed-in devices list shows coarse labels and hourly last-seen times |
| [0013](0013-smtp-delivery.md) | Accounts | The api writes its own mail headers and counts a message as sent once DATA is accepted |
| [0014](0014-redact-email-shapes.md) | Accounts | Auth error logs redact anything shaped like an email address |
| [0015](0015-tenant-isolation.md) | API | Every product query is scoped to one user, and cross-tenant statements are named exceptions |
| [0016](0016-request-resource-bounds.md) | API | Expensive requests are bounded per account and across the server |
| [0017](0017-api-error-logging.md) | API | API logs carry codes and types, never row values or push endpoints |
| [0018](0018-local-day-time-zone.md) | API | "Today" is the user's local date in the browser's IANA zone, and only Area/City names or UTC are accepted |
| [0019](0019-blank-entry-charset.md) | API | Go and SQL agree on which entries are blank |
| [0020](0020-storage-cap.md) | API | The storage cap refuses only growth past it, and keeps undo working at the cap |
| [0021](0021-journal-version-history.md) | API | A journal save copies the text it replaces under fixed version rules |
| [0022](0022-backup-round-trip.md) | API | Every backup the API hands out can be restored |
| [0023](0023-thought-timestamps-milliseconds.md) | API | Thought timestamps are stored at millisecond precision |
| [0024](0024-search-validated-sql.md) | API | Search runs in SQL on parameters validated in Go |
| [0025](0025-year-review-row-order.md) | API | Year review and dashboard activity read date-ordered rows |
| [0026](0026-reminder-claims.md) | API | Reminders are claimed once per local reminder day before sending, and released only for a retry |
| [0027](0027-web-push-vapid.md) | API | Reminders are empty Web Push requests signed with VAPID by the standard library, sent only to known push services |
| [0028](0028-response-shape-fixtures.md) | API | Web types mirror Go response shapes by hand, checked by generated fixtures |
| [0029](0029-runtime-settings-per-request.md) | Web | Server pages read runtime settings per request |
| [0030](0030-page-csp-proxy.md) | Web | Page CSP comes from proxy.ts with a per-request nonce and no strict-dynamic |
| [0031](0031-owner-values-public-pages.md) | Web | Owner-set values on public pages are validated, rendered only as text, and legal pages fail closed |
| [0032](0032-markdown-react-only.md) | Web | Markdown is parsed in-house and rendered as React elements only |
| [0033](0033-full-page-load-at-account-boundaries.md) | Web | Account boundaries use a full page load, never client navigation |
| [0034](0034-autosave-drafts.md) | Web | Autosave keeps every draft on the device until the server confirms it, and never overwrites newer text unasked |
| [0035](0035-new-thought-post-retry.md) | Web | A new thought's POST is retried automatically only when it surely created nothing |
| [0036](0036-offline-page.md) | Web | The service worker caches only a static offline page, which can write today's entry as a draft |
| [0037](0037-browser-local-day.md) | Web | Days are the browser's local days, re-checked when the device wakes |
| [0038](0038-react-render-rules.md) | Web | Browser-only values go through useClientValue and per-load state is reset during render |
| [0039](0039-appearance-before-first-paint.md) | Web | The stored appearance is applied before first paint, and the title-bar colour tag lives outside React |
| [0040](0040-account-page-forms.md) | Web | Account page forms use plain fetch and forget what was typed when they close |
| [0041](0041-two-factor-qr.md) | Web | The two-factor setup QR code is drawn in the browser as a black-on-white SVG path |
| [0042](0042-turnstile-widget.md) | Web | The bot check loads Turnstile once per page and uses the compact widget below 300px |
| [0043](0043-install-detection.md) | Web | The install button follows what each browser offers |
| [0044](0044-keyboard-focus.md) | Web | Focus moves on purpose whenever the UI removes, disables or swaps the focused control |
| [0045](0045-colour-never-only-signal.md) | Web | Colour is never the only signal |
| [0046](0046-e2e-prove-the-named-path.md) | Web tests | An e2e test rules out every other path to the outcome it asserts |
| [0047](0047-e2e-shared-throwaway-account.md) | Web tests | E2E tests share one throwaway account per worker and leave it usable |
| [0048](0048-e2e-turnstile-test-key.md) | Web tests | The bot check e2e tests work around Cloudflare's test key and widget |
| [0049](0049-settings-write-keeps-accent-color.md) | Web tests | Every settings write still sends the legacy accentColor |
| [0050](0050-db-counts-hash-pin.md) | Web tests | The web tests pin db-counts.sql by an LF-normalised hash |
| [0051](0051-logs-carry-no-personal-data.md) | Operations | Server logs and operator output carry no personal data |
| [0052](0052-runtime-contract.md) | Workflows | Retired: Workflow scripts are self-contained and written to the Workflow runtime's contract |
| [0053](0053-commit-only-own-work.md) | Workflows | Retired: Code-changing workflows commit only verified work they can prove is their own |
| [0054](0054-no-silent-all-clear.md) | Workflows | Retired: Audit workflows report what they could not check, never a silent all-clear |
| [0055](0055-spec-review-depth.md) | Workflows | Retired: daybook-spec scales its review to difficulty and repeats a fresh gap check until one finds nothing |
| [0056](0056-ceo-eval-plain-code-grading.md) | Workflows | Retired: daybook-ceo-eval grades plans in plain code and reads authority from board-only phrasing |
| [0057](0057-root-tests-cross-platform.md) | Workflows | Root tests run on the owner's Windows checkout as well as on Linux CI |
| [0058](0058-root-cli-tests.md) | Workflows | Root script tests run the real CLI asynchronously against in-process fake servers |
| [0059](0059-database-errors-keep-sessions.md) | Accounts | A database error never ends a session in the browser |
| [0060](0060-home-overlay-tailscale-socket-directory.md) | Operations | Retired: the home overlay mounts tailscaled's runtime directory read-only, not its socket file |
| [0061](0061-feature-css-modules.md) | Web | Feature styles live in CSS modules beside their components; globals.css keeps tokens and shared primitives |
| [0062](0062-thought-delete-undo-and-flush.md) | Web | A thought delete waits behind Undo and is flushed when the page is left |
| [0063](0063-search-and-on-this-day-indexes.md) | API | Search and On this day read indexes, not every row of the account |
| [0064](0064-journal-version-previews.md) | API | Version history lists previews and fetches one full text at a time |
| [0066](0066-typed-addresses-leave-memory.md) | Accounts | Typed addresses leave server memory on a timer, and Help and /privacy quote numbers the auth tests generate |
| [0067](0067-storage-counter.md) | API | Account size is a counter kept by triggers, and every writer of an account takes its row lock first |
| [0068](0068-postgres-major-upgrades-by-hand.md) | Operations | PostgreSQL major upgrades are done by hand, never by a version-update pull request |
| [0069](0069-journal-import.md) | API | Journal import reads files in the browser and sends only dated text through one bounded route |
| [0070](0070-print-in-the-browser.md) | Web | Print and PDF are laid out by the browser from the journal-only read, and paper always takes the light tokens |
| [0071](0071-passkeys.md) | Accounts | Passkeys sign in on their own, are verified on the server with go-webauthn, and are off on an IP-address origin |
| [0072](0072-life-in-weeks.md) | Web | Life in weeks counts weeks from birthdays and reads written days as dates |
| [0073](0073-instant-shell-and-settled-regions.md) | Web | The signed-in shell paints before the account check, and data regions appear once their first load settles |
| [0074](0074-signed-in-route-params-404-in-proxy.md) | Web | Signed-in route params are checked in the proxy, so a bad one answers 404 |
| [0075](0075-accessible-names-from-visible-text.md) | Web | A control's accessible name is its visible text, with extra words visually hidden |
| [0076](0076-end-to-end-encryption.md) | Accounts | Journals are encrypted in the browser, and the server keeps only envelopes, dates and word counts |
| [0077](0077-photos-and-audio.md) | API | Photos and audio are encrypted files on a disk volume, with their own 1 GiB cap |
| [0078](0078-places.md) | API | A day or a thought can hold one encrypted place, found once on request and never looked up |
| [0079](0079-home-deploy-pulls.md) | Operations | Retired: the home server pulls its releases from a branch that only passing CI moves |
| [0080](0080-text-size-in-rem.md) | Web | App text is sized in rem so one per-device Text size scales it |
| [0081](0081-product-name-is-display-text.md) | Web | The product name is display text; internal and encryption identifiers keep their old names |
| [0082](0082-changes-go-through-sdlc.md) | Repository | Every change goes through /sdlc, built on Matt Pocock's skills, with the owner at the gates |
| [0083](0083-documentation-is-code-in-four-kinds.md) | Repository | Documentation is code, each page one Diátaxis kind, reference generated where possible |
| [0084](0084-releases-are-semver-images-deployed-by-digest.md) | Operations | Releases are SemVer tags from release-please, deployed as registry images by digest |
| [0085](0085-sdlc-plans-run-as-a-session-chain.md) | Repository | Retired: the SDLC plans left after Plan 2 run as a session chain that merges on the owner's label |
| [0086](0086-one-brand-mark.md) | Web | One brand mark, the N with a dot, drawn from the app's own tokens |
| [0087](0087-quality-checks-ratchet-against-main.md) | Repository | Quality checks run on every change and ratchet against main |
| [0088](0088-a-lost-session-sends-the-browser-to-sign-in-once.md) | Web | A lost session sends the browser to sign-in once |
| [0089](0089-settings-saves-outlive-the-page.md) | Web | Settings saves outlive the page |
| [0090](0090-wider-lifecycle-tickets-flags-and-measures.md) | Repository | The wider lifecycle runs tickets as pull requests, hides unfinished work behind runtime flags, and measures itself from GitHub |
| [0091](0091-documentation-starts-with-a-security-contact-a-register-and-the-runbook.md) | Repository | Documentation starts its move with a security contact, a data register and the runbook |
| [0092](0092-docs-pages-are-checked-against-their-source.md) | Repository | Docs pages hang under one list of code areas, and a check compares them with their source where one can |
| [0093](0093-windows-backups-use-restic-in-the-synced-folder.md) | Operations | Windows backups use restic in the synced folder, and delete only what they made |
| [0094](0094-the-pc-stack-starts-again-with-docker.md) | Operations | The PC stack starts again with Docker, and the stacks built from the base file alone do not |
| [0095](0095-the-http-api-reference-is-written-by-hand-and-checked-against-the-routes.md) | Repository | The HTTP API reference is written by hand and checked against the routes |
| [0096](0096-backed-up-settings-move-the-backup-etag.md) | API | The settings a backup holds move its ETag, through a trigger, under the account's row lock |
| [0097](0097-the-backup-etag-names-the-backup-format.md) | API | The backup ETag names the backup format, so a format change invalidates every saved copy |
| [0098](0098-internal-names-are-nowment.md) | Repository | Internal names are Nowment; old names are accepted for 90 days; encryption labels stay dearo |
| [0099](0099-the-pc-stack-moves-by-restoring-its-own-backup.md) | Operations | The PC stack moves to its new names by restoring its own backup, and the old volumes stay at most 8 days |
| [0100](0100-ci-runs-only-what-a-change-can-affect.md) | Repository | CI runs only what a change can affect, and skips a job whose inputs already passed |
| [0101](0101-one-mandate-lets-a-large-change-run-unattended.md) | Repository | One mandate, given with the ticket breakdown, lets a large change build and merge its tickets unattended; releases and real data stay the owner's |
| [0102](0102-unsent-changes-outlive-a-deleted-thought.md) | Web | Unsent changes outlive a thought deleted elsewhere, and can be saved as a new thought, copied or discarded |
| [0115](0115-the-main-pages-are-fetched-ahead.md) | Web | The tabs and day steps are fetched ahead and kept for an hour, so a tap opens them at once; a dead connection still ends on the offline page |
| [0117](0117-a-page-seen-before-shows-its-last-text.md) | Web | Home and a journal day show what they last loaded, read-only, while the server is asked again; every write empties it, and it lives in page memory only |
