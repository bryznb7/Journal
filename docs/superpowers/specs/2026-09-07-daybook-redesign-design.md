# Daybook Full Redesign Design

Status: Approved direction, pending written-spec review
Date: 2026-09-07
Branch: feature/daybook-redesign

## Goal

Redesign the existing private, offline Daybook application around the supplied Journal, Thoughts, Wishlist, and Settings mockups while preserving all existing data and behavior. Add wishlist categories, explicit progress, dropped status, dashboard summaries, cross-section search, and persisted appearance preferences.

The application remains a single-user local Node.js application backed by SQLite. It gains no frontend framework, cloud service, account system, or new runtime dependency.

## Existing system

The current implementation has three focused runtime files:

- journal-db.js owns schema creation, validation, prepared statements, backup/restore, and domain calculations.
- server.js serves the static SPA and maps the local JSON HTTP API.
- public/app.js renders hash-routed screens and owns autosave and client interactions.
- public/index.html is the shared shell, and public/styles.css owns the complete visual system.
- test/journal.test.js verifies the database, HTTP interface, autosave, and backup behavior with temporary SQLite databases.

The redesign extends these boundaries instead of introducing components, repositories, build tooling, or a CSS framework.

## Product design

### Shared shell

Desktop uses a persistent left sidebar containing the Daybook brand, Journal, Thoughts, Wishlist, and Settings links, a short quote, and the existing Bryan identity label. The content area has a compact topbar with a global search control, current date, and appearance-aware account mark.

At narrow widths the sidebar becomes a native disclosure drawer controlled by the existing menu button. The skip link, semantic navigation, keyboard focus order, 44-pixel targets, live save status, reduced-motion behavior, and hash routes remain intact.

Global search opens an accessible result panel after a non-empty query. Results are grouped as Journal, Thoughts, and Wishlist. Selecting a journal result opens that date, a thought opens its editor, and a wishlist result opens Wishlist and identifies the matching item. Search is literal and case-insensitive. Empty queries make no request.

### Journal dashboard

Journal remains the default writing view and preserves date navigation, calendar, streak, textarea autosave, session draft recovery, word count, and status feedback.

The redesigned view contains:

- A welcome banner for the selected day.
- A left column with calendar, writing streak, and current-month statistics.
- The journal editor as the primary central surface.
- A supporting column with quick actions, recent thoughts, and wishlist progress.

Quick actions navigate to a new thought, new wishlist item, or today's journal. Recent thoughts show the latest three records. Wishlist progress shows counts and aggregate progress; it does not create a second editing flow.

Monthly statistics are derived from current data: days written, total words, and completion percentage for elapsed days in the selected month. No analytics history is stored.

### Thoughts

The Thoughts screen preserves thought CRUD, autosave, type management, literal text search, and type filtering. The list becomes a responsive card/list presentation with title, excerpt, type badge, update date, and edit/delete actions. The existing focused editor remains a separate hash route and receives the new visual language.

### Wishlist

Wishlist uses one unified list with All, Active, Completed, and Dropped filters. Upcoming and overdue remain visible labels within Active because they are date-derived states, not mutually exclusive persisted workflows.

Each item gains:

- category: trimmed text, maximum 50 characters, default Uncategorized;
- progress: integer from 0 through 100, default 0;
- droppedAt: nullable canonical UTC timestamp.

Completion and dropped state are mutually exclusive. Setting progress to 100 does not automatically complete an item; completion stays an explicit user action. Completing sets completedAt, clears droppedAt, and sets progress to 100. Reopening clears completedAt and retains the current progress. Dropping sets droppedAt and clears completedAt. Restoring a dropped item clears droppedAt.

State priority is complete, dropped, upcoming, active, overdue. Cards display category, notes, date range, progress bar and percentage, state, and edit controls. Create/edit uses native text, date, number/range, and select controls. Category suggestions may be supplied with a datalist, while arbitrary valid category text remains supported.

### Settings

Settings keeps backup/restore and thought-type management and adds Appearance.

Appearance mode is Light, Dark, or System. Accent color is selected from a fixed accessible palette. Preferences are applied immediately, persisted to SQLite, and restored on every load. System mode follows prefers-color-scheme changes without rewriting the stored choice.

The fixed palette prevents arbitrary colors from creating unreadable combinations. CSS custom properties provide semantic colors for both themes and each accent. No theme library is added.

## Data model and migration

SQLite user_version advances from 1 to 2 inside an explicit transaction.

Migration adds category TEXT NOT NULL DEFAULT 'Uncategorized', progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100), and dropped_at TEXT to wishlist_items. Existing rows therefore remain valid and unchanged apart from safe defaults.

A single-row app_settings table stores appearance_mode and accent_color with database checks and id = 1. INSERT OR IGNORE creates Light/System-compatible defaults without overwriting existing preferences.

Startup reads user_version before migration. Version 0 receives the complete current schema followed by version-2 additions. Version 1 receives only additive version-2 changes. Version 2 performs no migration. A version newer than supported stops startup with an actionable error instead of risking corruption.

Migration is tested against a real version-1 database containing existing journal entries, thoughts, types, and wishlist rows. Data and identifiers must be identical after opening, with only the documented defaults added.

