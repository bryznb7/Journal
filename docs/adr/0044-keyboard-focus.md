# 0044. Focus moves on purpose whenever the UI removes, disables or swaps the focused control

Status: Accepted.
Recorded: 2026-12-01, from code comments.

## Context

When a focused control is unmounted or disabled, the browser drops focus on `body`, and keyboard and screen-reader users lose their place.
Native modal dialogs make the rest of the page inert, and the search window is a custom dialog with its own keyboard handling.

## Decision

Swapping views moves focus to the new view: after sign-up to the "Check your email" heading and back to the email field on "Use a different email" (`SignUpForm`), and after an expired verification link to the resend form's email field, while a link that is invalid on page load leaves focus alone (`VerifyEmailForm`).
Disabling the Appearance options while a choice saves drops focus, so the shell puts it back on the checked option afterwards (`refocusTheme`).
"Turn off reminders" unmounts together with the summary in the blocked and iOS-install views, so `ReminderCard` hands focus to the card heading rather than dropping it on `body`.
The reminder reload after a save is quiet: it keeps the form mounted, so focus stays on Save while the server state is re-read, and it sets state only once the requests settle; a visible reload (Retry) clears the card itself first.
`VersionHistoryDialog` is mounted only while open, and the day editor owns focus on close, returning it to the control that opened it (History, a version's Preview, or the other-device note's View) while that control is still on the page and enabled, and to the writing field otherwise.
Retry for a version's full text unmounts with its alert, so the dialog first moves focus to that open version's "Show version …" button.
"Try again" in the photo viewer goes away while the full photo loads, so it first moves focus to Close (`MediaStrip`).
Below 768px, opening a Settings category from the list moves focus to the pane's heading, and going back moves it to that category's row in the list (`SettingsFrame`).
The search window remembers the last focused element outside it while closed, because its input autofocuses before effects run, and returns focus there when it closes.
Tab wraps between the first and last control in the search window and otherwise moves natively.
Arrow keys and Enter act on the result list only from the combobox input, so Enter on Retry presses Retry.
The highlighted result scrolls into view only after a keyboard move, so hovering never scrolls the list, and moving to the first result scrolls to the top so its group heading shows.
Escape closes the search window wherever focus is: the window closes itself from its input, and the shell's handler covers focus being elsewhere.
Ctrl or Cmd K does nothing while a native modal dialog is open, because the page behind it is inert and the search window could not take focus.
Escape closes the account menu and returns focus to the account button that opened it, in the sidebar or in the phone top bar (`AppShell`).
The thought editor's popovers (the type, More, Formatting, the place pill and Add) close on Escape and return focus to their button (`usePopover`); the compact place control moves focus to its field when its form opens and back to the pill or Add place after a save, removal or Cancel, and the compact media row moves focus to "Stop recording" while it records and back to Add afterwards.
After a quick capture saves, focus returns to "Your thought" only when it is still in the capture form or was dropped on `body`, so a save that finishes late leaves the cursor in a field the person moved to outside the form (`QuickCapture`).
On the page of a deleted thought with unsent changes, the buttons stay focusable while a save runs (`aria-disabled`), and "Discard draft" moves focus to the heading of the view that replaces it (`UnsentThought`, `ThoughtEditor`).
The journal page uses the same compact place control and media row, with the same focus moves.
On Home, today's editor takes focus once its text has loaded, only on a fine pointer, so a touch screen opens no keyboard, and only on the first Home of a page load, so after client navigation focus stays on the new page's heading (`DayEditor`).

## Consequences

A change that unmounts, disables or replaces a control that may hold focus must say where focus goes next.
These handlers look redundant in isolation; removing one strands keyboard users.

## Code

- `apps/web/features/account/auth-forms.tsx`: `SignUpForm`, `VerifyEmailForm`
- `apps/web/components/app-shell.tsx`: `AppShell` (`refocusTheme`, the account menu opener, the Escape and Ctrl/Cmd K handlers)
- `apps/web/features/settings/reminder-card.tsx`: `ReminderCard` (`load`, the heading focus effect)
- `apps/web/features/journal/version-history-dialog.tsx`: `VersionHistoryDialog`
- `apps/web/features/journal/day-editor.tsx`: `DayEditor` (`openHistory`, `closeHistory`, the Home focus effect)
- `apps/web/features/settings/settings-frame.tsx`: `SettingsFrame` (`select`, the focus effect)
- `apps/web/components/use-popover.ts`: `usePopover`, used by `components/editor-mode.tsx`, `components/place-control.tsx`, `components/media-strip.tsx` and `features/thoughts/thought-editor-page.tsx`
- `apps/web/components/media-strip.tsx`: `MediaStrip` (`retryView`)
- `apps/web/features/thoughts/quick-capture.tsx`: `QuickCapture` (`submit`)
- `apps/web/components/search-palette.tsx`: `SearchPalette` (`onKeyDown`, the opener and scroll effects)
