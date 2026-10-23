#!/usr/bin/env bash
# Runs go vet and every Go test, including the PostgreSQL integration tests, against disposable databases.
# The databases live in tmpfs on an internal Docker network and are removed on exit.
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
docker exec "$name-db" psql -q -h 127.0.0.1 -U daybook -d daybook_test -c 'CREATE DATABASE daybook_migration_test' >/dev/null

url() { echo "postgres://daybook:daybook-test@$name-db:5432/$1?sslmode=disable"; }
for db in daybook_test daybook_migration_test; do
  out=$(docker run --rm --network "$name" -v "$root/apps/api/db/migrations:/migrations:ro" "$migrate_image" \
    -path=/migrations -database "$(url "$db")" up 2>&1) || { printf '%s\n' "$out" >&2; exit 1; }
done

go_opts=()
go_run() {
  docker run --rm "${go_opts[@]}" -v "$root/apps/api:/src" -v daybook-gomod:/go/pkg/mod -v daybook-gocache:/root/.cache/go-build -w /src "$go_image" "$@"
}
# Modules download on the default network; the tests then run with no internet access.
go_run go mod download

go_opts=(--network "$name" -e DAYBOOK_TEST_DATABASE_URL="$(url daybook_test)" -e DAYBOOK_MIGRATION_TEST_DATABASE_URL="$(url daybook_migration_test)")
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
# A database test that skips looks green everywhere; with databases provided it is a failure.
if printf '%s\n' "$out" | grep -q 'DATABASE_URL.*not set'; then
  echo "FAIL: database tests skipped although test databases were provided" >&2
  exit 1
fi
exit "$code"
