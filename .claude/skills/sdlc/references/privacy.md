# Privacy impact

Nowment answers to Taiwan's Personal Data Protection Act, and to the GDPR where it applies, and its Google Play listing carries a Data safety form.
A change to personal data makes those statements false unless they change with it.

## The questions

Asked at intake for every size, and again at a large change's spec.
Does the change:

1. collect a new kind of personal data;
2. use personal data for a new purpose;
3. keep personal data longer;
4. share personal data with a new party (as places did, ADR 0078)?

Four noes: say so, and move on.
Any yes makes it a `privacy-impact` change:

1. The change needs an issue: create one with `gh issue create` when it has none.
2. Label it: `gh issue edit <n> --add-label privacy-impact`.
3. Comment a data note on it, one entry per kind of data, in the register's shape: the kind of data, its purpose, where it is stored, who can read it, how long it is kept, and how it is deleted. The note describes the data; it never quotes real values.

## Before release

A `privacy-impact` change is ready for release only when its own pull request brings each of these in line with the data note:

- the personal data register, `docs/reference/personal-data.md`: each row the change touches, in the register's shape, and its Known differences when a public text and the code disagree;
- the `/privacy` page, `apps/web/app/privacy/`;
- the `/delete-account` page, `apps/web/app/delete-account/`;
- the Data safety answers in [Publish on Google Play](../../../../docs/how-to/publish-on-google-play.md).

The security review in [review.md](review.md) always runs on a `privacy-impact` change.
[release.md](release.md)'s ready check holds back a release that would ship one without them.
