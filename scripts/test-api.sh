#!/usr/bin/env bash
set -euo pipefail
export MSYS_NO_PATHCONV=1

root=$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))
postgres_image=$(grep -m1 -oE 'postgres:[^[:space:]]+' "$root/deploy/compose.yaml")
migrate_image=$(grep -m1 -oE 'migrate/migrate:[^[:space:]]+' "$root/deploy/compose.yaml")
go_image=$(grep -m1 -oE 'golang:[^[:space:]]+' "$root/apps/api/Dockerfile")
packages=${PKG:-./...}

name="nowment-test-$$-$RANDOM"
cleanup() {
  docker rm -f "$name-db" "$name-others" "$name-auth-1" "$name-auth-2" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create --internal "$name" >/dev/null
docker run -d --name "$name-db" --network "$name" --tmpfs /var/lib/postgresql \
  -e POSTGRES_USER=nowment -e POSTGRES_PASSWORD=nowment-test -e POSTGRES_DB=nowment_test "$postgres_image" >/dev/null

for _ in $(seq 1 60); do
  docker exec "$name-db" pg_isready -h 127.0.0.1 -U nowment -d nowment_test >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$name-db" pg_isready -h 127.0.0.1 -U nowment -d nowment_test >/dev/null || { echo "test database did not start" >&2; exit 1; }

url() { echo "postgres://nowment:nowment-test@$name-db:5432/$1?sslmode=disable"; }
migrate() {
  docker run --rm --network "$name" -v "$root/apps/api/db/migrations:/migrations:ro" "$migrate_image" \
    -path=/migrations -database "$(url "$1")" "${@:2}" 2>&1
}
psql_in() { docker exec "$name-db" psql -v ON_ERROR_STOP=1 -q -U nowment -d "$@"; }
for step in up "down 1" up; do
  out=$(migrate nowment_test $step) || { printf '%s\n' "$out" >&2; exit 1; }
done

psql_in nowment_test -c 'CREATE DATABASE nowment_rollback'
out=$(migrate nowment_rollback up) || { printf '%s\n' "$out" >&2; exit 1; }
psql_in nowment_rollback -c "INSERT INTO users (created_at, email, display_name, password_hash) VALUES (now(), 'r@example.test', 'R', 'hash-r')"
if out=$(migrate nowment_rollback goto 5); then echo "FAIL: rollback to 5 succeeded with a local account" >&2; exit 1; fi
printf '%s\n' "$out" | grep -q 'delete their credentials' || { printf 'FAIL: refusal lacks the credentials message:\n%s\n' "$out" >&2; exit 1; }
kept=$(psql_in nowment_rollback -At -c "SELECT email || '/' || password_hash FROM users")
[ "$kept" = 'r@example.test/hash-r' ] || { echo "FAIL: refused rollback changed the local account: '$kept'" >&2; exit 1; }
psql_in nowment_rollback -c 'SELECT 1 FROM sessions, account_tokens' >/dev/null || { echo "FAIL: refused rollback dropped sessions or account_tokens" >&2; exit 1; }
psql_in nowment_rollback -c 'TRUNCATE users CASCADE'
out=$(migrate nowment_rollback force 6) || { printf '%s\n' "$out" >&2; exit 1; }
out=$(migrate nowment_rollback goto 5) || { printf 'FAIL: rollback to 5 without local accounts:\n%s\n' "$out" >&2; exit 1; }
nullable=$(psql_in nowment_rollback -At -c "SELECT is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='clerk_user_id'")
[ "$nullable" = NO ] || { echo "FAIL: clerk_user_id nullable after rollback to 5: '$nullable'" >&2; exit 1; }
version=$(migrate nowment_rollback version)
[ "$version" = 5 ] || { echo "FAIL: after rollback to 5, migrate version is '$version'" >&2; exit 1; }
out=$(migrate nowment_rollback up) || { printf 'FAIL: up after rollback:\n%s\n' "$out" >&2; exit 1; }

gomod=nowment-gomod
gocache=nowment-gocache
if [ -n "${NOWMENT_GO_CACHE:-}" ]; then
  gomod=$NOWMENT_GO_CACHE/mod
  gocache=$NOWMENT_GO_CACHE/build
  mkdir -p "$gomod" "$gocache"
fi
go_opts=()
go_run() {
  docker run --rm "${go_opts[@]}" -v "$root/apps/api:/src" -v "$gomod:/go/pkg/mod" -v "$gocache:/root/.cache/go-build" -w /src "$go_image" "$@"
}
go_run go mod download
go_run go run honnef.co/go/tools/cmd/staticcheck@v0.8.2 -checks inherit,-ST1005 "$packages"
unformatted=$(go_run sh -c 'for f in $(find . -name "*.go"); do tr -d "\r" < "$f" | gofmt -l 2>/dev/null | grep -q . && echo "$f"; done; true')
if [ -n "$unformatted" ]; then
  printf 'gofmt would change these files:\n%s\nFix with: MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/apps/api:/src" -w /src %s gofmt -w .\n' "$unformatted" "$go_image" >&2
  exit 1
fi

go_opts=(--network "$name" -e NOWMENT_TEST_DATABASE_URL="$(url nowment_test)")
rm -f "$root/apps/api/coverage.out"
if [ "$packages" = ./... ] && [ "$#" -eq 0 ]; then
  start_tests() {
    docker run -d --name "$name-$1" --network "$name" -e NOWMENT_TEST_DATABASE_URL="$(url "$2")" \
      -v "$root/apps/api:/src" -v "$gomod:/go/pkg/mod" -v "$gocache:/root/.cache/go-build" -w /src "$go_image" \
      go test -count=1 -p 1 -v -coverprofile=/tmp/coverage.out "${@:3}" >/dev/null
  }
  others=$(go_run go list ./... | tr -d '\r' | grep -v '/internal/auth$')
  for copy in nowment_test_1 nowment_test_2; do psql_in postgres -c "CREATE DATABASE $copy TEMPLATE nowment_test"; done
  first='^Test([A-O]|Password)'
  start_tests others nowment_test $others
  start_tests auth-1 nowment_test_1 -run "$first" ./internal/auth
  start_tests auth-2 nowment_test_2 -skip "$first" ./internal/auth
  code=0
  out=$(go_run go vet ./... 2>&1) || code=$?
  blocks=
  for run in others auth-1 auth-2; do
    status=$(docker wait "$name-$run")
    [ "$status" = 0 ] || code=$status
    out+=$'\n'$(docker logs "$name-$run" 2>&1)
    blocks+=$(docker cp "$name-$run:/tmp/coverage.out" - 2>/dev/null | tar -xO | grep -v '^mode:')$'\n' || { [ "$code" != 0 ] || code=1; }
  done
  printf 'mode: set\n%s' "$blocks" > "$root/apps/api/coverage.out"
else
  set +e
  out=$(go_run sh -c 'go vet ./... && go test -count=1 -p 1 -v "$@"' sh "$@" "$packages" 2>&1)
  code=$?
  set -e
fi

if [ "$code" -ne 0 ] && ! printf '%s\n' "$out" | grep -q -- '--- FAIL'; then
  printf '%s\n' "$out"
else
  printf '%s\n' "$out" | grep -E '^(ok|FAIL|--- FAIL|--- SKIP|panic:)|^[[:space:]]+[^[:space:]]+\.go:[0-9]+:' || true
fi
passed=$(printf '%s\n' "$out" | grep -c -- '--- PASS' || true)
skipped=$(printf '%s\n' "$out" | grep -c -- '--- SKIP' || true)
echo "go tests: $passed passed, $skipped skipped (exit $code)"
if printf '%s\n' "$out" | grep -q 'DATABASE_URL.*not set'; then
  echo "FAIL: database tests skipped although a test database was provided" >&2
  exit 1
fi
exit "$code"
