# Why Nowment is built this way

Nowment is a journal that its own server cannot read.
That one aim decides where each part sits: the browser does everything that needs the words, and the server stores what the browser has already sealed.
This page explains that arrangement with two C4 diagrams.
For the facts of each part, read the [codebase map](../CODEBASE.md), and for every kind of data and who can read it, the [personal data register](../reference/personal-data.md).

## Context

```mermaid
C4Context
  title Nowment and the things around it

  Person(writer, "Writer", "Keeps a journal")
  Person(operator, "Operator", "Runs the server, deploys and restores")

  System(nowment, "Nowment", "Self-hosted, end-to-end encrypted journal")

  System_Ext(email, "Email provider", "Delivers account mail over SMTP")
  System_Ext(turnstile, "Cloudflare Turnstile", "Bot check on account forms")
  System_Ext(push, "Push service", "The browser vendor's push delivery")
  System_Ext(monitors, "Uptime monitors", "UptimeRobot and Healthchecks.io")
  System_Ext(backupStore, "Backup store", "Holds the restic repository")

  Rel(writer, nowment, "Writes and reads", "HTTPS")
  Rel(operator, nowment, "Deploys, backs up, restores", "SSH and Docker Compose")
  Rel(nowment, email, "Sends verification, reset and email-change mail", "SMTP")
  Rel(writer, turnstile, "Loads the widget in the browser", "HTTPS")
  Rel(nowment, turnstile, "Verifies the token", "HTTPS")
  Rel(nowment, push, "Sends empty reminder pushes", "Web Push")
  Rel(push, writer, "Delivers the reminder")
  Rel(monitors, nowment, "Polls health and the home page", "HTTPS")
  Rel(nowment, monitors, "Pings after backups and checks", "HTTPS")
  Rel(nowment, backupStore, "Copies encrypted snapshots", "restic")
```

The writer and the operator are different roles, even when one person holds both.
The operator has the database and the disk, and the design assumes that this must not be enough to read a journal.

Each outside service gets only what its job needs.
The email provider sees the recipient address and a mail with a one-time link.
Cloudflare Turnstile sees the visitor's IP address and browser signals on the forms that load it.
The push service receives an empty request, so it learns that a reminder is due and nothing about the journal ([ADR 0027](../adr/0027-web-push-vapid.md)).
The uptime monitors get no personal data.
The backup store receives only restic ciphertext.
A place link opens OpenStreetMap with the position, and only when the writer chooses to open it ([ADR 0078](../adr/0078-places.md)).

## Containers

```mermaid
C4Container
  title Containers of the production stack

  Person(writer, "Writer", "Keeps a journal")

  Container_Boundary(e2e, "End-to-end encryption boundary") {
    Container(browserApp, "Browser app", "Next.js client code, Web Crypto", "Seals and opens the journal, searches and exports it")
    Container(serviceWorker, "Service worker", "public/sw.js", "Serves the offline page and shows reminders")
  }

  Container(caddy, "Caddy", "Reverse proxy", "HTTPS, security headers, routing")
  Container(nextServer, "Web server", "Next.js", "Renders pages and serves the app's code")
  Container(api, "API", "Go", "Accounts, sessions, journal storage, reminders, mail")
  ContainerDb(postgres, "Database", "PostgreSQL", "Accounts, envelopes, dates and word counts")
  ContainerDb(media, "Media volume", "nowment-media", "Encrypted photos and audio")
  Container(backupJob, "Backup job", "Bash, cron, restic", "Nightly dump, media archive and off-server copy")

  System_Ext(email, "Email provider", "SMTP")
  System_Ext(turnstile, "Cloudflare Turnstile", "Bot check")
  System_Ext(push, "Push service", "Web Push")
  System_Ext(backupStore, "Backup store", "restic repository")
  System_Ext(monitors, "Uptime monitors", "UptimeRobot and Healthchecks.io")

  Rel(writer, browserApp, "Writes and reads")
  Rel(browserApp, caddy, "Sends envelopes and plain details, loads pages", "HTTPS")
  Rel(serviceWorker, caddy, "Fetches page navigations", "HTTPS")
  Rel(browserApp, turnstile, "Loads the widget", "HTTPS")
  Rel(push, serviceWorker, "Wakes it for a reminder", "Web Push")
  Rel(caddy, nextServer, "All paths but /api", "HTTP")
  Rel(caddy, api, "/api", "HTTP")
  Rel(api, postgres, "Reads and writes", "SQL")
  Rel(api, media, "Reads and writes files")
  Rel(api, email, "Sends account mail", "SMTP")
  Rel(api, turnstile, "Verifies the token", "HTTPS")
  Rel(api, push, "Sends empty pushes", "Web Push")
  Rel(backupJob, postgres, "Dumps", "pg_dump")
  Rel(backupJob, media, "Archives through the API container", "tar")
  Rel(backupJob, backupStore, "Copies", "restic")
  Rel(backupJob, monitors, "Pings", "HTTPS")
  Rel(monitors, caddy, "Polls health and the home page", "HTTPS")
```

