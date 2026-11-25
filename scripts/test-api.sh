#!/usr/bin/env bash
# Runs staticcheck, a gofmt check, go vet and every Go test, including the PostgreSQL integration tests, against a disposable database.
# The database lives in tmpfs on an internal Docker network and is removed on exit.
# Usage from the repository root in Git Bash: bash scripts/test-api.sh [go test flags]
# Limit packages with PKG, e.g. PKG=./internal/postgres/... bash scripts/test-api.sh -run TestJournal
set -euo pipefail
export MSYS_NO_PATHCONV=1 # stop Git Bash from rewriting container paths

root=$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))
# Same images as Compose and the API Dockerfile, so tests run against what the app runs.
postgres_image=$(grep -m1 -oE 'postgres:[^[:space:]]+' "$root/deploy/compose.yaml")
migrate_image=$(grep -m1 -oE 'migrate/migrate:[^[:space:]]+' "$root/deploy/compose.yaml")
go_image=$(grep -m1 -oE 'golang:[^[:space:]]+' "$root/apps/api/Dockerfile")
packages=${PKG:-./...}

name="daybook-test-$$-$RANDOM"
cleanup() {
  docker rm -f "$name-db" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create --internal "$name" >/dev/null
docker run -d --name "$name-db" --network "$name" --tmpfs /var/lib/postgresql \
  -e POSTGRES_USER=daybook -e POSTGRES_PASSWORD=daybook-test -e POSTGRES_DB=daybook_test "$postgres_image" >/dev/null

# TCP check: during first start the image runs a socket-only temporary server that would look ready too early.
for _ in $(seq 1 60); do
  docker exec "$name-db" pg_isready -h 127.0.0.1 -U daybook -d daybook_test >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$name-db" pg_isready -h 127.0.0.1 -U daybook -d daybook_test >/dev/null || { echo "test database did not start" >&2; exit 1; }

url() { echo "postgres://daybook:daybook-test@$name-db:5432/$1?sslmode=disable"; }
migrate() { # migrate <database> <migrate args...>
  docker run --rm --network "$name" -v "$root/apps/api/db/migrations:/migrations:ro" "$migrate_image" \
    -path=/migrations -database "$(url "$1")" "${@:2}" 2>&1
}
psql_in() { docker exec "$name-db" psql -v ON_ERROR_STOP=1 -q -U daybook -d "$@"; }
# up, then down 1 and up again, so the newest down migration is checked too. A bare down prompts.
for step in up "down 1" up; do
  out=$(migrate daybook_test $step) || { printf '%s\n' "$out" >&2; exit 1; }
done

# Roll back to 5 with a local account present: the empty database above never runs older down files against rows.
psql_in daybook_test -c 'CREATE DATABASE daybook_rollback'
out=$(migrate daybook_rollback up) || { printf '%s\n' "$out" >&2; exit 1; }
psql_in daybook_rollback -c "INSERT INTO users (created_at, email, display_name, password_hash) VALUES (now(), 'r@example.test', 'R', 'hash-r')"
# Rolling back past 000006 must be refused while a local account exists, since it would drop their credentials.
if out=$(migrate daybook_rollback goto 5); then echo "FAIL: rollback to 5 succeeded with a local account" >&2; exit 1; fi
printf '%s\n' "$out" | grep -q 'delete their credentials' || { printf 'FAIL: refusal lacks the credentials message:\n%s\n' "$out" >&2; exit 1; }
kept=$(psql_in daybook_rollback -At -c "SELECT email || '/' || password_hash FROM users")
[ "$kept" = 'r@example.test/hash-r' ] || { echo "FAIL: refused rollback changed the local account: '$kept'" >&2; exit 1; }
psql_in daybook_rollback -c 'SELECT 1 FROM sessions, account_tokens' >/dev/null || { echo "FAIL: refused rollback dropped sessions or account_tokens" >&2; exit 1; }
# Without local accounts the rollback succeeds and restores NOT NULL. 000007.down already ran, so the schema is at 6; clear the dirty flag.
psql_in daybook_rollback -c 'TRUNCATE users CASCADE'
out=$(migrate daybook_rollback force 6) || { printf '%s\n' "$out" >&2; exit 1; }
out=$(migrate daybook_rollback goto 5) || { printf 'FAIL: rollback to 5 without local accounts:\n%s\n' "$out" >&2; exit 1; }
nullable=$(psql_in daybook_rollback -At -c "SELECT is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='clerk_user_id'")
[ "$nullable" = NO ] || { echo "FAIL: clerk_user_id nullable after rollback to 5: '$nullable'" >&2; exit 1; }
version=$(migrate daybook_rollback version)
[ "$version" = 5 ] || { echo "FAIL: after rollback to 5, migrate version is '$version'" >&2; exit 1; }
out=$(migrate daybook_rollback up) || { printf 'FAIL: up after rollback:\n%s\n' "$out" >&2; exit 1; }

go_opts=()
go_run() {
  docker run --rm "${go_opts[@]}" -v "$root/apps/api:/src" -v daybook-gomod:/go/pkg/mod -v daybook-gocache:/root/.cache/go-build -w /src "$go_image" "$@"
}
# Modules download on the default network; the tests then run with no internet access.
go_run go mod download
# staticcheck runs here because fetching it needs the network. ST1005 is off: these error strings are the API's user-facing messages.
go_run go run honnef.co/go/tools/cmd/staticcheck@v0.8.2 -checks inherit,-ST1005 "$packages"
# gofmt reads each file with carriage returns removed: a Windows checkout holds CRLF, which gofmt -l would flag in every file.
unformatted=$(go_run sh -c 'for f in $(find . -name "*.go"); do tr -d "\r" < "$f" | gofmt -l 2>/dev/null | grep -q . && echo "$f"; done; true')
if [ -n "$unformatted" ]; then
  printf 'gofmt would change these files:\n%s\nFix with: MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src %s gofmt -w .\n' "$unformatted" "$go_image" >&2
  exit 1
fi

go_opts=(--network "$name" -e DAYBOOK_TEST_DATABASE_URL="$(url daybook_test)")
set +e
out=$(go_run sh -c 'go vet ./... && go test -count=1 -p 1 -v "$@"' sh "$@" "$packages" 2>&1)
code=$?
set -e

# Test failures print only the failing tests and their file:line messages; vet or build errors print in full.
if [ "$code" -ne 0 ] && ! printf '%s\n' "$out" | grep -q -- '--- FAIL'; then
  printf '%s\n' "$out"
else
  printf '%s\n' "$out" | grep -E '^(ok|FAIL|--- FAIL|--- SKIP|panic:)|^[[:space:]]+[^[:space:]]+\.go:[0-9]+:' || true
fi
passed=$(printf '%s\n' "$out" | grep -c -- '--- PASS' || true)
skipped=$(printf '%s\n' "$out" | grep -c -- '--- SKIP' || true)
echo "go tests: $passed passed, $skipped skipped (exit $code)"
# A database test that skips looks green everywhere; with a database provided it is a failure.
if printf '%s\n' "$out" | grep -q 'DATABASE_URL.*not set'; then
  echo "FAIL: database tests skipped although a test database was provided" >&2
  exit 1
fi
exit "$code"
