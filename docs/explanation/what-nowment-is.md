# What Nowment is, and why some names say daybook

Nowment is a self-hosted multi-user journal application.

## What people do with it

Users can write daily entries, thoughts, and goals (the `wishlist` in code and routes); browse dashboard, calendar, memories, and search; choose appearance, a per-device text size and a birth date, from which Life in weeks draws their weeks; export or restore their own content; and import past writing from Day One, Journey, Markdown or text files, or a Nowment backup.
Users can also set a daily reminder: an opt-in push notification, one per account, sent when the day has no entry yet.
Users can add photos and audio clips to a day or a thought, up to 1 GiB per account, and download them all as a zip.
Users can also give a day or a thought one place: a typed name, a position the browser finds once on request, or both, with a link to OpenStreetMap and no map or geocoder in the app.

## What the server can read

The journal is end-to-end encrypted: the browser seals every entry, version, thought, thought type, goal text and place with a journal key that only the password or the recovery key unlocks, so the server stores and backs up only envelopes, and search runs in the browser.
Photos and audio are sealed with the same key, kept as files on the `daybook-media` volume with one database row each, and backed up as ciphertext.
[Why Nowment is built this way](architecture.md) draws where that boundary runs.

## Why internal names keep daybook

The product name is Nowment (`PRODUCT_NAME` in `apps/web/lib/brand.ts`), but internal names keep `daybook` on purpose.
Four of them live in people's browsers, where a new name would lose something:

- the `daybook_session` cookie: renaming it signs every user out;
- the `daybook:*` `localStorage` keys: renaming them drops unsent drafts;
- the `daybook-` service worker cache prefix: renaming it strands old caches;
- the `daybook-keys` IndexedDB database: renaming it locks every device until the password is typed again.

The Compose project and containers and `useDaybook`/`DaybookContext` keep the name too.
[ADR 0081](../adr/0081-product-name-is-display-text.md) records the decision.

The settings and the images have moved to the new name: they are called `NOWMENT_*`, `nowment-api` and `nowment-web`.
[ADR 0098](../adr/0098-internal-names-are-nowment.md) says how every other name follows and how long the old ones are accepted.
