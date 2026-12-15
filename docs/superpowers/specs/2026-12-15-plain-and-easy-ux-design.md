# Plain and easy for everyone

Date: 2026-12-15.
Status: accepted on 2026-12-15; the owner took every proposed answer ("Build as proposed").

Problem: the owner wants anyone, of any age or background, to use Dearo on the first try without help.
A read of every string the signed-in app shows (2026-12-15) found the words already kind and free of gendered language, but five kinds of friction:

1. Small text: 171 rules set 13px or less, most of it grey help text, which is hard for older eyes.
2. Buttons with no words: the thought editor's "More actions" (three dots) and "Formatting help" (a question mark) show only an icon.
3. Dialogs that do not say what they do: seven confirmations are titled "Please confirm", so the reader must read the small print to learn what the button does.
4. Jargon on the main path: "Wishlist" for goals (Home already calls them "Goals"), "Set aside" for a paused goal, "Export as Markdown", and "Backup file is not valid JSON."
5. Times only in 24-hour form: the reminder time refuses "9:30 pm" and "9pm", which many people write.

A walk-through of the newcomer journey on 2026-12-15 then found what reading the strings could not.
It ran the production build in a browser against an in-memory stand-in for the API, at 390px (phone) and 1280px (computer): sign up, open the email link, save the recovery key, write a first page, then every page and menu.
The journey works end to end with no errors, but:

6. The sign-up age box reads like a contract: "I'm 13 or older, and if I'm under the age of digital consent in my country, my parent or guardian agrees."
7. The recovery key screen, the one hard step, draws a box inside a box, explains encryption before saying what to do, and asks for "the last group" of the key.
8. A brand-new Home shows six empty sections (Last 7 days, On this day, Earlier days, Goals, Latest thoughts, Your year), each saying there is nothing yet.
9. The week review asks a person who joined today to "Add a few lines" on six earlier days, and the year review shows eleven empty months and "1 day written of 349 so far", which reads as falling behind.
10. Bugs:
    - in the account menu, Dark and System sit centred while Light sits left, because a shared rule centres every button that holds an icon (`:where(button):has(> svg)`); the same rule centres the ticked type in the thought editor's type picker;
    - on a phone an open thought has no "New thought" button, because the page head that holds it is hidden there;
    - the "New thought" link's plus sign touches its text.
11. Inconsistency: a thought folds place and media into one small row, but a journal day still shows "Place" and "Photos and audio" sections with five buttons; a thought's body has no hint that you can write below the title.

## Goals

1. Every word a person needs is visible: no action hides behind an unlabelled icon.
2. Every confirmation names its action in its title.
3. Help text is at least 14px, and a person can make all text larger on their device.
4. The main sections and actions use everyday words.

## Non-goals

- No tour, checklist or streak: the calm design stays (DESIGN.md "no streaks").
- Security names that people meet elsewhere stay: Passkeys, Two-factor sign-in and Recovery key keep their names, since help pages and other apps use them; their one-line explanations are already plain.
- URLs, `localStorage` keys and API fields keep their names (AGENTS.md).
- Other languages: Dearo stays English-only in this round; translation is a separate project.

## Decisions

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

### 6. The newcomer journey

- The age box reads "I'm 13 or older. If my country asks for a parent's OK at my age, I have it." (`AGE_RULE` in `lib/brand.ts`; the Terms keep the full rule).
- The recovery key screen is one box, in this order: "Save your recovery key", one line ("If you forget your password, this key is the only way back to your journal."), the key, Download and Copy, then "Type the last 4 characters of your key" and "I saved it, continue"; the encryption sentence moves under the key as smaller text.
- The email-link page's lone "Sign in" reads "Already confirmed? Sign in", as on "Check your email".

### 7. A first Home that is not empty

- Until the first page is saved, Home shows today's page and one panel, "What's in Dearo", with four rows, each a link with one line: Journal ("A page for every day"), Thoughts ("Small ideas, any time"), Memories ("Your pages come back a year later"), Goals ("Things you want to do").
- From the first saved page on, Home is as now.

### 8. Reviews that do not scold

- The week review lists only the days with a page; the strip above keeps the "+" invite on each empty day.
- The year review starts at the month of the first page ever written when that is in the year shown, and the count reads "N days written since D Month"; earlier years are unchanged.

### 9. Fixes and consistency

- Menus and popovers set their own left alignment, so the shared icon rule cannot centre them; a test pins it.
- On a phone, an open thought shows "New thought" in its top row.
- A link-styled button with an icon gets the same gap as a button.
- A journal day uses the compact place and media row a thought uses, and its Formatting button matches the thought's.
- A thought's body shows "Write more here (optional)" while empty.

## Open questions

None left.
The owner accepted the proposed answers on 2026-12-15:

1. "Wishlist" becomes "Goals" everywhere a person reads it, including the landing page, Help, Privacy and Terms.
2. "Set aside" becomes "Paused", its button "Pause", and "Bring back" becomes "Resume".
3. A per-device "Text size" setting offers Standard, Large and Largest.
4. A brand-new Home shows a "What's in Dearo" panel until the first page is saved.

## As built

Built on 2026-12-15 as decided, with these details settled in the build:

- The journal keeps its own Formatting popover beside History, and both popovers show one `FormatGuide` with the same icon and word.
- The plain backup message is for a file that is not JSON or not a Dearo backup schema; a Dearo backup that fails a later check still names that check.
- The Terms and the Privacy Policy quote the shorter age box and then state the full rule ("This means: …"), so the legal rule is unchanged.
- Text size works by writing every app font size and line height in `rem` and raising the root size (ADR 0080); the Settings list and the phone year calendars widen with it.
- The account menu, the thought filter and type menus, the place and media menus and the Settings rows were the menus the shared icon rule centred.
- The newcomer test is "no written day in the last 370 days, no thoughts and no goals", from the dashboard Home already reads.

## Acceptance

- No button in the signed-in app has an icon without visible words, except the sidebar collapse button.
- `ConfirmDialog` is never given the title "Please confirm".
- No CSS rule outside the calendar and week grids sets a font size under 14px.
- The text size choice survives a reload and applies before first paint; at Largest, every page fits a 360px-wide phone without sideways scrolling (e2e).
- `parseTime` accepts the 12-hour forms above and still refuses "24:00" and "9:75".
- The newcomer walk-through, run again, shows: the plain age box, a one-box recovery key screen, "What's in Dearo" on a first Home, no "Add a few lines" for empty days in the week list, a year that starts at the first page, a left-aligned account menu, and "New thought" on a phone's open thought.
- The docs (`docs/codebase/web.md`, `DESIGN.md`) and the public texts use the new names.
- `bash scripts/ci.sh` passes, or `npm test` and the web build when Docker is not running.
