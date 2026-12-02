# 0045. Colour is never the only signal

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Some readers cannot tell the accent ramp or the status tones apart, and colour alone says nothing to a screen reader.

## Decision

Calendar day marks carry labels and a shape besides their colour: on Home's last 7 days each day is labelled with its words or "not written", shows its word count or a dash, and today has a thick top edge; in the journal calendar a written day has a dot and ", journal entry" in its name, and today has an outline and ", today".
Wishlist goals state their status in words: the end column reads "Ends …", "Ended …", "Finished in …" or "Set aside at N%", and in the All tab a glyph with a visually hidden "Working on", "Done" or "Set aside" leads each row.
The year review's month calendars tint written days in two steps under a legend ("Shorter pages", "Longer pages"), and every written day is a link named by its date and word count.
Sections are told apart by icons and labels, not colour.

## Consequences

A new status, chart or marker needs a text or shape cue besides its colour.

## Code

- `apps/web/features/dashboard/home-view.tsx`: `Week`
- `apps/web/features/journal/journal-margin.tsx`: `MonthCalendar`
- `apps/web/features/wishlist/wishlist-row.tsx`: `WishlistRow`
- `apps/web/lib/wishlist.ts`: `wishlistWhen`
- `apps/web/features/review/year-page.tsx`: `Months`
