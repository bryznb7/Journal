# Marketing Landing Page and Final Legal Pages Design

## Goal and boundary

Problem: the owner finds the landing page carries too much information for a marketing page, and wants the Privacy Policy and Terms of Service to read as real, in-force documents rather than drafts.
Before this change `/` had seven blocks (hero, Home mockup, four parts with four cropped mockups, a privacy block with a settings crop and four fact cards, and a closing leaf with three install steps), and the legal pages showed "Draft, pending legal review. Not yet in effect." with `[owner to set: …]` markers until `DAYBOOK_LEGAL_STATUS=final`.

In scope:
1. `/` becomes a five-section marketing page: hero, product shot, six short feature cards, a privacy band, a closing call to action.
2. The legal pages lose their draft state: no `DAYBOOK_LEGAL_STATUS`, no banner, no placeholder; the seven legal values are required.
3. The Privacy Policy and Terms of Service get numbered sections in the usual order, and the Terms gain the clauses a finished agreement carries (recovery key, content permission, consumer law, severability and entire agreement, liability that cannot be limited).

Non-goals: changing what Dearo collects or how; open sign-up; the help, auth and 404 pages; the Day Leaf tokens.

## Decisions

- The owner chose "Remove draft mode" over keeping the draft/final switch or writing their own facts into the repository (asked 2026-12-10).
- The facts stay in server settings: `DAYBOOK_LEGAL_OPERATOR`, `_REGION`, `_HOST`, `_BACKUP_PROVIDER`, `_EMAIL_PROVIDER`, `_GOVERNING_LAW` and `_EFFECTIVE_DATE`.
- A missing or invalid value makes `/privacy` and `/terms` answer 500 (fail closed, ADR 0031); `/` reads none of them and never fails for them.
- The API's open sign-up check keeps requiring the seven values and drops the status check.
- Every privacy fact on the landing page is kept from the old page word for word where it states a limit (encryption scope, the 8-week backup expiry), and no absolute privacy claim is added (`copy.test.ts` AC-35).
- The landing header shows Sign in and Create account like the other public pages.
- The owner approved the promises the rewritten Privacy Policy and Terms make (2026-12-15): replies to privacy requests within one month, breach notice where the law requires it, notice of significant changes, 30 days' email notice before the service closes, a warning and a chance to export before an account is closed, a limit on liability, and no transfer of accounts.
- The owner approved the plain sign-up age box, "I'm 13 or older. If my country asks for a parent's OK at my age, I have it.", with the full rule stated after it in both legal texts (2026-12-15, `docs/superpowers/specs/2026-12-15-plain-and-easy-ux-design.md`).
- The Terms limit liability "as far as the law allows" without naming an amount; the owner has not set a figure.

## Open questions

None left: the owner answered the one that changed the design.

## Acceptance

- `legal.test.ts`: an empty env throws and names all seven variables; a full env renders no "Draft", placeholder or variable name; the deploy files no longer carry `DAYBOOK_LEGAL_STATUS`.
- `landing.test.ts`: five labelled sections, two of each call to action, the copy table matches the files, and the landing reads no owner setting.
- `config_test.go`: open sign-up needs the seven values and no status.
- The e2e stack (`scripts/e2e-ci.sh`) passes example legal values, so its legal-page checks still answer 200.
