#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

parts=(checks scripts web go)
usage() {
  echo "usage: bash scripts/ci.sh [--fast | --part $(IFS='|'; echo "${parts[*]}")]" >&2
  exit 2
}

fast=false
case "${1:-}" in
  --fast)
    [ $# -eq 1 ] || usage
    fast=true
    ;;
  --part)
    [ $# -eq 2 ] && [[ $2 =~ ^[a-z]+$ && " ${parts[*]} " == *" $2 "* ]] || usage
    parts=("$2")
    ;;
  "") ;;
  *) usage ;;
esac

step() { printf '\n== %s ==\n' "$1"; }

if [[ " ${parts[*]} " =~ \ (checks|web)\  ]] && [ ! -d apps/web/node_modules ]; then
  echo "apps/web/node_modules is missing; run: npm --prefix apps/web ci" >&2
  exit 1
fi

docker_up=true
if ! docker info >/dev/null 2>&1; then
  docker_up=false
  if ! $fast; then
    echo "Docker is not reachable; start Docker Desktop (workflow lint, prose lint, the Go tests, sqlc drift, the schema reference and the production overlay check need it)." >&2
    exit 1
  fi
fi

COVERAGE_SINCE=$(date +%s)
export COVERAGE_SINCE

secret_scan() {
  step "secret scan (gitleaks)"
  if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
    echo "this clone is shallow, so the secret scan would miss history; run: git fetch --unshallow" >&2
    exit 1
  fi
  repo_dir=$(pwd -W 2>/dev/null || pwd)
  git_dir=$(cd "$(git rev-parse --git-common-dir)" && (pwd -W 2>/dev/null || pwd))
  head=$(git rev-parse HEAD)
  scan_range="$head --tags --remotes"
  scanned=" [1-9][0-9]* commits scanned"
  if $fast; then
    scan_range="$head --not --tags --remotes"
    scanned=" [0-9]+ commits scanned"
  fi
  gitleaks_args=(git /gitdir "--log-opts=$scan_range" --redact --no-banner --no-color --verbose --exit-code 1)
  if [ -f .gitleaks.toml ]; then gitleaks_args+=(--config /repo/.gitleaks.toml); fi
  if [ -f .gitleaksignore ]; then gitleaks_args+=(--gitleaks-ignore-path /repo/.gitleaksignore); fi
  scan_status=0
  scan=$(MSYS_NO_PATHCONV=1 docker run --rm -v "$repo_dir:/repo:ro" -v "$git_dir:/gitdir:ro" ghcr.io/gitleaks/gitleaks:v8.30.1 "${gitleaks_args[@]}" 2>&1) || scan_status=$?
  printf '%s\n' "$scan"
  if [ "$scan_status" != 0 ]; then
    exit 1
  fi
  if grep -q ' ERR ' <<<"$scan" || ! grep -qE "$scanned" <<<"$scan"; then
    echo "gitleaks did not read every commit it was given" >&2
    exit 1
  fi
}

production_overlay() {
  step "production overlay"
  overlay_env=$(mktemp)
  trap 'rm -f "$overlay_env"' EXIT
  api_digest="sha256:$(printf '%064d' 0 | tr 0 a)"
  web_digest="sha256:$(printf '%064d' 0 | tr 0 b)"
  write_overlay_env() {
    printf '%s\n' POSTGRES_PASSWORD=x NOWMENT_ORIGIN=https://nowment.example.test NOWMENT_SIGNUP_ALLOWLIST=open \
      NOWMENT_VERSION=0123456789ab "NOWMENT_API_DIGEST=$1" "NOWMENT_WEB_DIGEST=$web_digest" > "$overlay_env"
  }
  overlay() { docker compose --env-file "$overlay_env" -f deploy/compose.yaml -f deploy/compose.prod.yaml "$@"; }
  write_overlay_env "$api_digest"
  images=$(overlay config --images | tr -d '\r')
  echo "$images"
  if ! grep -qxF "ghcr.io/bryznb7/nowment-api:0123456789ab@$api_digest" <<<"$images" \
    || ! grep -qxF "ghcr.io/bryznb7/nowment-web:0123456789ab@$web_digest" <<<"$images" \
    || [ "$(grep -cE 'daybook|nowment' <<<"$images")" != 2 ]; then
    echo "the production overlay must run only the two ghcr.io release images, by digest" >&2
    exit 1
  fi
  write_overlay_env ""
  if err=$(overlay config -q 2>&1); then
    echo "the production overlay loaded with NOWMENT_API_DIGEST empty" >&2
    exit 1
  fi
  if ! grep -q NOWMENT_API_DIGEST <<<"$err"; then
    echo "$err" >&2
    echo "config -q failed, but not because NOWMENT_API_DIGEST is empty" >&2
    exit 1
  fi
}

part_checks() {
  secret_scan

  step "root tests"
  npm run test:root

  step "workflow lint (actionlint)"
  MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/repo" -w /repo rhysd/actionlint:1.7.12

  step "prose lint (vale)"
  bash scripts/prose.sh

  production_overlay

  step "sqlc drift"
  MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff

  step "database schema reference"
  bash scripts/schema-doc.sh

  step "web production build"
  npm --prefix apps/web run build
}

part_scripts() {
  step "Windows script tests"
  npm run test:windows
}

part_web() {
  step "web type-check, ESLint and unit tests"
  npm --prefix apps/web test

  step "web coverage"
  node scripts/coverage.mjs --web-only
}

part_go() {
  step "staticcheck + go vet + go test (scripts/test-api.sh)"
  bash scripts/test-api.sh

  step "Go coverage"
  node scripts/coverage.mjs --go-only
}

if $fast; then
  if $docker_up; then
    secret_scan
  else
    echo "Docker is not reachable, so the new commits are not scanned for secrets." >&2
  fi
  step "npm test (root + web unit tests)"
  npm test
  step "web coverage"
  node scripts/coverage.mjs --web-only
  printf '\nci (fast): passed\n'
  exit 0
fi

for part in "${parts[@]}"; do
  "part_$part"
done
printf '\nci: %s passed\n' "${parts[*]}"
