# Local Journal Web Application Design

Status: Approved design, ready for implementation planning
Date: 2026-09-02

## Purpose

Build a private, local web application for one person on one password-protected laptop. It supports daily journaling, categorized free thoughts, and time-bounded wishlist items without accounts, cloud infrastructure, or internet access.

## Product scope

### Daily Journal

- One plain-text entry per local calendar date.
- Previous/next-day navigation and a monthly calendar.
- A writing streak based on consecutive non-empty entries. If today is non-empty, the streak ends today; otherwise it ends yesterday when yesterday is non-empty, and is zero when neither date is non-empty.
- Autosave with explicit `Saving`, `Saved locally`, and `Save failed` feedback.

### Free Thoughts

- Any number of plain-text thoughts with optional titles.
- Each thought references zero or one customizable type such as Love, Work, Family, or Personal.
- Types can be created, renamed, and deleted. Deleting a type preserves its thoughts as `Uncategorized`.
- Search title and content case-insensitively and filter by type. A simple SQLite `LIKE` search is sufficient for a personal dataset; use FTS5 only if measured search performance becomes inadequate.

### Wishlist

- Checkable items with a title, optional notes, timeframe, dates, and completion status.
- Timeframes:
  - `day`: start and end are the selected day.
  - `week`: end is six days after the selected start.
  - `year`: end is one calendar year after the selected start, minus one day.
  - `custom`: the user selects both dates.
- Display state is derived, never stored: `upcoming`, `active`, `overdue`, or `complete`.

### Settings

- Manage thought types.
- Export all data as one versioned JSON file.
- Preview and restore a JSON backup.

## Explicit non-goals

- Multiple users, accounts, authentication, synchronization, or hosting.
- Rich text, Markdown rendering, attachments, images, mood tracking, notifications, AI analysis, sharing, or collaboration.
- A desktop wrapper, mobile application, analytics, or plugin architecture.

## Architecture

The application is a local website opened from a Windows startup script. Node serves native browser files and a small JSON HTTP interface on `127.0.0.1`; SQLite stores data in one visible file.

```mermaid
flowchart LR
    UI[Paper Journal browser UI] <-->|Local JSON HTTP| Server[Node server on 127.0.0.1]
    Server <-->|Prepared SQL and transactions| DB[(data/journal.db)]
    Server --> Backup[Versioned JSON backup]
```

### Technology decisions

- Node.js using built-in HTTP, filesystem, URL, and test modules.
- `better-sqlite3` as the only runtime dependency because the installed Node 22 SQLite interface is experimental.
- Native HTML, CSS, and JavaScript modules. No frontend framework or CSS framework.
- Hash navigation: `#/journal`, `#/thoughts`, `#/wishlist`, and `#/settings`.
- Self-hosted Newsreader and Plus Jakarta Sans font files so the application remains offline.
- A stable local port, default `4317`. If occupied, startup fails with an actionable message rather than silently changing URLs.

### Module and file plan

```text
package.json
package-lock.json
server.js
journal-db.js
start.cmd
public/
  index.html
  app.js
  styles.css
  fonts/
test/
  journal.test.js
data/
  journal.db
```

- `server.js` serves static files, exposes the HTTP interface, validates request envelopes, limits body sizes, maps errors, and binds only to loopback.
- `journal-db.js` is one deep module owning the schema, prepared statements, transactions, streak calculation, wishlist state, search, export, and restore. It does not expose SQL to callers.
- `public/app.js` owns navigation, rendering, editor state, search/filter state, and autosave.
- No repository classes, dependency-injection container, per-table classes, or interchangeable database adapter. One database implementation does not justify a seam.

## Data model

All dates use local `YYYY-MM-DD` strings. Timestamps use ISO 8601 UTC strings. This prevents UTC conversion from shifting journal dates while retaining unambiguous audit times.

### `daily_entries`

