# Go checks

Use this page to look up what `scripts/test-api.sh` runs, on which databases, and what the photo and place tests cover.

## Databases

- Run the Go checks from Git Bash with `bash scripts/test-api.sh`; it needs only Docker, not a host Go install.
- The script starts a disposable PostgreSQL from the Compose image (tmpfs, internal network), waits for `pg_isready -h 127.0.0.1` (the image's temporary init server answers only on the socket, so a socket check passes too early) and creates one database, migrated with Compose's migrate image (`up`, then `down 1`, then `up` again, so the newest down file is exercised), for `NOWMENT_TEST_DATABASE_URL` (the store tests and the local account flow).
- A second database, `nowment_rollback`, is migrated `up`, given one local account, rolled back with `goto 5`, which must be refused while the account exists (credentials and tables intact); after the account is removed `goto 5` must succeed, restore `NOT NULL` and leave version `5`, and `up` runs again, so the older down files run against a real `users` row.
- The refused `goto 5` has already run `000007`'s down and leaves the database marked dirty, so the script runs `force 6` (the schema is at version 6) before the second `goto 5`.

## Linters and tests

- `scripts/test-api.sh` then runs staticcheck (`honnef.co/go/tools` pinned to `v0.8.2` in the script and bumped by hand, since Dependabot does not see it; ST1005 is off because the API's error strings are its user-facing messages; it runs before the tests' network is cut, because `go run` fetches it), `go vet` and every Go test with the Go image from `apps/api/Dockerfile`, fails if any database test skipped, and removes the containers on exit.
- A run of every package with no extra arguments uses three containers at once: the `internal/auth` tests in two halves, split by name with one pattern that the first half passes to `-run` and the second to `-skip` so that no test can fall between them, and every other package one at a time.
  Each has a database of its own, copied from the migrated one, and the script joins their three coverage profiles.
  The auth tests get two because most of them hash passwords with Argon2, which is slow on purpose.
- Go modules download first on Docker's default network; `go vet` and the tests then run on the internal network, with no internet access.
- The Go module and build caches live in the Docker volumes `nowment-gomod` and `nowment-gocache`, or in the folder `NOWMENT_GO_CACHE` names, which CI sets so that it can keep them between runs.
- `PKG` limits the packages, and extra arguments pass through to `go test`.
- Only a run of every package with no extra arguments writes the Go coverage profile (`coverage.out` in `apps/api`); every run that reaches the tests first deletes the old one.
- `scripts/test-api.sh` also fails when `gofmt` would change a Go file, and prints the Docker command that formats them; it reads each file with carriage returns removed, because `core.autocrlf` gives a Windows checkout CRLF and plain `gofmt -l` would flag every file.

## Photo, audio and place tests

- The photo and audio tests write to temporary directories: `internal/media/media_test.go` checks the validators and `media.Files`, `internal/httpapi/media_routes_test.go` the routes against a fake store (upload, refusals, the size limit before reading, `media_full`, no overwrite, the encryption gate, filters and delete, and 503 without a directory), and `internal/postgres/media_test.go` the counter, the cap, tenant scoping, the thought cascade, the lists and the sweep against the test database.
- The place tests are `internal/httpapi/place_routes_test.go` (both routes against fake stores: set, clear, the `invalid_place` bodies, an invalid date, a missing thought and the Origin check) and `internal/postgres/place_test.go` (a place on an empty day that does not count as written, text saves and thought edits keeping the place, `updated_at` unchanged, the storage counter and tenant scoping); `TestProductWritesNeedEncryption` includes both routes.

## Generated code and build

- `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff` checks generated code.
- Build with `go build ./cmd/api` and Go 1.27.5.
- `go test ./...` from `apps/api` runs the tests without the script; the account integration tests run only when `NOWMENT_TEST_DATABASE_URL` points to a disposable PostgreSQL database with all migrations applied.
