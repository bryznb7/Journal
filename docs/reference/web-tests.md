# Web unit tests

Use this page to look up what `npm --prefix apps/web test` runs and what its notable tests pin.

## The command

- `npm --prefix apps/web test` runs `typecheck` (`next typegen && tsc --noEmit`, so the route types are fresh and a type error fails without a build), then `lint` (`eslint . --max-warnings 0`; `apps/web/eslint.config.mjs` is Next's `core-web-vitals` and `typescript` configs with no rule overrides), then the unit tests (`tsx --import ./test/css-modules.mjs --test test/*.test.ts`; the import hook loads each `*.module.css` as an object that maps every class to its own name, so components with CSS modules render in tests), with Node's coverage on, which writes an `lcov.info` report.
- ESLint runs with no baseline: every rule applies to all of `apps/web`.
- No line in `apps/web` suppresses a rule: code that trips one is reshaped instead (ADR 0038 has the render rules, ADR 0033 the full page loads), and a suppression would count against the comments baseline, which allows none there.
- Browser-only values use `useClientValue` (`components/use-client-value.ts`, `useSyncExternalStore` with a server snapshot), and per-load state is cleared with `useResetOn` (`components/use-reset-on.ts`) in the render that starts the load, not in the effect.

## Workers of the browser tests

- `apps/web/test/e2e-workers.test.ts` loads `playwright.config.ts` as each worker does, with made-up accounts: one worker per account, each with its own session, an error for a worker without one, and one worker for a hand-made account or when the accessibility baseline is written.

## Tests that need a DOM

- `apps/web/test/thought-editor.test.ts` renders `ThoughtEditorPage` in jsdom with a stub router, a `ShellContext` provider and a fake `api`, and drives it as a person would: the editor stays locked while it leaves for a newly created thought, a corrupt draft can be discarded, a missing thought shows the not-found leaf while any other failure offers a retry, unsent changes to a deleted thought can be copied, saved as a new thought or discarded and are never lost or saved twice without a click, and a late answer for a thought already left changes nothing.
- `apps/web/test/quick-capture.test.ts` renders `ThoughtListPage` the same way and holds the answer to a save back: the cursor stays in the search box when the person moved there, and returns to "Your thought" after Enter, Save or a type chip.
- `apps/web/test/opened-thoughts.test.ts` runs `createOpenedThoughts` against a small thoughts server in memory: which requests a visit sends, changes from this and another device, renamed and deleted types, a server without stamps, a restore elsewhere, a late older answer, and a lost connection, also through the rendered page, and that the editor waits for the server's text.
- `apps/web/test/thought-rows.test.ts` renders `ThoughtListPage` with 500 thoughts and a fake `IntersectionObserver`: which rows are mounted, that typing in the search box renders none of them, the arrow keys through every row, find in page and printing, a steady view without scroll anchoring, and the count each spacer gives a screen reader.
- Both render through `renderPage` and find fields and buttons by name with the helpers in `apps/web/test/page.ts`.
- A test that needs a DOM imports `apps/web/test/dom.ts` before anything else, because React looks for `window` when it loads, and sits in its own file, so the other tests still run without a DOM.
  It compares text, counts or booleans, never a DOM element, because a failed comparison prints the whole jsdom tree and can run out of memory.

## Encryption fixtures

- `apps/web/test/decrypt-fixtures.test.ts` opens the sealed sample journal in `apps/web/test/fixtures/crypto/e1.json` with the password and the recovery key, checks the derived sign-in secret, and fails when a sealed field has no sample.
  It pins the file's SHA-256, so the fixture is never regenerated; a new encryption format adds its own fixture.

## Feature tests

- `apps/web/test/media.test.ts` covers `lib/media.ts` and `lib/zip-writer.ts` with a real journal key, a stub API client and a stub file fetcher: the ids, owners, sizes and file names, the recorder types, the audio checks, the sealed upload parts and that they open only for their id and account, a zip that `lib/zip.ts` reads back, and the photos and audio archive.
- `apps/web/test/place.test.ts` covers `lib/place.ts` with a real journal key, a stub API client and a stub `Geolocation`: the rounding, the checks of a typed and a stored place, the text, line and map link, a place that opens only for its day or for thoughts, the sealed client's place routes, `savePlace`, the `locate` options and messages, and that the place code holds no address but OpenStreetMap's and no `fetch` or `watchPosition`.
- `backup.test.ts`, `local-search.test.ts`, `markdown-export.test.ts` and `print.test.ts` also cover places in the plain backup, search, the Markdown export and print.
- `apps/web/test/flags.test.ts` checks that `NOWMENT_FLAGS` turns on registered names only, ignoring blanks, other cases and unknown names, and that `flagOn` reads it per request.
- `apps/web/test/compose-settings.test.ts` resolves the Compose files with `docker compose config` and made-up settings files, never `deploy/.env`: old names, new names, both and none, a blank new value, and each required setting of the production, load and end-to-end release overlays missing under both names.
  It also checks that the end-to-end stack shares no port with the local one keeps its mail in its own inbox when the settings name a real mail server, and owns every volume and network it removes.
  It needs the Docker command but not a running Docker, and is skipped without it, except in CI.
- `apps/web/test/site-notice.test.ts` checks that an unset or blank `NOWMENT_NOTICE` shows nothing, that a notice is one line of plain text cut at 280 characters with `…` (markup shows as text), and that the landing page reads it per request.
- `apps/web/test/offline-shell.test.ts` fails when `AppShell` renders a component that calls `useNowment()` outside its unlocked page without `context &&` in front of it.
- `apps/web/test/security-txt.test.ts` covers the `security.txt` fields and the cases that give no file, and checks that the route reads the settings per request and that `deploy/compose.yaml` passes `NOWMENT_CONTACT_EMAIL` and `NOWMENT_ORIGIN` to the `web` service.
