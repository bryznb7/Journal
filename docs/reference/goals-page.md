# Goals page

Use this page to look up how goals are listed, moved forward, finished and edited.
Goals are the `wishlist` in code and routes.

## List

- Goals (`/wishlist`, `features/wishlist/wishlist-page.tsx`, h1 "Goals", with an "Add a goal" button) has four equal tabs ("Goal status"), All, Working on (the default), Done and Paused, each with its count, over one leaf with a count line and one shared "Saved" status.
- Each goal is an `<article id="wishlist-item-{id}">` (`features/wishlist/wishlist-row.tsx`) with its title, category and start date, notes, a progress bar, an end column ("Ends …" or "Ended …", "Finished in June 2026", "Paused at N%") and a chevron "Actions for `<title>`"; a working goal has a 10% −/+ stepper (`progressStep` in `lib/wishlist.ts`; also driven by the arrow keys by 10, Page Up and Page Down by 25, and Home and End) that saves 600 ms after the last change, and at 100% a Mark complete button.
- A working goal past its end date shows "Past its end date" above its end line and starts its open row with "Extend end date", which opens the edit dialog with focus on Ends on; the Working on count line then reads "N goals, M past their end date" (`wishlistCountLine`).
- The chevron opens one row at a time with the notes, quick choices of 25 to 100%, an exact percent field, Mark complete, Pause and Edit, or for a finished or paused goal Resume and Edit; Edit opens the dialog, which holds Status (Working on, Done, Paused) and Delete goal.
- With no goals the page shows a welcome with starter goals instead of the tabs, and an empty tab shows `wishlistEmptyText(filter)`.

## New goals

- A new goal's dialog ("Add a goal" or a starter) starts on today and ends three months later, on the same day of the month or that month's last day (`newGoalDates` and `goalEndsOn` in `lib/wishlist.ts`), and Ends on follows Starts on until it is changed; the API only requires the end not to be before the start.

## Saving and undo

- Mark complete, Pause and Resume move focus to the toast's "Undo for `<title>`" (`#wishlist-undo`), which stays 8 s, longer while hovered or focused.
- Every write to a goal goes through `createWishlistItemWriter` in `lib/wishlist.ts`, which queues writes for one goal in click order and builds each from the newest saved copy, so Undo or a dialog opened from an older copy cannot put back an earlier progress.
