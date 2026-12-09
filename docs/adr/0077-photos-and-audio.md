# 0077. Photos and audio are encrypted files on a disk volume, with their own 1 GiB cap

Status: Accepted.
Recorded: 2026-12-09.
Related: [0020](0020-storage-cap.md), [0070](0070-print-in-the-browser.md), [0076](0076-end-to-end-encryption.md).
Spec: `docs/superpowers/specs/2026-12-09-end-to-end-encryption-and-attachments-design.md`.

## Context

People want photos and voice notes beside a day's text or a thought, and the journal is end-to-end encrypted (ADR 0076), so the server must never see a picture or a recording.
Media is three orders of magnitude larger than text: storing it in PostgreSQL would bloat every dump, WAL segment and restic snapshot, and the 56 MiB text cap would fill with one clip.

## Decision

A photo or audio clip is encrypted in the browser with the journal key and stored as a file under `DAYBOOK_MEDIA_DIR/<user id>/<id>` (and `<id>.thumb` for a photo's thumbnail), on the `daybook-media` Compose volume; PostgreSQL keeps one `media` row per file with its kind, owner (a day or a thought), sizes, an encrypted details envelope and `created_at`.
The browser picks a random 128-bit id, and the associated data of the file, thumbnail and details is `dearo/e1/<userId>/media[-thumb|-meta]/<id>`, so the server cannot swap files between items or accounts.
Before encrypting, the browser decodes a photo with `createImageBitmap`, scales its longest side to 2048 px and saves it again as JPEG at quality 0.85, with a 320 px thumbnail; saving it again drops EXIF, including the camera's GPS position.
Audio is recorded with `MediaRecorder` (Opus in WebM, else AAC in MP4) for at most 10 minutes, or added as a file; WebM, MP4 and Ogg files a browser labels as video are accepted as audio.
Media has its own cap, `users.media_bytes` against `media.MaxAccountBytes` (1 GiB), kept by statement triggers on `media` and checked under the user row's lock; each encrypted file is at most 25 MiB and a thumbnail at most 512 KiB, so text keeps its own 56 MiB cap untouched.
An upload is one `multipart/form-data` request: parts are streamed to a staged file in the user's folder, linked to the final name with `os.Link` (which never replaces an existing file), and the row is inserted after; any failure removes the files.
Files are served as `application/octet-stream` with `Cache-Control: private, max-age=31536000, immutable`, which is safe because an id is never reused.
Deleting an item deletes its row and files; deleting a thought, erasing a journal on reset, a restore (which gives thoughts new ids) and deleting the account remove rows by cascade or statement, and an hourly sweep (`media.Files.Sweep`) removes any file older than an hour that has no row, so the disk follows the database without a transaction spanning both.
The JSON backup stays text-only and restorable; Settings offers a separate "Download photos and audio" zip, built in the browser from decrypted files with stored (uncompressed) entries and named by day, which cannot be restored.
The nightly `scripts/backup-postgres.sh` streams the volume out of the API container as `data/backups/media.tar` (ciphertext) and adds it to the restic snapshot, after the database dump, so every row in the dump has its file unless it was deleted in between.
Pages allow `blob:` in `img-src` and `media-src` for decrypted previews, and `Permissions-Policy` allows the microphone and geolocation for the site only and no camera (a photo comes from the file picker).

## Consequences

The operator sees how many photos and recordings an account has, their sizes and which day or thought they belong to, but not their content, captions or names.
A day keeps its photos and audio when its text is cleared or the day is restored from a backup; they are deleted one by one, with a few seconds to undo.
A file can outlive its row by up to two hours after a thought or account is deleted, until the sweep runs.
Pictures a browser cannot decode (HEIC on Chrome, for example) cannot be added from that browser.
The local `media.tar` is replaced each night and is as large as the volume, which the backup's disk check covers.

## Code

`apps/api/db/migrations/000020_create_media.up.sql` (`media`, `users.media_bytes`, `count_media_bytes`, `thoughts_user_id_id_key`); `apps/api/internal/media` (limits, `Files`); `apps/api/internal/postgres/media.go`; `apps/api/internal/httpapi/media_routes.go`; `apps/api/cmd/api/main.go` (`runMediaSweep`); `apps/web/lib/media.ts`; `apps/web/lib/zip-writer.ts`; `apps/web/components/media-strip.tsx`; `apps/web/features/print/print-page.tsx`; `MediaDownloadRow` in `apps/web/features/settings/settings-page.tsx`; `scripts/backup-postgres.sh`; `deploy/compose.yaml`; `deploy/Caddyfile` and `apps/web/proxy.ts`.
