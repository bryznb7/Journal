# Photos and audio in the API

Use this page to look up how the API stores photos and audio, their limits, and what the media routes answer.
The decision is [ADR 0077](../adr/0077-photos-and-audio.md).
Each route's parameters, body and answers are in the [HTTP API reference](openapi.yaml).

## Files and rows

- A photo or an audio clip belongs to one day or one thought and reaches the API only as files the browser sealed with the journal key (ADR 0077; the browser side is in [Photos and audio in the app](photos-and-audio-in-the-app.md)).
- Each item is a file `NOWMENT_MEDIA_DIR/<user id>/<id>`, plus `<id>.thumb` for a photo's thumbnail, and one `media` row (migration `000020`) with the id, `kind` (`photo` or `audio`), the owner (`entry_date` or `thought_id`, exactly one), `bytes` and `thumb_bytes` (the sealed sizes), `meta` (the sealed details) and `created_at` (the server's time of the upload).
- The id is 32 lowercase hex characters the browser picks at random, and the AAD of the file, the thumbnail and the details is `dearo/e1/<user id>/media`, `media-thumb` or `media-meta` followed by `/<id>`, so the server cannot swap files between items or accounts.
- A sealed file or thumbnail is the 12-byte IV, the AES-256-GCM ciphertext and the 16-byte tag with no prefix or base64, and the server checks only its size; `meta` is an envelope.

## Limits and file handling

- `internal/media` holds the limits: `MaxFileBytes` (25 MiB) for a sealed file, `MaxThumbBytes` (512 KiB) for a sealed thumbnail, `MaxMetaBytes` (1 KiB) for the plain details inside `meta`, `MinCipherBytes` (28) as the smallest sealed file, and `MaxAccountBytes` (1 GiB) for all of an account's files and thumbnails together.
- `media.Files` (`files.go`) keeps the files: `Stage` streams one part into a new `.tmp-<random>` file (mode 0600, in a user folder made with mode 0700) and fails with `ErrTooLarge` past its limit, leaving nothing; `Publish` links the staged files to their final names with `os.Link`, which never replaces an existing file (`ErrExists`); `Open` and `Remove` read and delete an item's files, and `Sweep` is the hourly job in [API process and jobs](api-process-and-jobs.md#media-sweep).

## Routes

- The routes are in `internal/httpapi/media_routes.go`, over `internal/postgres/media.go` and `db/queries/media.sql`.
- `POST /api/media?id=&kind=&date=` (or `&thoughtId=` instead of `date`) takes a `multipart/form-data` body of at most `MaxUploadBytes` (the two file limits plus 64 KiB) with the parts `meta`, `file` and, for a photo only, an optional `thumb`, each at most once.
  It stages each file part as it arrives, checks the details envelope and the sizes, publishes the files, then inserts the row in a transaction that locks the user row (`LockMediaBytes`), and answers 201 with the item `{id, kind, date, thoughtId, bytes, thumbBytes, meta, createdAt}` (`media.Item`).
  It answers 400 `invalid_input` ("Send one encrypted photo or audio clip.") for an invalid id, kind, date or thought id, no owner or both, a missing, repeated or unknown part, an invalid `meta` or a file under 28 bytes; 400 `invalid_content_type` for a body that is not multipart; 413 `media_too_large` ("That file is too large. Photos and audio can be up to 25 MiB each.") for a part or a body over its limit, before reading anything when `Content-Length` is already over; 413 `media_full` when the files would take the account past 1 GiB; 409 `media_exists` when the id is already used; 404 `NOT_FOUND` for a thought that is not the account's; and 503 `media_unavailable` ("Photos and audio are not set up on this server.") without `NOWMENT_MEDIA_DIR`.
  Once the whole body has arrived it finishes saving even when the browser is gone, for at most 30 seconds (`mediaSaveTimeout`), so a saved row always has its file.
- Every refusal removes the files the request staged or published, and a file a crash leaves behind is removed by the sweep.
- `GET /api/media` answers `{items, used, cap}`: the items of one day (`date`), of one thought (`thoughtId`) or of the days from `from` to `to` inclusive, each list oldest first, or with no filter every item of the account, days first; `used` is `users.media_bytes` and `cap` the 1 GiB; two filters at once or an invalid one answer 400 `invalid_input`.
- `GET /api/media/{id}` and `GET /api/media/{id}/thumb` stream the sealed file or thumbnail as `application/octet-stream` with its `Content-Length` and `Cache-Control: private, max-age=31536000, immutable`, safe because an id is never reused; an invalid id, another account's id, a missing thumbnail or a missing file answers 404 `NOT_FOUND`.
- `DELETE /api/media/{id}` deletes the row and then the files and answers 204, or 404 `NOT_FOUND` when the account has no such item.

## Counter and deletion

- `users.media_bytes` is the sum of `bytes` and `thumb_bytes` of the account's rows, kept by the statement-level triggers `media_bytes_insert` and `media_bytes_delete` (`count_media_bytes`); the upload checks it under the user row's lock, and it is separate from `users.storage_bytes`, so photos and audio never count toward the text cap.
- A day's items have no foreign key to `daily_entries`, so they stay when the day's text is cleared or a restore replaces the day; a thought's items reference `thoughts(user_id, id)` (`thoughts_user_id_id_key`) with `ON DELETE CASCADE`, so deleting the thought or a restore, which replaces every thought, deletes them.
- Erasing the journal on a password reset (`eraseJournal`) deletes every row, and account deletion cascades from `users`; the sweep then removes the files within two hours.
