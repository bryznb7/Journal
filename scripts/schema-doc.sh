#!/usr/bin/env bash
set -euo pipefail
export MSYS_NO_PATHCONV=1

mode=${1:-check}
case "$mode" in
  check | write) ;;
  *) echo "usage: bash scripts/schema-doc.sh [check|write]" >&2; exit 2 ;;
esac

root=$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))
page="$root/docs/reference/database-schema.md"
postgres_image=$(grep -m1 -oE 'postgres:[^[:space:]]+' "$root/deploy/compose.yaml")
migrate_image=$(grep -m1 -oE 'migrate/migrate:[^[:space:]]+' "$root/deploy/compose.yaml")

name="nowment-schema-$$-$RANDOM"
fresh=$(mktemp)
current=$(mktemp)
cleanup() {
  docker rm -f "$name-db" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  rm -f "$fresh" "$current"
}
trap cleanup EXIT

docker network create --internal "$name" >/dev/null
docker run -d --name "$name-db" --network "$name" --tmpfs /var/lib/postgresql \
  -e POSTGRES_USER=nowment -e POSTGRES_PASSWORD=nowment-test -e POSTGRES_DB=nowment_schema "$postgres_image" >/dev/null
for _ in $(seq 1 60); do
  docker exec "$name-db" pg_isready -h 127.0.0.1 -U nowment -d nowment_schema >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$name-db" pg_isready -h 127.0.0.1 -U nowment -d nowment_schema >/dev/null || { echo "schema database did not start" >&2; exit 1; }
out=$(docker run --rm --network "$name" -v "$root/apps/api/db/migrations:/migrations:ro" "$migrate_image" \
  -path=/migrations -database "postgres://nowment:nowment-test@$name-db:5432/nowment_schema?sslmode=disable" up 2>&1) || { printf '%s\n' "$out" >&2; exit 1; }

{
  cat <<'PAGE'
# Database schema

Use this page to look up the tables, columns, constraints, indexes, triggers and functions the migrations leave behind.
`scripts/schema-doc.sh` writes it from a throwaway database, so change the migrations and not this page: run `bash scripts/schema-doc.sh write` after adding one.
What each migration added is in [Migrations](migrations.md), and which columns hold personal data is in the [personal data register](personal-data.md).

## Tables
PAGE
  docker exec -i "$name-db" psql -v ON_ERROR_STOP=1 -X -U nowment -d nowment_schema < "$root/scripts/schema-doc.sql"
} | tr -d '\r' > "$fresh"

if [ "$mode" = write ]; then
  cp "$fresh" "$page"
  echo "wrote docs/reference/database-schema.md"
  exit 0
fi
tr -d '\r' < "$page" > "$current" || { echo "docs/reference/database-schema.md is missing; run: bash scripts/schema-doc.sh write" >&2; exit 1; }
if ! diff -u "$current" "$fresh" >&2; then
  echo "docs/reference/database-schema.md is out of date with the migrations; run: bash scripts/schema-doc.sh write" >&2
  exit 1
fi
echo "docs/reference/database-schema.md matches the migrations"