## Plaintext stays inside the boundary

The browser derives two keys from the password, one that signs the writer in and one that unwraps the journal key ([ADR 0076](../adr/0076-end-to-end-encryption.md)).
The password itself stays on the device, except for an account made before encryption, which sends it to the API once, when it first signs in again.
The server cannot unwrap the journal key.
The browser seals each entry, earlier version, thought, thought type name, goal text and place before it sends it.
Photos, audio and their captions and file names are sealed the same way ([ADR 0077](../adr/0077-photos-and-audio.md)).
So the journal text of an encrypted account is readable only inside the boundary, apart from old copies of writing saved before it turned on encryption (see [What the server can read](#what-the-server-can-read)).
Search, import, export and print therefore run in the browser too, because the server has no words to work on.
The service worker is inside the boundary because it is code on the writer's device, although it handles no journal data.

The boundary has limits.
An export or a printout is plain text, and it goes wherever the writer saves it.
An account that has not turned on encryption yet still has plain text on the server until its owner signs in and seals it.
The web server serves the code that does the sealing, so encryption protects stored data and does not protect against an operator who changes that code.
The account forms that run the bot check, sign-in and sign-up among them, load Cloudflare's Turnstile script into the browser app's page, so the trust that page gets extends to that script there.

## What the server can read

The server's own features need some facts, so these stay in plain text.
It reads the dates written on, word counts, and the times days, versions, thoughts and goals were created, changed or saved.
It reads which type each thought has, whether a day or thought has a place, and goal start and end dates, progress, completion and drop times.
It reads media details such as kind, size, owner and upload time.
It reads account data and settings, such as the email address, display name, birth date, reminder time, push endpoints and the two-factor secret.
The server holds the journal content of an encrypted account only as ciphertext, in the database, on the media volume and in new backups.
The exception is writing saved before the account turned on encryption, which can stay readable in PostgreSQL free space, the write-ahead log and older backups, restic snapshots among them, until they are reused or expire.
The [personal data register](../reference/personal-data.md) lists the rest, field by field.

Because every account's rows share one database, each query on user content is scoped to the signed-in account ([ADR 0015](../adr/0015-tenant-isolation.md)).

## Why Caddy is in front

Caddy is the only published port, so one place handles HTTPS, the security headers and the split between pages and `/api`.
It also gives the API the client address that its rate limits use ([ADR 0007](../adr/0007-client-address.md)).
The API publishes no port, so it can trust that header.
The web server renders pages and never needs the journal, so the browser sends content straight to the API through Caddy.

## Writing offline

The service worker caches only a static offline page with its scripts, fonts and icon, never app code or API responses ([ADR 0036](../adr/0036-offline-page.md)).
A cache of private data would outlive sign-out, and cached code would go stale after a deploy.
When a page cannot be reached, or an app page gives no answer within 4 seconds, the worker serves that page, and on a device that remembers the signed-in account it can take today's entry.
The text is kept as a plain-text draft in the browser, not on the server.
When the server is back, the app seals and saves it, and it never replaces saved text without the writer choosing.
An app that was already open keeps drafts the same way and retries the save ([ADR 0034](../adr/0034-autosave-drafts.md)).

## How a deploy flows

Merging the release pull request tags a version, and CI then tests that tag, builds the web and API images and publishes their digests in `release.env` ([ADR 0084](../adr/0084-releases-are-semver-images-deployed-by-digest.md)).
The operator backs up, checks out the tag, puts the digests in `deploy/.env`, pulls the images and brings the stack up.
The server builds nothing, so it runs exactly the images CI built from the tested tag and can roll back by digest.
A one-shot migration container applies the schema changes before the new API starts.
Old browser tabs keep running old code, so the API must accept the previous web build's requests, and a column or route is removed only in a later release.
The production settings are in `deploy/compose.prod.yaml` on top of `deploy/compose.yaml`.

## How a backup flows

Each night `scripts/backup-postgres.sh` dumps the database and then archives the media volume.
The order means that every photo row in the dump has its file, unless the item was deleted in between.
It copies both with restic to the backup store, and it deletes old local dumps only after that copy succeeds.
The dump file itself is not encrypted, so it holds the plain details above in readable form, next to the journal ciphertext.
The restic copy is encrypted, so the backup store can read neither.
A failed night pings the monitor, and a monthly drill restores a copy into a throwaway database and compares row counts.
The job runs from cron on the host, outside the application containers, so it still reports when the application does not.