## Backup compatibility

Export advances to schemaVersion 2 and includes the new wishlist fields plus one settings object. Validation remains strict.

Restore accepts:

- schemaVersion 2 with all new fields;
- schemaVersion 1 in the current exact format, upgraded in memory with Uncategorized, zero progress, no dropped timestamp, and default appearance settings.

Restore remains all-or-nothing and still writes the rolling journal-before-restore.db copy first. A version-1 import followed by export produces version 2. Existing version-1 backup files therefore remain usable.

## Local HTTP interface

Existing routes and error envelopes remain stable. Changes are:

- Wishlist create/update payloads include category, progress, completedAt, and droppedAt.
- GET /api/settings returns appearance preferences.
- PUT /api/settings validates and replaces appearance preferences.
- GET /api/dashboard?month=YYYY-MM returns month statistics, streak, three recent thoughts, and wishlist summary.
- GET /api/search?q=... returns grouped journal, thought, and wishlist matches.

Dashboard aggregation and search belong in journal-db.js as prepared SQLite queries. Search uses escaped LIKE expressions, consistent with current thought search. The personal local dataset does not justify FTS5 or pagination; each group returns at most ten results.

Request size limits, JSON content-type enforcement, prepared statements, loopback-only binding, CSP, static-path safety, and non-disclosure of storage errors remain unchanged.

## Frontend data flow

On startup, public/app.js loads settings, applies data-theme and data-accent attributes to the document, then renders the current hash route. A failed settings request falls back to System and the default green accent while showing non-blocking status feedback.

Each screen loads only the data it displays. The Journal screen requests its selected entry, month dates, and dashboard summary together. Thoughts and Wishlist preserve their current server-owned data sources. The shared search control debounces input, discards stale responses with AbortController, and uses textContent-based element construction so stored content never becomes HTML.

Route changes close the mobile sidebar and search results, update aria-current, move focus to the new page heading, and flush or protect pending autosave work using the existing mechanism.

## Visual system

The mockups' warm editorial character is implemented with the already bundled Newsreader and Plus Jakarta Sans fonts. The new CSS uses semantic tokens for page, sidebar, surface, subtle surface, text, muted text, border, accent, danger, and shadow.

Desktop content uses a sidebar plus flexible main grid; Journal uses three responsive regions, while Thoughts, Wishlist, and Settings use readable centered content widths. Cards share one border, radius, shadow, and spacing system. Mobile collapses multi-column layouts without hiding functionality or causing horizontal scroll.

Dark mode defines all semantic tokens rather than inverting colors. Focus rings, status badges, charts/progress bars, and text maintain WCAG AA contrast, and color is never the only state indicator.

## Error handling and accessibility

All new database inputs are validated at the storage boundary. Invalid categories, progress, timestamps, settings, month, or query values return the existing structured 400 response. Missing items return 404. Unexpected errors remain local-server logs plus the generic storage response.

Search uses a labeled combobox-style control with keyboard dismissal and visible focus. Progress includes readable percentage text. Filter tabs expose pressed/current state. Theme controls use radio inputs. Dialog focus and destructive confirmations reuse the current native dialog approach.

## Testing

The existing Node test file is extended rather than adding a test framework. Automated checks cover:

- opening and migrating a populated version-1 database;
- wishlist category/progress/dropped validation and state transitions;
- settings defaults, validation, update, and persistence after reopen;
- dashboard calculations and recent-item limits;
- literal grouped global search and result limits;
- schemaVersion 2 backup round-trip and schemaVersion 1 restore upgrade;
- changed and new HTTP routes, including invalid envelopes;
- existing autosave, restore rollback, security, CRUD, and data-preservation tests.

A browser smoke check covers all mockup routes at 375, 768, 1024, and 1440 pixels, keyboard navigation, global search selection, light/dark/system switching, accent choices, pending-save behavior, dialogs, and no horizontal scrolling.

## Delivery

All work stays on feature/daybook-redesign. Implementation is committed in reviewable increments, tests are run locally, and a pull request targets main. The pull request reports migration behavior, test results, manual UI checks, and screenshots. Main is not modified directly.

## Acceptance criteria

- Existing journal entries, thought types, thoughts, wishlist items, backup behavior, routes, and autosave continue working.
- A populated version-1 database upgrades once without losing or renumbering data.
- All four sections match the supplied redesign direction through a shared responsive sidebar/topbar shell.
- Wishlist categories, integer progress, explicit completion, dropped/restored state, and filters persist through restart and backup/restore.
- Journal dashboard statistics and widgets reflect current SQLite data.
- Global search finds literal case-insensitive matches across journal entries, thoughts, and wishlist items and navigates to them.
- Light, Dark, and System modes plus accent selection apply immediately and persist in SQLite.
- Automated tests pass, manual accessibility/responsive checks pass, and the pull request targets main from the feature branch.

## Deliberate limits

No frontend framework, chart library, FTS index, pagination, customizable category table, arbitrary accent picker, account management, sync, or cloud service is added. These become candidates only if the personal dataset or future product requirements demonstrate the need.
