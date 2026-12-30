# Request conventions

Use this page to look up what every API request carries, how the response shapes are pinned, and how the API refuses an outdated web build.
For the reasons behind the version handshake, read [How releases stay compatible](../explanation/compatible-releases.md).

## Requests and responses

- Every web API request also carries `X-Nowment-Time-Zone` (the browser's IANA zone, `browserTimeZone` in `apps/web/lib/api.ts`); `Options.today` (`internal/httpapi/today.go`) uses it for "today" in wishlist state, the streak, the dashboard month summary, the birth-date check, restore, the import's future-date check and the export file name, and falls back to `Options.Today` (the date in Asia/Taipei) when it is missing or not `UTC` or an Area/City name.
- Until the transition window of ADR 0098 ends, `oldnames.Accept` (`apps/api/internal/oldnames/`), wrapped around the whole API in `main.go`, turns `X-Daybook-Contract`, `X-Daybook-Time-Zone` and the `daybook_session` cookie into the new names before any handler runs; when a request sends both names, the new one wins.
- A thought create or update whose type another device deleted after the type check gets the same 400 as an unknown type.
- PostgreSQL text cannot store NUL: the content fields take only envelopes, whose alphabet has none, and the reminder's push endpoint rejects a NUL character before any store call with 400 `invalid_input`.
- `writeJSON` (`internal/httpapi/response.go`) encodes without HTML escaping, so `<`, `>` and `&` stay one byte each.
- Request and response shapes are defined by route handlers and web types; keep them synchronized.

## Response shape fixtures

- `TestResponseShapes` in `apps/api/internal/httpapi/shapes_test.go` writes one JSON fixture per response type to `apps/api/internal/httpapi/testdata/shapes/`: the type a store method returns and the handler writes unchanged, or the handler's own `reminderResponse`.
- `apps/web/test/api-shapes.test.ts` type-checks each fixture against the type in `lib/types.ts` that mirrors it, so a removed, renamed or retyped field fails `npm test`; a field the API adds does not.
- The web types hold a place opened (`Place`), so the test compares every `place` field with its wire type, an envelope string or `null` (`Wire`).
- After changing a response type, delete its fixture and run `bash scripts/test-api.sh`: the test writes the missing file and fails that run, and it passes on the next.
- The account responses of `internal/auth` and the media responses (mirrored by `MediaItem` and `MediaList` in `apps/web/lib/media.ts`) have no fixture.
- `apps/web/.dockerignore` keeps that web test out of the web image build, whose context holds no API files.

## Version handshake

- Every web request carries `X-Nowment-Contract` (`API_CONTRACT` in `apps/web/lib/api.ts`).
- A POST, PUT, PATCH or DELETE on the protected routes whose header is below `max(Options.MinWebContract, minWebContract)` (`handler.go`; a missing or unparseable header counts as 0) gets 426 `client_outdated` ("Nowment has been updated. Reload to continue."), after the Origin and session checks; health, auth and account routes and every read are never refused.
- Bump `minWebContract`, `API_CONTRACT` and `CONTRACT` in `scripts/load-test.mjs` together, in the release that stops accepting the previous web build's writes; all three are 1 today, raised with end-to-end encryption so that a tab from before it cannot write plain text.
- `test/load-test.test.js` fails `npm test` when `minWebContract` differs from `API_CONTRACT` or the load test's journal writes send another number.
- The client's `onOutdated` drives `UpdateBanner`.

## Pending contract step

- Pending contract step: the full-text version list `GET /api/journal/versions/{date}` serves only tabs of web builds from before `/previews` and `/{id}`.
- At least two releases and 30 days after the release that added them, remove that route with `Store.ListJournalVersions` and its query, `writeJSONList`, `daily.JournalVersion`, the `journal-versions.json` fixture with its `JournalVersion` type and `api-shapes.test.ts` entry, and its place in the `heavyReads` list; such an old tab then gets 404 and shows "Unable to load versions." instead of reading a shape it does not know.
