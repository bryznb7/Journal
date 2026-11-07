#!/usr/bin/env bash
# Backs up the production Postgres (deploy/compose.yaml + deploy/compose.prod.yaml) from one consistent snapshot.
# Usage from the repository root:
#   bash scripts/backup-postgres.sh                 nightly: dump, restic copy, prune, disk check, OK line, heartbeat ping
#   bash scripts/backup-postgres.sh --dump-only DIR  dump and counts into DIR only (no log, restic, prune or ping)
#   bash scripts/backup-postgres.sh --check DUMP     restore DUMP into a throwaway container and diff with DUMP.counts
# Normal mode needs RESTIC_REPOSITORY (plus restic's password and backend variables) and DAYBOOK_BACKUP_PING_URL;
# optional DAYBOOK_BACKUP_KEEP_DAYS (default 7) and DAYBOOK_BACKUP_MAX_DISK_PCT (default 85).
# It never starts a stopped database: `exec` fails instead.
set -eu
umask 077
export MSYS_NO_PATHCONV=1 # stop Git Bash from rewriting container paths
cd "$(dirname "$0")/.."

usage() { echo "usage: $0 [--dump-only <dir> | --check <dump>]" >&2; exit 2; }
dc() { docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml "$@"; }

mode=normal dump= c= got= reason=
case $# in
  0) ;;
  2) case $1 in
       --dump-only) mode=dump-only; [ -d "$2" ] || usage ;;
       --check) mode=check; [ -f "$2" ] && [ -f "$2.counts" ] || usage ;;
       *) usage ;;
     esac ;;
  *) usage ;;
esac

on_exit() {
  rc=$?
  if [ -n "$dump" ]; then rm -f "$dump.partial" "$dump.counts.partial"; fi
  if [ -n "$c" ]; then docker rm -f -v "$c" >/dev/null 2>&1 || true; fi
  if [ -n "$got" ]; then rm -f "$got"; fi
  if [ "$mode" = normal ] && [ "$rc" -ne 0 ]; then
    mkdir -p data/backups
    echo "$(date -u +%FT%TZ) FAILED ${reason:-exit $rc}" >> data/backups/backup.log
    if [ -n "${DAYBOOK_BACKUP_PING_URL:-}" ]; then curl -fsS -m 10 "$DAYBOOK_BACKUP_PING_URL/fail" >/dev/null || true; fi
    exit 1
  fi
  exit "$rc"
}
trap on_exit EXIT

# Writes $dump and $dump.counts into $1. pg_dump and db-counts.sql read one exported snapshot, held open by a psql coprocess.
snapshot_dump() {
  dump=$1/daybook-$(date -u +%Y%m%d-%H%M%S).dump
  coproc PSQL { dc exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -q -v ON_ERROR_STOP=1'; }
  local pid=$PSQL_PID wfd=${PSQL[1]} rfd=${PSQL[0]} snap line end=
  printf 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n' >&"$wfd"
  read -r -t 60 snap <&"$rfd"
  case $snap in *[!0-9A-Fa-f-]*|'') reason="no snapshot"; exit 1 ;; esac
  dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --snapshot="$1"' sh "$snap" > "$dump.partial"
  { cat scripts/db-counts.sql; printf '\\echo __end__\n'; } >&"$wfd"
  while IFS= read -r -t 60 line <&"$rfd"; do
    if [ "$line" = __end__ ]; then end=1; break; fi
    printf '%s\n' "$line"
  done > "$dump.counts.partial"
  [ -n "$end" ] || { reason="counts timed out"; exit 1; }
  IFS= read -r line < "$dump.counts.partial" || line=
  case $line in migration\|*) ;; *) reason="counts missing migration line"; exit 1 ;; esac
  printf 'COMMIT;\n\\q\n' >&"$wfd"
  wait "$pid"
  mv "$dump.partial" "$dump"
  mv "$dump.counts.partial" "$dump.counts"
}

case $mode in
  dump-only)
    snapshot_dump "$2"
    echo "$dump"
    ;;

  check)
    reason="check"
    img=$(docker compose -f deploy/compose.yaml config --images | grep -m1 '^postgres:') || { echo "no postgres image in deploy/compose.yaml" >&2; exit 1; }
    c=daybook-check-$$
    docker run -d --name "$c" --network none -e POSTGRES_USER=daybook -e POSTGRES_PASSWORD=check -e POSTGRES_DB=daybook "$img" >/dev/null
    # TCP check: during first start the image runs a socket-only temporary server that would look ready too early.
    for _ in $(seq 1 60); do
      docker exec "$c" pg_isready -h 127.0.0.1 -U daybook -d daybook >/dev/null 2>&1 && break
      sleep 1
    done
    docker exec "$c" pg_isready -h 127.0.0.1 -U daybook -d daybook >/dev/null || { echo "check database did not start" >&2; exit 1; }
    docker exec -i "$c" pg_restore -U daybook -d daybook --exit-on-error --no-owner --no-acl < "$2"
    got=$(mktemp)
    docker exec -i "$c" psql -U daybook -d daybook -At -v ON_ERROR_STOP=1 < scripts/db-counts.sql > "$got"
    if diff <(tr -d '\r' < "$2.counts") <(tr -d '\r' < "$got"); then echo "counts match"; else exit 1; fi
    ;;

  normal)
    reason="config"
    : "$RESTIC_REPOSITORY" "$DAYBOOK_BACKUP_PING_URL"
    KEEP=${DAYBOOK_BACKUP_KEEP_DAYS:-7}
    MAX=${DAYBOOK_BACKUP_MAX_DISK_PCT:-85}
    case $KEEP in ''|*[!0-9]*) reason="DAYBOOK_BACKUP_KEEP_DAYS is not an integer"; exit 1 ;; esac
    case $MAX in ''|*[!0-9]*) reason="DAYBOOK_BACKUP_MAX_DISK_PCT is not an integer"; exit 1 ;; esac
    mkdir -p data/backups
    reason="dump"
    snapshot_dump data/backups
    reason="restic"
    restic backup "$dump" "$dump.counts"
    restic forget --group-by host --keep-daily 14 --keep-weekly 8 --prune
    reason="prune"
    find data/backups -maxdepth 1 -name 'daybook-*.dump*' -mtime +"$KEEP" -delete
    reason="disk"
    used=$(df -P / | awk 'NR==2{sub("%","",$5); print $5}')
    [ "$used" -le "$MAX" ] || { reason="disk over $MAX% ($used%)"; exit 1; }
    reason="log"
    echo "$(date -u +%FT%TZ) OK $(basename "$dump") $(sha256sum "$dump" | cut -d' ' -f1)" >> data/backups/backup.log
    reason="ping"
    curl -fsS -m 10 --retry 3 "$DAYBOOK_BACKUP_PING_URL" >/dev/null
    ;;
esac
