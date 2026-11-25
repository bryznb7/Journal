# Offline Writing Design

## Goal and boundary

**Problem:** an open journal tab already keeps typing on the device and saves it when the connection returns, but opening the installed app with no connection (on a train, on a plane) shows only "Can't reach Dearo". The moment someone wants to write is lost.

**For:** a signed-in user who opens Dearo with no connection.

**In scope:**
- The offline page offers "Write today's entry" for the account last signed in on this device.
- The text goes into that account's normal draft for today, so the existing draft machinery (the shell's unsaved-writing list, autosave, conflict notices) carries it into the journal.
- When the day already has saved text, nothing is replaced without the user choosing, and a new choice keeps both texts.

**Out of scope:** caching app pages or journal text in the service worker, reading past entries offline, offline thoughts, offline sync of edits to other days.

## Design

- **Remembered account.** The shell stores the numeric account id under `daybook:offline-user` after each successful `GET /api/auth/me`; sign-out and account deletion remove it. Nothing else about the account is stored.
- **Offline page.** `public/offline.html` gains a hidden writing section; `public/offline.js` shows it when the id is present and valid, writes the text to `daybook:<id>:journal:<local date>` exactly as the journal's autosave does (raw text), continues an existing draft, and leaves `:base` alone. Clearing a draft it started removes it. Coming back online while writing shows "Save to my journal" instead of reloading. The page keeps no inline script, so the CSP is unchanged.
- **Restore rule.** A draft with no `:base` resumes (saves on its own) only onto a blank day; on a day with text it is a conflict as before.
- **Keep both.** The journal's conflict notice gains "Add this device's text below" when the day has text: the saved text, a blank line, then the draft, as one save.
- **Worker.** The cache becomes `daybook-static-v6` with a new precache hash; what is cached is unchanged.

## Privacy text

States that the browser keeps the number that identifies the account, until sign-out, so today's entry can be written offline.

## Acceptance

1. Offline cold start with a remembered account shows the writing area; without one, the page is as before.
2. Text typed there appears in the journal for today when Dearo opens online: saved on a blank day, or offered as a choice (use, keep, or add below) on a day with text.
3. Sign-out and account deletion remove the remembered id.
4. `bash scripts/ci.sh` passes.

## Decisions (Claude's call, owner can override)

- Journal only, today only.
- No reload under the user's fingers when the connection returns.
