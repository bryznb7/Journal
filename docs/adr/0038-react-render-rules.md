# 0038. Browser-only values go through useClientValue and per-load state is reset during render

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

The web app follows React's render rules as `eslint-plugin-react-hooks` enforces them: no state set synchronously in an effect, no ref written while rendering.
Reading a browser-only value (`localStorage`, `navigator`, the URL fragment, the DOM) during render breaks hydration, because the server cannot see it.
Clearing a load's state in an effect commits one frame that still shows the previous load's state.

## Decision

`useClientValue(read, server)` reads a browser-only value with `useSyncExternalStore`: the server and the hydrating render get `server`, and the browser then renders with `read()`.
`read()` must return a primitive, or the same object while nothing changed, because React compares snapshots with `Object.is`.
It never subscribes, so it suits values that change only through the component's own handlers or not at all; where the user can change the value, a choice held in state wins over the stored value from then on (the collapsed sidebar in `AppShell`, `usePromptOffset`, the landing `ThemeToggle`).
`useIsClient` is true once rendering in the browser and false on the server and during hydration, for portals into `document.body`.
`ResetPasswordForm` reads its fragment token this way: `null` until hydrated, and kept in state once used, because success removes it from the URL.
`VerifyEmailForm` reads its fragment the same way and copies what it means into state (`readVerifyLink`) during the first render that sees it, because its effect then removes the fragment from the URL; the effect keeps only that `history.replaceState` and the email-change POST, guarded by a ref so a Strict Mode remount posts once.
`useResetOn(deps, reset)` calls `reset()` during render whenever a value in `deps` differs (`Object.is`) from the last render's, React's "adjusting state when a prop changes" pattern, so a load's state is cleared in the same render that starts it.
`reset()` may only set the calling component's state, and the first render never resets, since state starts out reset.
`DayEditor` and `ThoughtEditor` reset each load this way, `SearchPalette` opens on a clean window in the render that opens it, and `ThoughtsScreen` makes its search box follow the URL query when Back or a filter link changes it.
The latest callback for a native event is copied into a ref by a `useLayoutEffect` after render, never during it (`closeAction` in `ConfirmDialog` and `WishlistDialog`).
`useAutosave` updates its callbacks the same way, after every render and before its saver effect: a new draft key gets a new callbacks object, so a saver for the previous key keeps its own, and the same key updates the object its saver already holds.
A load that both an effect and an event handler start (`SettingsPage`, `ReminderCard`) is split into a read that sets no state and a function that applies its result; the effect applies it in the read's promise callback, guarded by an `AbortController` the effect creates and its cleanup aborts, and the handler applies it after `await`.
Each start aborts the previous run, kept in a ref that only the start writes, so a slow load never overwrites a newer one and no cleanup reads a ref.

## Consequences

No `react-hooks` rule is suppressed in `apps/web`; a new case is shaped to pass (a value read with `useClientValue`, state adjusted during render, or state set in a promise callback) rather than suppressed.
Passing a fresh object from `read()` on every call makes React re-render forever.

## Code

- `apps/web/components/use-client-value.ts`: `useClientValue`, `useIsClient`
- `apps/web/components/use-reset-on.ts`: `useResetOn`
- `apps/web/components/use-prompt-offset.ts`: `usePromptOffset`
- `apps/web/components/app-shell.tsx`: `AppShell`
- `apps/web/components/confirm-dialog.tsx`: `ConfirmDialog`
- `apps/web/components/search-palette.tsx`: `SearchPalette`
- `apps/web/features/account/auth-forms.tsx`: `ResetPasswordForm`, `VerifyEmailForm`, `readVerifyLink`
- `apps/web/features/journal/use-autosave.ts`: `useAutosave`
- `apps/web/features/settings/settings-page.tsx`: `SettingsPage` (`startLoad`, `readSettings`, `showLoaded`)
- `apps/web/features/settings/reminder-card.tsx`: `ReminderCard` (`startLoad`, `readReminder`, `showLoaded`)
- `apps/web/features/journal/day-editor.tsx`: `DayEditor`
- `apps/web/features/thoughts/thought-editor-page.tsx`: `ThoughtEditor`
- `apps/web/features/thoughts/thought-list-page.tsx`: `ThoughtsScreen`
- `apps/web/features/wishlist/wishlist-dialog.tsx`: `WishlistDialog`
- `apps/web/features/landing/theme-toggle.tsx`: `ThemeToggle`
