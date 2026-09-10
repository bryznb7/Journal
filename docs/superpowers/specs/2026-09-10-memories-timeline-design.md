# Memories Timeline Design

## Purpose

Daybook helps a person preserve daily journal entries and spontaneous thoughts so they remain useful later. The Memories section turns those existing records into a browsable personal history. Wishlist items remain separate because they represent future motivation rather than past experience.

## Scope

The first release adds:

- A **Memories** navigation item between Journal and Thoughts.
- A newest-first timeline containing non-empty journal entries and thoughts.
- Date groups based on the journal's calendar date or the thought's original creation time in the browser's IANA time zone.
- Links from every memory to its existing Journal or Thought page.
- Twenty items per page and a **Load older memories** button.
- Loading, failure, and empty states that match the current Daybook design.

It does not add a new content table, dependencies, Wishlist history, filters, AI, moods, tags, analytics, or On This Day. Those require separate product decisions.

## User Experience

`#/memories` renders a single-column timeline using the existing content width, typography, colors, and light/dark themes. Memories are grouped under semantic date headings.

A journal memory displays its date, a plain-text excerpt, and word count. A thought memory displays its title when present, type, creation time, and a plain-text excerpt. Journal items link to `#/journal/YYYY-MM-DD`; thought items link to `#/thoughts/:id`.

Journal memories appear before thoughts within the same day. Thoughts are ordered by immutable creation time and ID. Editing existing content never moves it to the top of Memories.

The empty state explains that saved journal entries and thoughts will appear here and links to today's Journal and New Thought. Loading older items appends them without replacing content, disables the button while pending, exposes `aria-busy`, and returns focus to the button or the first newly appended group. When no cursor remains, the button is removed.

## Data Contract

Add one authenticated endpoint:

`GET /api/memories?timeZone=<iana>&cursor=<opaque>`

`timeZone` is required, capped at 100 characters, and validated with the platform's `Intl` implementation. The first request omits `cursor`. Later requests return the same time zone; a cursor is rejected if its embedded time zone differs.

The response is:

```json
{
  "items": [
    {
      "kind": "journal",
      "date": "2026-09-10",
      "occurredOn": "2026-09-10",
      "excerpt": "...",
      "wordCount": 42
    },
    {
      "kind": "thought",
      "id": 17,
      "occurredOn": "2026-09-10",
      "createdAt": "2026-09-10T03:15:00.000Z",
      "title": "An idea",
      "typeName": "Uncategorized",
      "excerpt": "..."
    }
  ],
  "nextCursor": "opaque-or-null"
}
```

Excerpts are server-generated plain text, whitespace-normalized, and capped at 320 characters. Full entry bodies are never returned by this endpoint.

## Storage and Pagination

Add one `listMemories(userId, { cursor, timeZone })` storage method. It performs two tenant-scoped reads:

- Non-empty journal entries ordered by `date DESC`.
- Thoughts with a non-empty title or body ordered by `created_at DESC, id DESC`, joined to the user's thought types.

Each source fetches at most 21 rows. The service derives each thought's `occurredOn` using its immutable `createdAt` and the requested IANA time zone, merges the two sorted streams, and returns 20 items.

The opaque base64url cursor contains a version, the time zone, and independent journal and thought keyset positions. Independent positions avoid offset drift and allow unconsumed rows from either stream to be considered on the next page. Cursor fields are strictly validated; malformed cursors receive the existing invalid-input response. Cursor values never replace tenant filtering.

Add a database schema migration containing this index:

```sql
CREATE INDEX thoughts_user_created
ON thoughts(user_id, created_at DESC, id DESC);
```

The daily-entry primary key already supports tenant/date traversal. This migration does not change the backup format.

## Security and Privacy

The route uses the existing Clerk authentication flow. The resolved internal `userId` is mandatory for both source queries. No client-provided user identifier is accepted, and cursor manipulation cannot remove the `user_id` constraints. Memories expose only the signed-in user's excerpts and existing display metadata.

## Errors and Accessibility

- Invalid time zones or cursors return HTTP 400 through the existing error envelope.
- Authentication failures retain the current Clerk response behavior.
- Fetch failures keep already-loaded memories visible, announce an alert, and change the loading control to **Retry**.
- Date groups use sections with headings; memory cards are semantic links.
- The loading button has a minimum 44-pixel target, visible keyboard focus, disabled state, and text status in addition to visual feedback.
- Both themes and mobile widths must avoid horizontal scrolling and retain readable contrast.

## Verification

Database and HTTP tests cover:

- Journal/thought merging and deterministic order.
- Original creation ordering after edits.
- IANA time-zone grouping around midnight.
- Blank-record exclusion and excerpt limits.
- Cursor validation, stable pagination, and no duplicates.
- Cross-tenant isolation for records and cursors.
- The new thought creation index and unchanged backup schema.

UI tests cover navigation, empty state, grouped source links, Load older behavior, failure recovery, focus, and `aria-busy`. The complete existing test suite must continue to pass.
