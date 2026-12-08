# Life in weeks plan

Spec: `docs/superpowers/specs/2026-12-07-life-in-weeks-design.md`.

1. **Query.** `ListWrittenDates` in `apps/api/db/queries/read_models.sql` (dates of non-blank entries of one user, oldest first, the shared `btrim` list); `sqlc generate`, then `sqlc diff` clean.
2. **Store and type.** `readmodels.WrittenDays{Dates}`; `Store.ListWrittenDays` in `apps/api/internal/postgres/read_models.go`, never returning a nil slice.
   Store tests: blank entries left out, order, tenant isolation; add the query to `TestBlankEntryCharsetMatchesGo`, `TestEntryOfLetterVIsWritten` and `TestNELIsBlankInEveryQuery`.
3. **Route.** `GET /api/review/written-days` in `apps/api/internal/httpapi/read_model_routes.go`; route test (user ID from the session, body, hidden database error); fake stores gain the method.
4. **Shape fixture.** `written-days.json` in `responseShapes`; `WrittenDays` in `apps/web/lib/types.ts` and `test/api-shapes.test.ts`.
5. **Week math.** `apps/web/lib/life-weeks.ts` (`birthday`, `ageOn`, `weekOf`, `lifeWeeks`, `lifeRowLabel`) with `test/life-weeks.test.ts`: leap years, 29 February, today on a birthday, before birth, last week 8 or 9 days, summary numbers, rows, limits, ignored dates.
6. **Screen.** `app/(authenticated)/life/page.tsx`, `features/life/life-page.tsx` (`LifePage` loads, `LifeView` and `LifeEmpty` render) and `life-page.module.css`; render tests in `test/life-page.test.ts`.
7. **Entry points.** `icons.life`; the shell's Reviews links; `LifePane` text and "Open Life in weeks"; the year review link; tests follow.
8. **E2E.** `apps/web/e2e/life.spec.ts`, whose `beforeEach` restores the shared fixture like `daybook.spec.ts` (ADR 0047): no birth date (cleared through `PUT /api/settings`, put back by the next restore), with the fixture's birth date, sidebar or menu link, keyboard rows, the table, no overflow; `/life` joins the CSP page list in `public-pages.spec.ts`.
9. **Docs.** `docs/codebase/web.md`, `docs/codebase/api.md`, `docs/CODEBASE.md`, ADR 0072 and its index row.
10. **Verify.** Go gate with static checks, `sqlc diff`, `npm test`, web build; commit in logical steps.
