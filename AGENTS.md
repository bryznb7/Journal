# Daybook agent instructions

Read [`docs/CODEBASE.md`](docs/CODEBASE.md) before changing runtime behavior, authentication, storage, HTTP routes, browser flows, imports, configuration, or tests. Treat source and tests as authoritative when they disagree with documentation.

## Keep context current

For every code or configuration change, compare the diff with `docs/CODEBASE.md` before finishing. Update that document in the same change when the diff changes any documented architecture, contract, invariant, workflow, file responsibility, verification command, or operational requirement. Remove obsolete statements instead of preserving history there.

Completion criterion: every changed fact is documented, every documented fact still matches the code, and `npm test` passes. Changes that do not alter a documented fact do not require a documentation-only edit.
