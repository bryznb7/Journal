# Plain and easy for everyone

Date: 2026-12-15.
Status: proposed, waiting for the owner's answers to the open questions.

Problem: the owner wants anyone, of any age or background, to use Dearo on the first try without help.
A read of every string the signed-in app shows (2026-12-15) found the words already kind and free of gendered language, but five kinds of friction:

1. Small text: 171 rules set 13px or less, most of it grey help text, which is hard for older eyes.
2. Buttons with no words: the thought editor's "More actions" (three dots) and "Formatting help" (a question mark) show only an icon.
3. Dialogs that do not say what they do: seven confirmations are titled "Please confirm", so the reader must read the small print to learn what the button does.
4. Jargon on the main path: "Wishlist" for goals (Home already calls them "Goals"), "Set aside" for a paused goal, "Export as Markdown", and "Backup file is not valid JSON."
5. Times only in 24-hour form: the reminder time refuses "9:30 pm" and "9pm", which many people write.

## Goals

1. Every word a person needs is visible: no action hides behind an unlabelled icon.
2. Every confirmation names its action in its title.
3. Help text is at least 14px, and a person can make all text larger on their device.
4. The main sections and actions use everyday words.

## Non-goals

- No tour, checklist or streak: the calm design stays (DESIGN.md "no streaks").
- Security names that people meet elsewhere stay: Passkeys, Two-factor sign-in and Recovery key keep their names, since help pages and other apps use them; their one-line explanations are already plain.
- URLs, `localStorage` keys and API fields keep their names (AGENTS.md).

## Decisions (proposed)

### 1. Words on every button

- The thought editor's three-dots button reads "More" beside the icon, and the question-mark button reads "Formatting" beside the icon.
- The sidebar's collapse button keeps its icon and tooltip, since it is not needed to use Dearo.

### 2. Confirmations say what they do

| Where | Title now | Title proposed |
| --- | --- | --- |
| Sign out with unsaved writing | Please confirm | Sign out and lose unsaved writing? |
| Restore a backup | Please confirm | Replace everything with this backup? |
| Import | Please confirm | Import these days? |
| Restore a version | Please confirm | Go back to this version? |
| Delete earlier versions | Please confirm | Delete earlier versions? |
| Delete a thought type | Please confirm | Delete this type? |
| Delete a goal | Please confirm | Delete this goal? |

The descriptions stay; the restore one is split into short sentences.

### 3. Text big enough to read

- Help, hint and meta text moves from 13px to 14px (line height 18px to 20px), except the dense calendar and week grid numbers, which keep their size.
- Appearance gains "Text size" with Standard, Large and Largest (100%, 115%, 130%), saved per device in `localStorage` (`daybook:text-size`) and applied before first paint, like the sidebar preference, so a phone and a computer can differ.

### 4. Everyday words

- "Wishlist" becomes "Goals" in the sidebar, page title, search and Home (Home's "Open wishlist" becomes "All goals"); the URL stays `/wishlist`.
- The "Set aside" tab and button become "Paused" and "Pause"; "Bring back" becomes "Resume".
- "Export as Markdown" becomes "Download as text", with "Markdown" kept only in its help line.
- A file that is not a backup says "This file isn't a Dearo backup. Choose the file you downloaded from Dearo's Backup and restore."
- The recovery key screen leads with what to do: "Save this key somewhere safe. If you forget your password, it is the only way back to your journal. Nobody, not even Dearo, can open your journal without your password or this key."

### 5. Times as people write them

- The reminder time accepts "21:30", "9:30 pm", "9.30pm", "9 pm" and "9pm", and shows the time it saved in the same form the person typed (12-hour in, 12-hour out).
- The hint reads "Like 9:30 pm or 21:30."

## Open questions

1. Rename "Wishlist" to "Goals" everywhere a person reads it, including the landing page, Help, Privacy and Terms? Proposed: yes.
2. Rename "Set aside" to "Paused" (and "Bring back" to "Resume")? Proposed: yes.
3. Add a per-device "Text size" setting (Standard, Large, Largest)? Proposed: yes, per device.

## Acceptance

- No button in the signed-in app has an icon without visible words, except the sidebar collapse button.
- `ConfirmDialog` is never given the title "Please confirm".
- No CSS rule outside the calendar and week grids sets a font size under 14px.
- The text size choice survives a reload and applies before first paint; at Largest, every page fits a 360px-wide phone without sideways scrolling (e2e).
- `parseTime` accepts the 12-hour forms above and still refuses "24:00" and "9:75".
- The docs (`docs/codebase/web.md`, `DESIGN.md`) and the public texts use the new names.
- `bash scripts/ci.sh` passes, or `npm test` and the web build when Docker is not running.
