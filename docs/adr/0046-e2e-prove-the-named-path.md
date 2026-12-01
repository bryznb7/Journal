# 0046. An e2e test rules out every other path to the outcome it asserts

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

Several outcomes in the app have more than one cause.
Autosave retries on the `online` event and also on a backoff timer that starts at 2 s.
A journal draft can come back from `localStorage`, or be adopted from the tab's `sessionStorage` (`adoptSessionDraft`), which survives a reload.
`public/offline.html` reloads on "Try again" and also on its own `online` listener.
The service worker sees a navigation only once it controls the page.
An absence assertion passes at once when it runs before the state it checks could have been set.
Buttons and links fade their colours over 180ms when the theme toggle hydrates, and a contrast sample taken mid-fade reads about 2.8:1.
A test that reaches its outcome through the other cause passes without proving what its title says, or fails at random.

## Decision

Each such test shuts off the other cause, or waits for a positive signal before it asserts or measures:

- "offline autosave retries on reconnect" installs Playwright's clock and pauses it, so only the `online` event can bring the save back.
- "journal draft recovery and thought create then update" closes the page and opens a new one instead of reloading, so the draft can only come back from `localStorage`.
- "an offline navigation shows the offline page in the stored theme and Try again comes back" checks that the `reload` global exists, which proves `offline.js` ran, and removes its `online` listener before going online, so the click is what brings the page back.
- "the worker caches only the offline page, its icon and its two scripts" waits for `navigator.serviceWorker.ready` and then visits the pages again, so the worker's fetch handler sees those navigations.
- "expired verification link offers a new one" waits for "This link is invalid or expired." before asserting that "Send a new link" is absent.
- `inspectShell` waits until `document.getAnimations()` is empty before it samples colours.

## Consequences

These steps look redundant and must not be simplified away: a reload in place of a new page, dropping the paused clock, keeping the `online` listener, dropping the second visit, or asserting absence before the settle signal each lets the test pass through the wrong path.
A new e2e test of an outcome with more than one cause follows the same rule.

## Code

- `apps/web/e2e/daybook.spec.ts`: tests "offline autosave retries on reconnect" and "journal draft recovery and thought create then update"
- `apps/web/e2e/public-pages.spec.ts`: tests "an offline navigation shows the offline page in the stored theme and Try again comes back", "the worker caches only the offline page, its icon and its two scripts", "expired verification link offers a new one"; `inspectShell`
- `apps/web/features/journal/use-autosave.ts`: `adoptSessionDraft` call
- `apps/web/public/offline.js`: `reload`
