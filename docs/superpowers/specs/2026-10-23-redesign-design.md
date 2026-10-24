# Daybook redesign: design spec

Status: approved by the owner on 2026-10-23 after seven prototype rounds.
Visual source of truth: tag `archive/prototype-redesign` (commit `66802de`), files under `apps/web/features/prototype-redesign/` (`roomy.tsx`, `widgets.tsx`, `prototype.css`). To run it, recreate a branch from the tag: `git switch -c prototype/redesign archive/prototype-redesign && npm --prefix apps/web run prototype`, then open `http://localhost:4400/prototype/redesign`. Expect small fixes if `main` has moved on. The prototype uses mock data and no API; this spec says where the real app differs.

## Decisions (one per prototype round)

1. Look: the "Workspace" family, calm and data-rich.
2. Layout: a roomy sidebar plus one wide content pane. No permanent list column.
3. Colour: a neutral base. Primary buttons use the text colour. Four section colours appear only in small doses (section icons, tags, and that section's own data), never as large tinted surfaces: journal teal, memories amber, thoughts violet, wishlist coral. Rejected: colour-only variants, and one accent colour everywhere.
4. Sidebar "F": logo row with a collapse button; a "Today's entry" link with a dot while today is unwritten; five plain links (Home, Journal, Memories, Thoughts, Wishlist) with no counts; the account button at the bottom opens a menu with Appearance (Light, Dark, Auto), Account settings and Sign out. On desktop the sidebar collapses to a 72px icon rail (labels become tooltips; the dot moves onto the plus icon; the menu opens to the right). On phones it stays a slide-out drawer and the collapse button is hidden.
5. Search: a field at the top right of the content, in a sticky header bar that fades into the page. Clicking it or pressing Ctrl K (Cmd K on macOS) opens a search window. Phones get a search icon in the mobile bar instead of the header field.
6. Search window: input, grouped results (Journal entries, Thoughts, Wishlist) with the matched text highlighted, plus actions ("Write today's entry", "Capture a thought", "Switch to dark/light mode") and "Go to" sections. Arrow keys move, Enter opens, Esc closes. With an empty query it shows actions, recent entry dates and sections.

## Tokens

Light: page `#f7f7f5`, surface `#fff`, surface-2 `#f2f2ef`, line `#e5e5e1`, ink `#1c1c1a`, muted `#686864`, select `#ecece8`, primary = ink with `#fff` text.
Dark: page `#171716`, surface `#1f1f1e`, surface-2 `#282826`, line `#34342f`, ink `#ededea`, muted `#a2a29c`, select `#2c2c2a`, primary = ink with `#171716` text.
Section colours, light / dark: journal `#008c9e` / `#2799ad`, memories `#b7791f` / `#b8822e`, thoughts `#7a52cc` / `#8a74d4`, wishlist `#d0475f` / `#d65c84`. All four passed the dataviz palette validator on `#fff` and `#1f1f1e`. One colour-blind warning (violet against teal) is acceptable only because every colour always sits beside a text label.
Heat ramp (journal hue, sequential), light: `#ececea #bfe2e6 #7cc5ce #2a9fae #006f7e`; dark: `#2a2a28 #17434a #1d6672 #2799ad #72cfdb`.
Thought-type chips cycle through four colours, light / dark: `#a86a12`/`#e9b65e`, `#2f5fc4`/`#8eaefb`, `#2e7d4f`/`#7fcb9c`, then muted.
Type: Newsreader for page titles, the hero prompt and writing; Plus Jakarta Sans for the interface. Radius: 14px cards, 20px hero and paper, 10px controls.

## Pages

- Home (`/dashboard`, nav label "Home"):
  - Hero: greeting, the daily prompt in italic serif, the primary button ("Start today's entry" or "Keep writing"), "Capture a thought", and a neutral seven-day ribbon of mini pages with the streak.
  - Stats strip: days written, words this month, current streak, active goals.
  - Cards: "A year of pages" heatmap with month labels, a legend and hover titles; "Words per day" for the last 30 days with an average line; "On this day"; "Recent thoughts"; "Goals in progress"; "Life in weeks".
- Journal:
  - Header: the date as title, previous and next day buttons, a date button opening a popover with the month calendar and recent entries, and "Back to today".
  - A centred paper editor with today's prompt (today only), and a footer with words, read time and save status.
  - All current autosave, draft-recovery and onboarding behaviour stays.
- Memories: a timeline with a "N years ago" gutter, dots in the memories colour, cards that expand, and a link to the day.
- Thoughts: type filter chips and a card grid. A card opens the existing editor page (the prototype's popup is not used, because editing already lives on `/thoughts/[id]`).
- Wishlist: the existing tabs and actions (complete checkbox, Edit, Drop, Restore, Edit dialog), shown as table-like rows inside one card, with coral progress bars.
- Settings, account, thought editor and auth pages: they take the new tokens only, with no layout change.

## Differences from the prototype

- "Entries so far" in the stats strip becomes "Active goals", because no endpoint returns a total entry count.
- The search window's empty state lists recent entry dates without snippets, because they come from `GET /api/journal/month/{month}`, which returns dates only.
- Thought-type colours follow the order of the user's types, not fixed names, because types are user-defined.
- Heat levels use real-writing thresholds: 1–99 words, 100–249, 250–499, and 500 or more.

## Data

`GET /api/dashboard` gains `activity: { date: "YYYY-MM-DD"; words: number }[]`: every non-empty entry from 370 days before `today` through `today`, oldest first. Words are counted exactly as `SummarizeMonth` counts them. No other API change.

## Out of scope

New features beyond the prototype, settings redesign, the public landing page, and auto-collapsing the sidebar while writing.

## Follow-up decisions (2026-10-24)

Prototype: tag `archive/prototype-account-thoughts` (commit `0e0bccd`), variants on `/account?variant=` and `/thoughts?variant=`, reviewed against the mock API.

- Account page: variant A, "Settings list", chosen over tabs (B) and labelled sections (C). One column with a profile header and sign out, rows showing the current name, email and password, one in-place form at a time, and a separate delete card. Chosen because it shows current details at a glance and only one form at a time; showing every form at once was what made the old page feel busy.
- Thought types: variant A, a "Manage types" dialog on the Thoughts page, chosen over editable filter chips (B) and a fold-out panel (C). Type management moved off Settings. Chosen because it keeps the filter row for filtering only and is the easiest to find.
- Both are implemented on `main` (`c374a84`). The end-to-end mobile run later found the account page widening past a phone screen, fixed in `afaedda`.
