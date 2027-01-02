---
name: run-nowment
description: Build, run, start, screenshot and drive the Nowment app (web, API and mail inbox) on a throwaway stack with a signed-in test account, safely beside the owner's real one. Use when asked to run or start Nowment, see a change working in the real app, take a screenshot of a page, click through a flow, call the API, or run one test quickly.
---

Nowment is a Next.js app and a Go API on PostgreSQL behind Caddy, run by Docker Compose.
Drive it with `.claude/skills/run-nowment/driver.mjs`: it starts its own Compose project, signs up a test account, and runs browser commands from stdin.
Paths are relative to the repository root.
Verified in Git Bash on Windows 11 with Docker Desktop.

**Never drive `nowment-self` (ports 4318 and 8025): it holds real journals and sends real mail.**
The driver uses project `nowment-run-14318`, with the app on port 14318 and its inbox on 14319, and leaves the real stack running.

## Setup

Docker must answer `docker info`; `bash scripts/docker-up.sh` starts it.
Once per worktree:

```bash
npm --prefix apps/web ci
npx --prefix apps/web playwright install chromium
```

## Run (agent path)

```bash
node .claude/skills/run-nowment/driver.mjs up
```

`up` takes about 50 seconds.
Run it again after every source change: the images hold a production build, so nothing reloads by itself.
The account and its data survive a rebuild.

```bash
node .claude/skills/run-nowment/driver.mjs drive <<'EOS'
nav /journal
fill #journal-content => Driven by the run skill #smoke
wait role=status >> text=/^\s*Saved\s*$/
nav /journal
wait #journal-content
eval document.querySelector('#journal-content').value
ss journal-written
errors
EOS
```

The `eval` prints the text back after a reload, which proves the save, the encryption and the decryption.
Then read the screenshot: `ss` prints its path, under `apps/web/.auth/nowment-run-14318/shots/`.
A failing command stops the run with exit 1, a `failed.png` and the errors so far.

| Drive command | What it does |
| --- | --- |
| `nav <path>` | open a page; prints the HTTP status and the final path |
| `wait <selector>`, `click <selector>`, `press <key>` | Playwright selectors, such as `role=button[name="Add a goal"]` |
| `fill <selector> => <text>` | set a field |
| `text [selector]`, `eval <js>` | print the visible text, or a value as JSON |
| `ss [name]` | screenshot the viewport |
| `viewport desktop\|mobile`, `theme light\|dark` | 1440x1000 or 390x844; the emulated system theme |
| `seed` | replace the account's data with the e2e sample: entry 2026-09-02, thoughts, goals |
| `offline`, `online` | cut and restore the network |
| `signed-out` | continue in a fresh browser without the account |
| `errors` | print console errors, page errors and HTTP 4xx and 5xx so far |

Each `drive` starts a fresh browser that is signed in and unlocked.
The routes are in `apps/web/e2e/a11y-routes.ts`.

Outside the browser:

```bash
node .claude/skills/run-nowment/driver.mjs api GET /api/settings
node .claude/skills/run-nowment/driver.mjs mail
node .claude/skills/run-nowment/driver.mjs compose logs --tail 20 api
node .claude/skills/run-nowment/driver.mjs account
```

`api` exits 1 on an HTTP error, `mail` prints the newest message, and `account` switches to a new, empty account.

Always finish with `down`, which deletes this stack with its data, images, account and screenshots:

```bash
node .claude/skills/run-nowment/driver.mjs down
```

## Without the app

One web test file, or one call into `apps/web/lib`:

```bash
(cd apps/web && npx tsx --import ./test/css-modules.mjs --test test/dates.test.ts)
(cd apps/web && npx tsx -e 'import { addDays } from "./lib/activity"; console.log(addDays("2026-12-30", 3))')
```

One Go package, against its own disposable database, in 2 to 3 minutes:

```bash
PKG=./internal/daily bash scripts/test-api.sh
```

## Gotchas

- **Goals live at `/wishlist`.** `/goals` is a 404 that still renders a page, so read the status `nav` prints.
- **A session alone is not enough to read the journal.** The journal key lives only in IndexedDB; `drive` stores it through `trustDevice` in `apps/web/e2e/journal.ts`. A browser you open yourself needs the password in `apps/web/.auth/nowment-run-14318/account.env`.
- **Journal text in an API answer is sealed** (`e1.…`). Check content through the browser, and use `api` for status codes and plain fields.
- **`theme` does nothing once the account has its own appearance.** `seed` sets it back to "system".
- **Signing out in the browser ends the account's session.** Run `account` to go on.
- **Plain `docker compose` on `deploy/compose.yaml` defaults to the real project** and reads `deploy/.env`, which can hold real SMTP settings. The driver ignores that file and every shell variable the Compose file reads; use its `compose` command.
- **Two worktrees cannot share a port.** Set `NOWMENT_RUN_PORT=14328` on every driver command in the second one; the inbox takes the next port up.

## Troubleshooting

- **`Requiring @playwright/test second time`** after editing the driver: `journal.ts` already loads that package through tsx, so the driver takes `chromium` from `playwright-core`.
- **`/api/...` arrives as `C:/Program Files/Git/api/...`** in your own scripts: Git Bash rewrites arguments that start with a slash. The driver's `api` undoes it.
