# 0028. Web types mirror Go response shapes by hand, checked by generated fixtures

Status: Accepted.
Recorded: 2026-12-01, from code comments.
Related: [0049](0049-settings-write-keeps-accent-color.md).

## Context

The web app mirrors the API's JSON by hand in `apps/web/lib/types.ts`; there is no shared schema or code generation between Go and TypeScript.
A renamed or retyped Go field would still compile on both sides and break only at run time.

## Decision

`TestResponseShapes` writes one fixture per response type to `apps/api/internal/httpapi/testdata/shapes/`.
A fixture is the type one store method returns, which the handlers write unchanged, or a response type a handler builds itself (`reminderResponse`); `responseShapes` maps each file name to its source.
`fill` makes every field non-zero, so `omitempty` drops no key and no pointer encodes as null, and each fixture shows every key the type can send.
A missing fixture is written and the run still fails, so it gets reviewed and committed; a changed shape fails until its fixture is deleted and written again.
`apps/web/test/api-shapes.test.ts` type-checks each fixture against the type in `lib/types.ts` that mirrors it.

## Consequences

A removed, renamed or retyped field fails `npm test`; a field the API adds does not.
A handler that reshapes a store result needs its own entry in `responseShapes`.
The account responses of `internal/auth` have no fixture.

## Code

- `apps/api/internal/httpapi/shapes_test.go`: `responseShapes`, `TestResponseShapes`, `fill`
- `apps/web/test/api-shapes.test.ts`
- `apps/web/lib/types.ts`
