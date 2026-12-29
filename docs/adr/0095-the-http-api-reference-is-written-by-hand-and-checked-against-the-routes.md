# 0095. The HTTP API reference is written by hand and checked against the routes

Status: Accepted.
Recorded: 2026-12-29.
Related: [0001](0001-code-carries-no-comments.md), [0083](0083-documentation-is-code-in-four-kinds.md), [0092](0092-docs-pages-are-checked-against-their-source.md).

## Context

ADR 0083 asks for reference to be generated from the code where a tool can do it, and names the HTTP API as an OpenAPI document checked against the real routes.
Before this, the routes were listed by hand across a dozen reference pages, and nothing failed when a route was added, moved or removed without them.
The Go API registers each route on a standard `http.ServeMux` as one `"METHOD /path"` string, in `apps/api/internal/auth/routes.go` and the `*_routes.go` files of `apps/api/internal/httpapi`.
The handlers decode into maps or small local structs and write maps, so there is no set of request and response types a generator could read.
The common Go generators build the document from code comments, which ADR 0001 forbids.

## Decision

`docs/reference/openapi.yaml` is an OpenAPI 3.1 document written by hand: every route, its parameters, its request body, its answers and whether it needs a session.
`apps/web/test/openapi.test.ts`, run by `npm test`, reads the route registrations from the Go source and fails when the document lists a different set of methods and paths, or marks a route public that needs a session or the other way round.
It also fails when a registration is not one string literal it can read, or does not show whether it needs a session, when an operation has no `operationId`, summary or answers, when a path parameter is not declared, and when a `$ref` points nowhere.
The check runs in `npm test`, not in the Docker steps of `scripts/ci.sh`, so it runs on every change, docs-only ones included.
The document is YAML, read by the `yaml` package pinned in `apps/web`.
The reference pages link to the document in place of their route lists, and keep the behaviour a list cannot hold.

## Consequences

A change that adds, removes or moves a route, or changes whether it needs a session, fails `npm test` until `docs/reference/openapi.yaml` follows.
Request and response bodies are not checked by the test: they stay right only through `CODING_STANDARDS.md` standard 1 and review.
A route registered some other way than a literal `"METHOD /path"` on a `Handle` or `HandleFunc` call, or on a mux or with a wrapper the reader does not know, fails the test, so a new way of registering routes needs the reader to learn it first.
The reader reads only `apps/api/internal/auth` and `apps/api/internal/httpapi`, the two packages that register routes today.
If the handlers ever move to typed requests and responses, generating the document becomes possible and this decision can be revisited.

## Code

- `docs/reference/openapi.yaml`.
- `apps/web/test/openapi.test.ts`.
- `apps/web/package.json`: the `yaml` devDependency.
