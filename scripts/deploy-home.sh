#!/usr/bin/env bash
set -eu
umask 077
cd "$(dirname "$0")/.."

dc() { docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml -f deploy/compose.home.yaml "$@"; }

state=data/deploy
stage= sha= cur= allow= auto= locked=

usage() { echo "usage: $0 --poll | $0 [--allow-migrations] <full sha>" >&2; exit 2; }
log() { echo "$(date -u +%FT%TZ) $*" >> "$state/deploy.log"; }
ping() { curl -fsS -m 10 --retry 3 --data-raw "$2" "$DAYBOOK_DEPLOY_PING_URL$1" >/dev/null || echo ping=failed; }
short() { git rev-parse --short=12 "$1"; }
die() { stage=$1; echo "$1" >&2; exit 1; }

set_version() {
  local v
  v=$(short "$1") || return 1
  [ "$(grep -c '^DAYBOOK_VERSION=' deploy/.env)" = 1 ] || return 1
  sed -i "s/^DAYBOOK_VERSION=.*/DAYBOOK_VERSION=$v/" deploy/.env
}

restore() { git checkout --quiet --detach "$cur" && set_version "$cur"; }
rollback() { restore && dc up -d --no-deps --force-recreate proxy && dc up -d --no-build; }

recover() {
  case $stage in
    checkout|build) if restore >/dev/null; then echo restored; else echo restore-failed; fi ;;
    up|health)
      if [ -n "$allow" ]; then echo needs-owner
      elif rollback >/dev/null; then echo rolled-back
      else echo rollback-failed
      fi ;;
    record) echo needs-owner ;;
    *) echo unchanged ;;
  esac
}

on_exit() {
  local rc=$? outcome
  if [ "$rc" -ne 0 ] && [ -n "$stage" ]; then
    outcome=$(recover)
    log "FAILED $stage $outcome ${sha:-none}"
    if [ -n "$auto" ] && [ -n "$sha" ]; then echo "$sha" > "$state/failed"; fi
    ping /fail "failed $stage $outcome"
    echo "failed $stage $outcome"
  fi
  if [ -n "$locked" ]; then rm -rf "$state/lock"; fi
  exit "$rc"
}

lock() {
  mkdir -p "$state"
  if ! mkdir "$state/lock" 2>/dev/null; then
    local pid
    pid=$(cat "$state/lock/pid" 2>/dev/null || true)
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then echo "another deploy is running"; exit 0; fi
    rm -rf "$state/lock"
    mkdir "$state/lock"
  fi
  locked=1
  echo $$ > "$state/lock/pid"
}

health() {
  local origin
  origin=$(grep -m1 '^DAYBOOK_ORIGIN=' deploy/.env | cut -d= -f2- | tr -d '"\r')
  for _ in $(seq 36); do
    if curl -fsS -m 10 "$origin/api/health" 2>/dev/null | grep -qF '"ok":true'; then
      docker run --rm --network host -v "$PWD/scripts:/s:ro" node:24-alpine node /s/ops-check.mjs "$origin" >/dev/null
      return
    fi
    sleep 5
  done
  return 1
}

cleanup() {
  local repo tag keep_new keep_old
  keep_new=$(short "$sha") keep_old=$(short "$cur")
  for repo in daybook-api daybook-web; do
    docker image ls --format '{{.Tag}}' "$repo" | tail -n +4 | while read -r tag; do
      case $tag in "$keep_new"|"$keep_old") ;; *) docker image rm "$repo:$tag" >/dev/null ;; esac
    done
  done
  docker builder prune -f >/dev/null
}

deploy() {
  sha=$1
  stage=check
  cur=$(cat "$state/current" 2>/dev/null) || die no-current
  git cat-file -e "$cur^{commit}" 2>/dev/null || die no-current
  git cat-file -e "$sha^{commit}" 2>/dev/null || die unknown-commit
  if [ "$sha" = "$cur" ]; then stage=; echo "already deployed"; return; fi
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die dirty-tree
  [ "$(grep -c '^DAYBOOK_VERSION=' deploy/.env)" = 1 ] || die env-version

  local list migrations=0
  list=$(git diff --name-only "$cur" "$sha" -- apps/api/db/migrations/)
  [ -z "$list" ] || migrations=$(printf '%s\n' "$list" | wc -l)
  migrations=$((migrations))
  if [ "$migrations" -gt 0 ] && [ -z "$allow" ]; then
    stage=
    echo "$sha" > "$state/held"
    log "HELD migrations=$migrations $sha"
    ping /fail "held migrations=$migrations"
    echo "held migrations=$migrations"
    return
  fi

  stage=backup
  echo backup
  bash scripts/backup-postgres.sh >/dev/null
  stage=checkout
  echo checkout
  git checkout --quiet --detach "$sha"
  set_version "$sha"
  stage=build
  echo build
  dc build --pull >/dev/null
  stage=up
  echo up
  dc up -d >/dev/null
  if ! git diff --quiet "$cur" "$sha" -- deploy/; then dc up -d --no-deps --force-recreate proxy >/dev/null; fi
  stage=health
  echo health
  health
  stage=record
  printf '%s\n' "$cur" > "$state/previous"
  printf '%s\n' "$sha" > "$state/current"
  rm -f "$state/held" "$state/failed"
  stage=
  cleanup || echo cleanup=failed
  log "OK $sha"
  ping "" "deployed $(short "$sha")"
  echo "deployed $(short "$sha")"
}

poll() {
  local hour target
  hour=$(TZ=Asia/Taipei date +%H)
  case $hour in 0[89]|1[0-9]|2[01]) ;; *) return ;; esac
  git fetch --quiet origin release/home
  target=$(git rev-parse FETCH_HEAD)
  [ "$target" != "$(cat "$state/current" 2>/dev/null)" ] || return 0
  [ "$target" != "$(cat "$state/held" 2>/dev/null)" ] || return 0
  [ "$target" != "$(cat "$state/failed" 2>/dev/null)" ] || return 0
  auto=1
  deploy "$target"
}

main() {
  case "$*" in
    --poll) ;;
    --allow-migrations\ *) [ $# -eq 2 ] || usage; allow=1; shift ;;
    *) [ $# -eq 1 ] || usage ;;
  esac
  case $1 in --poll) ;; *) case $1 in *[!0-9a-f]*|'') usage ;; esac; [ ${#1} -eq 40 ] || usage ;; esac
  : "${DAYBOOK_DEPLOY_PING_URL:?set DAYBOOK_DEPLOY_PING_URL}"
  trap on_exit EXIT
  lock
  if [ "$1" = --poll ]; then poll; else deploy "$1"; fi
}

main "$@"; exit
