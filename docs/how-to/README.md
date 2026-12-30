# How-to guides

Each page here walks through one task, step by step.

## Run the production server

- [Check the server from outside](check-the-server-from-outside.md): check the public site, the database counts and the usage log.
- [Back up the local database](back-up-the-local-database.md): back up every account on the stack on your own Windows PC, with its photos and recordings, and restore it.
- [Move the PC to the Nowment names](move-the-pc-to-the-nowment-names.md): move the data on your own Windows PC to the new names, go back, and delete the old copy.
- [Launch the production server](launch-the-production-server.md): set up a new production server and pass the go/no-go gates.
- [Migrate the PC data to the server](migrate-the-pc-data-to-the-server.md): move the journal data from your PC to the production server, once, at launch.
- [Deploy a release](deploy-a-release.md): put a new release on the production server.
- [Roll back a release](roll-back-a-release.md): return to the previous release when a deploy goes wrong.
- [Restore production](restore-production.md): rebuild the database from a backup after an unsafe rollback, a damaged database or a lost VPS.
- [Retire a production machine](retire-a-production-machine.md): remove an old PC's or server's backups 8 weeks after it stops being production.
- [Run the restore drill](run-the-restore-drill.md): prove each month that the off-server backup restores.
- [Operate the server](operate-the-server.md): read logs, answer alerts, post a site notice, and do the weekly and monthly checks.
- [Respond to a breach](respond-to-a-breach.md): contain, assess and report a suspected leak of personal data.
- [Rotate secrets](rotate-secrets.md): replace a production secret or end every session.
- [Invite someone](invite-someone.md): let one more person sign up while sign-up is invite-only.
- [Publish on Google Play](publish-on-google-play.md): ship the Android app and fill in its store forms.

## Develop Nowment

- [Run the local stack](run-the-local-stack.md): start, stop and change the stack on your own computer.
- [Run the checks](run-the-checks.md): check a change before you push it.
- [Run the end-to-end tests](run-the-end-to-end-tests.md): run the Playwright tests against a throwaway stack.
- [Check by hand what no test covers](check-by-hand.md): printing, reminders, the Caddyfile and the backup script.
- [Add a migration](add-a-migration.md): change the database schema so the previous release still runs.
- [Send real email from a local stack](send-real-email-from-a-local-stack.md): receive account mail in a real inbox while you develop.
- [Run a sweep](run-a-sweep.md): look for bugs, or for docs that no longer match the code.
- [Regenerate the Play listing images](regenerate-the-play-listing-images.md): refresh the store screenshots after the look changes.