| Field | Rule |
|---|---|
| `date` | Text primary key, valid local date |
| `content` | Non-null text, defaults to empty |
| `created_at` | Non-null timestamp |
| `updated_at` | Non-null timestamp |

Using `date` as the primary key enforces one entry per day.

### `thought_types`

| Field | Rule |
|---|---|
| `id` | Integer primary key |
| `name` | Non-empty text, case-insensitive unique, maximum 50 characters |

### `thoughts`

| Field | Rule |
|---|---|
| `id` | Integer primary key |
| `type_id` | Nullable reference to `thought_types`, `ON DELETE SET NULL` |
| `title` | Optional text, maximum 200 characters |
| `content` | Non-null text |
| `created_at` | Non-null timestamp |
| `updated_at` | Non-null timestamp |

When a title is empty, lists use the first non-empty content line as the display label.

### `wishlist_items`

| Field | Rule |
|---|---|
| `id` | Integer primary key |
| `title` | Non-empty text, maximum 200 characters |
| `notes` | Non-null text, defaults to empty |
| `timeframe` | `day`, `week`, `year`, or `custom` |
| `starts_on` | Valid local date |
| `ends_on` | Valid local date on or after `starts_on` |
| `completed_at` | Nullable timestamp |
| `created_at` | Non-null timestamp |
| `updated_at` | Non-null timestamp |

Derived state rules, in priority order:

1. `complete` when `completed_at` exists.
2. `upcoming` when today is before `starts_on`.
3. `active` when today is between the dates, inclusive.
4. `overdue` when today is after `ends_on`.

SQLite `user_version` records the schema version. Foreign keys are enabled on every connection.

## Local HTTP interface

All responses are JSON except static files and backup downloads.

| Method and path | Behavior |
|---|---|
| `GET /api/health` | Startup smoke check |
| `GET /api/journal/:date` | Load one day; an absent day returns an empty entry |
| `PUT /api/journal/:date` | Create or update one day |
| `GET /api/journal/month/:yyyy-mm` | Return dates containing non-empty entries |
| `GET /api/journal/streak` | Return the current streak |
| `GET /api/thoughts?q=&typeId=` | Search and filter thoughts, newest first |
| `POST /api/thoughts` | Create a thought |
| `GET /api/thoughts/:id` | Load a thought |
| `PUT /api/thoughts/:id` | Update a thought |
| `DELETE /api/thoughts/:id` | Delete a thought after UI confirmation |
| `GET /api/thought-types` | List types alphabetically |
| `POST /api/thought-types` | Create a type |
| `PUT /api/thought-types/:id` | Rename a type |
| `DELETE /api/thought-types/:id` | Delete a type without deleting thoughts |
| `GET /api/wishlist?timeframe=` | List items by timeframe and derived state |
| `POST /api/wishlist` | Create an item and derive preset dates |
| `PUT /api/wishlist/:id` | Edit or complete an item |
| `DELETE /api/wishlist/:id` | Delete an item after UI confirmation |
| `GET /api/backup` | Download versioned JSON |
| `POST /api/restore` | Validate and atomically replace data |

Errors use `{ "error": { "code": "...", "message": "..." } }`. Expected statuses are `400` for invalid input, `404` for absent records, `409` for duplicate type names, `413` for oversized requests, and `500` for storage failures.

## Autosave and data safety

1. Each editor writes its current draft to `sessionStorage` on every input.
2. After 700 ms without input, the browser sends the latest draft.
3. Only one save per document is in flight. If more input arrives, one follow-up save sends the newest value.
4. SQLite confirmation clears the matching browser draft and displays `Saved locally`.
5. Failed saves retain the draft, display an inline retry action, and warn before closing the page.

Restore behavior:

1. The browser parses the selected JSON enough to display entry counts and asks for confirmation.
2. The server independently validates the schema version, record shapes, dates, references, and uniqueness.
3. Before replacement, it creates one rolling `data/journal-before-restore.db` safety copy.
4. All replacement writes occur in one transaction. Validation or write failure leaves the current database unchanged.

