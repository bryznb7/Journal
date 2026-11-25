#!/usr/bin/env bash
# Local CI: every Daybook check, in order, stopping at the first failure. No agents, no tokens.
# Usage from the repository root in Git Bash: bash scripts/ci.sh [--fast]
#   --fast  only npm test (root workflow/skill tests + web type-check, ESLint and unit tests); what the pre-push hook runs.
# The full run also needs Docker (Go tests and sqlc drift run in containers) and builds the web app.
set -euo pipefail
cd "$(dirname "$0")/.."

fast=false
case "${1:-}" in
  --fast) fast=true ;;
  "") ;;
  *) echo "usage: bash scripts/ci.sh [--fast]" >&2; exit 2 ;;
esac

step() { printf '\n== %s ==\n' "$1"; }

if [ ! -d apps/web/node_modules ]; then
  echo "apps/web/node_modules is missing; run: npm --prefix apps/web ci" >&2
  exit 1
fi

step "npm test (root + web unit tests)"
npm test

if $fast; then
  printf '\nci (fast): passed\n'
  exit 0
fi

if ! docker info >/dev/null 2>&1; then
  echo "Docker is not reachable; start Docker Desktop (the Go tests and sqlc drift check need it)." >&2
  exit 1
fi

step "staticcheck + go vet + go test (scripts/test-api.sh)"
bash scripts/test-api.sh

step "sqlc drift"
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd)/apps/api:/src" -w /src/db sqlc/sqlc:1.31.1 diff

step "web production build"
npm --prefix apps/web run build

printf '\nci: all checks passed\n'
