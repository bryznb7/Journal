# What Nowment is, and why some names say daybook

Nowment is a self-hosted multi-user journal application.

## What people do with it

Users can write daily entries, thoughts, and goals (the `wishlist` in code and routes); browse dashboard, calendar, memories, and search; choose appearance, a per-device text size and a birth date, from which Life in weeks draws their weeks; export or restore their own content; and import past writing from Day One, Journey, Markdown or text files, or a Nowment backup.
Users can also set a daily reminder: an opt-in push notification, one per account, sent when the day has no entry yet.
Users can add photos and audio clips to a day or a thought, up to 1 GiB per account, and download them all as a zip.
Users can also give a day or a thought one place: a typed name, a position the browser finds once on request, or both, with a link to OpenStreetMap and no map or geocoder in the app.

## What the server can read

The journal is end-to-end encrypted: the browser seals every entry, version, thought, thought type, goal text and place with a journal key that only the password or the recovery key unlocks, so the server stores and backs up only envelopes, and search runs in the browser.
Photos and audio are sealed with the same key, kept as files on the `nowment-media` volume with one database row each, and backed up as ciphertext.
[Why Nowment is built this way](architecture.md) draws where that boundary runs.

## Why some old names still work

The product name is Nowment (`PRODUCT_NAME` in `apps/web/lib/brand.ts`), and internal names follow it.
Browsers that were open before the names changed still hold the old ones, so Nowment accepts them for a transition window of 90 days after the production deploy:

- the `daybook_session` cookie: the API swaps it for `nowment_session`, so nobody signs in again;
- the `X-Daybook-*` request headers: the API reads them, so a tab from before the update keeps saving;
- the `daybook:*` storage keys: the first script of every page moves them, so no unsent draft is lost;
- the `daybook-keys` IndexedDB database: the web app copies it, so the journal stays unlocked;
- the `daybook-` service worker caches: the new worker deletes them.

A tab from before the update can stay open beside a new one, and signing out in it clears only the old names.
That is why the old `daybook:offline-user` value stays when it is copied: once it is gone, the next page to load knows the person signed out there, and clears their drafts, key and journal copy under the new names too.

The owner's settings files get the same window: a line that still says `DAYBOOK_*` works when its `NOWMENT_*` line is missing or blank ([Old names](../reference/settings.md#old-names)).
New images are published as `nowment-api` and `nowment-web`.

Only a few places know an old name, so ending the window is a deletion: `apps/api/internal/oldnames/`, `apps/web/lib/old-names.ts` with its copy in `apps/web/public/offline-theme.js`, the cache cleanup in `apps/web/public/sw.js`, the database function `count_storage_bytes`, the fallbacks in the Compose files of `deploy/`, those in `scripts/backup-postgres.sh`, `scripts/backup-postgres.ps1` and `scripts/ops-alert.sh`, the check against the previous release (`scripts/n1.mjs` and `scripts/n1-compat.sh`), the checks for the old stack in `start.cmd` and `scripts/e2e-ci.sh`, and the data move, `scripts/move-to-nowment.ps1`.
`test/old-names.json` lists every place that may still say an old name, with the reason and whether it ends with the window, and `npm test` fails on any other.

The stack on the owner's PC, its volumes, its database and the database user are named after Nowment too, and [the data move](../how-to/move-the-pc-to-the-nowment-names.md) carries the journal over once.
The encryption labels keep a name older than both, `dearo`, because changing one makes every journal unreadable.
[ADR 0098](../adr/0098-internal-names-are-nowment.md) records the decision.