The backup format contains `schemaVersion`, `exportedAt`, and arrays for all four tables. It preserves identifiers so references remain stable.

## Paper Journal experience

### Information architecture

- Journal is the default and remains writing-first.
- Thoughts uses a chronological list, search field, type filter, and focused editor.
- Wishlist uses Day, Week, Year, and Custom tabs with clear status labels.
- Settings contains only thought-type management and backup/restore.

### Visual system

- Warm paper background `#F7F3EB` and raised writing surface `#FFFDF8`.
- Ink-green text `#203029`, deep-green action `#315C4A`, muted text `#66716B`, and quiet borders `#D7D0C5`.
- Newsreader for prompts and writing; Plus Jakarta Sans for navigation and controls.
- Fine borders and restrained shadows create depth without turning the interface into cards or a dashboard.
- Friendly microcopy is concise: `Good morning, Bryan`, `Begin with one honest sentence`, and `No need to make it perfect. Just make it yours.`
- One primary action per view. SVG icons use one consistent stroke style; emoji are not interface icons.
- Hover and state transitions last 150–200 ms and never move layout. Reduced-motion preferences disable nonessential motion.

### Accessibility and responsive behavior

- Semantic navigation, headings, labels, buttons, and status regions.
- Visible `:focus-visible` indicators and logical keyboard order.
- A skip link reaches the main writing area.
- Text and controls meet WCAG AA contrast; color is never the only status signal.
- Autosave status is announced politely without interrupting typing.
- Layouts are verified at 375, 768, 1024, and 1440 px with no horizontal scrolling.
- Desktop date rails stack above content on narrow screens; touch targets are at least 44 by 44 px.

## Security and error handling

- Bind only to `127.0.0.1`; never listen on the LAN.
- Use prepared statements and enable SQLite foreign keys.
- Resolve static paths against the public directory and reject traversal.
- Accept JSON only where expected, cap ordinary request bodies at 2 MB, and cap restore uploads at 50 MB.
- Render journal text as text, not HTML. Use a restrictive self-only Content Security Policy.
- Do not expose stack traces to the browser. Log actionable errors in the local server window.
- Storage failures preserve drafts and appear next to the affected action. Restore failures explain the rejected data without mutating existing records.
- Closing the startup terminal stops the application. Startup failures show the database path, port, and corrective action.

## Verification

One `node:test` integration file uses a temporary SQLite database and verifies:

- Daily-entry uniqueness and upsert behavior.
- Streak behavior for today, yesterday, gaps, and empty entries.
- Type deletion leaves thoughts uncategorized.
- Thought search and type filtering.
- Preset wishlist dates and all four derived states.
- Backup round-trip and restore rollback on invalid data.
- HTTP health and validation responses.

The UI receives a manual pre-delivery check for keyboard navigation, save/error feedback, destructive confirmations, responsive widths, contrast, reduced motion, and offline operation. Browser automation is deferred until manual regression work becomes costly.

## Acceptance criteria

- Double-clicking `start.cmd` opens the local journal in the default browser without internet access.
- The application is unreachable from other devices on the network.
- Daily entries, thoughts, types, and wishlist items survive restart in `data/journal.db`.
- Autosave does not lose a pending draft when a request fails or the page is refreshed.
- Calendar history and streaks reflect non-empty daily entries.
- Thought search and type filtering work together.
- Deleting a thought type never deletes writing.
- Wishlist preset/custom dates and derived states follow the documented rules.
- Backup export and validated restore complete without partial replacement.
- All four screens use the approved polished Paper Journal design and work at the target widths.

## Deferred until demonstrated necessary

- SQLite FTS5 search, pagination, rich text, automatic scheduled backups, encryption, dark mode, reminders, analytics, cloud sync, and multi-user support.
