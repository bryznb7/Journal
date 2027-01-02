# Add a migration

Use this guide to change the database schema.
A migration runs before the new API starts, while the previous API may still be serving, so write it to add and not to remove ([How releases stay compatible](../explanation/compatible-releases.md)).

## Steps

1. Take the number that `node scripts/next-number.mjs migration` prints and add both files, `<number>_<name>.up.sql` and `<number>_<name>.down.sql` in `apps/api/db/migrations/`.
   The script reads every branch on GitHub too.
   When it lists a migration of another branch, that one must merge first, because migrations are applied in sequence: say so in the pull request.
2. Write the up file so the previous API can run against the result: add a table, or a column that is nullable or has a default.
   Dropping or renaming something the previous API reads belongs in a later release, at least two releases and 30 days after its replacement shipped.
3. Write the down file so it undoes the up file, and note what it loses.
4. When a query changes too, edit the SQL under `apps/api/db/queries/`, then regenerate the Go code with the sqlc line in `scripts/ci.sh`, using `generate` in place of `diff`.
5. Run `bash scripts/test-api.sh`.
   It migrates a disposable database up, one step down and up again, so both new files run.
6. Run `bash scripts/schema-doc.sh write` to update [Database schema](../reference/database-schema.md); `scripts/ci.sh` fails while it is out of date.
7. Add the migration to [Migrations](../reference/migrations.md): what it adds, what its down file loses, and whether it is additive.
   When it stores a new kind of personal data, update the [personal data register](../reference/personal-data.md) too.
8. In the pull request, name the kind of migration in the rollback line, with the matching step from [Roll back a release](roll-back-a-release.md#roll-back).
