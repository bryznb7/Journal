# API and storage

This index names the code of the API and storage area and the pages that hold its facts.
The sign-in, session and account side of the API is the [accounts area](accounts.md).

## Code

- `apps/api/cmd/api/`: start-up, settings and background jobs.
- `apps/api/internal/httpapi/`: the product routes and the request conventions.
- `apps/api/internal/postgres/`: storage, tenant scoping, the storage cap and the counters, with the sqlc output in `apps/api/internal/postgres/gen/`.
- `apps/api/internal/envelope/`, `apps/api/internal/media/`, `apps/api/internal/reminder/` and `apps/api/internal/push/`: envelopes, photo and audio files, and reminders.
- `apps/api/internal/daily/`, `apps/api/internal/thoughts/`, `apps/api/internal/wishlist/`, `apps/api/internal/settings/` and `apps/api/internal/encryption/`: the rules of a day, a thought, a goal, the settings and the encryption state.
- `apps/api/internal/backup/`, `apps/api/internal/journalimport/` and `apps/api/internal/readmodels/`: backups, imports, and the read models of the dashboard, memories and reviews.
- `apps/api/db/`: migrations and queries.

## Pages

- [API process and jobs](../reference/api-process-and-jobs.md)
- [Product routes](../reference/product-routes.md)
- [Reminders](../reference/reminders.md)
- [Request conventions](../reference/request-conventions.md)
- [Encryption and envelopes](../reference/encryption-and-envelopes.md)
- [Photos and audio in the API](../reference/photos-and-audio-in-the-api.md)
- [Places in the API](../reference/places-in-the-api.md)
- [Migrations](../reference/migrations.md)
- [Database schema](../reference/database-schema.md)
- [Backup and restore in the API](../reference/backup-and-restore-in-the-api.md)
- [Journal import in the API](../reference/journal-import-in-the-api.md)
- [Storage cap](../reference/storage-cap.md)
- [How releases stay compatible](../explanation/compatible-releases.md)
- [Add a migration](../how-to/add-a-migration.md)
