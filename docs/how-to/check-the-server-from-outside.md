# Check the server from outside

Use this guide to check a running Nowment server without signing in to it, and to check the counts the server prints.
What each check covers is in [Operations checks](../reference/operations-checks.md).

## Check the public site

1. Run `node scripts/ops-check.mjs https://<host>` from the repository root.
2. Read the JSON it prints.
   When it holds `problems`, the exit code is 1 and each problem says what failed.
   Exit code 2 means that the command itself was wrong.

## Check the database counts

1. On the server, run `scripts/db-counts.sql` through stdin into the db container, and save the output to a file.
2. Run `node scripts/ops-check.mjs --counts <file>`.
   It prints totals only, and refuses any line outside the script's format without printing it.

## Check the usage log

1. Copy the lines of `data/backups/usage.log` from the server to a file.
2. Run `node scripts/ops-check.mjs --usage <file>`.
   It prints one summary: the days covered, the accounts created, and the last day's verified accounts and writers.
