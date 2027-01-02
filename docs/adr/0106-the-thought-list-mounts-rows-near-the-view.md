# 0106. The thought list mounts only the rows near the view

Status: Accepted.
Recorded: 2027-01-01.
Related: [0044](0044-keyboard-focus.md), [0070](0070-print-in-the-browser.md).

## Context

The thought list rendered every row: 3,000 thoughts made about 35,000 elements, took seconds on a slow phone each time a Thoughts page opened, and were all rendered again on each key in the search box.
`content-visibility: auto` saves layout, but React still builds every row and the page still holds every element.
Adding rows to the end as the person scrolls keeps the page small, but the scrollbar then lies about the length and the oldest thought is many scrolls away.

## Decision

The list mounts its first 30 rows or so, the day of the open thought and every day within 800 px of the view.
Days that are not mounted are covered by spacers of at most about 40 rows, as tall as those days are expected to be, so the scrollbar stands for the whole list.
A spacer shows nothing and tells a screen reader how many thoughts it stands for.
An `IntersectionObserver` on the spacers mounts their days; a browser without one gets every row.
Where a browser has no scroll anchoring, as in Safari, the list scrolls by the difference when rows above the view turn out taller or shorter than their spacer.
A mounted day stays mounted until the list closes, so focus, a text selection and measured heights are never lost to scrolling.
A day with more than 40 thoughts is mounted in parts under its one heading.

What needs rows that are not mounted asks for them: the arrow keys mount the next row before they move to it, and Ctrl+F, Cmd+F, F3 and printing mount everything first.
While a Thoughts screen stays open, the list keeps its place: beside the editor always, and as a page of its own (below 1024px) after the browser's Back.
Rows and the list are memoized, so a change outside them renders none of them again.

## Consequences

A browser's find in page that starts from a menu, as on a phone, finds only the mounted rows; the list's own search covers every thought.
A screen reader's list of headings names only the mounted days; reading on scrolls the list, which mounts the next ones.
Jumping far down shows a spacer for a moment, and the scrollbar can shift a little as real heights replace expected ones.

## Code

- `apps/web/features/thoughts/thought-rows.tsx`: `ThoughtRows`
- `apps/web/features/thoughts/thought-window.ts`: `createMountedDays`, `rowGaps`, `visit`
