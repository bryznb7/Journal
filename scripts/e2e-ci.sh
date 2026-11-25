#!/usr/bin/env bash
# End-to-end tests on a throwaway Compose project: builds the stack, signs up a fresh account through Mailpit,
# runs every Playwright test with the production build behind Caddy, then deletes the project and its volumes.
# Usage from the repository root: bash scripts/e2e-ci.sh [playwright args]
# Needs Docker, Node, `npm --prefix apps/web ci` and `npx --prefix apps/web playwright install --with-deps chromium`.
# It never touches the daybook-self stack: project daybook-e2e, its own volumes, ports 4318 and 8025 on loopback.
set -euo pipefail
cd "$(dirname "$0")/.."

project=daybook-e2e
origin=http://127.0.0.1:4318
contact=help@example.test
env_file=$(mktemp)
compose() { docker compose -p "$project" -f deploy/compose.yaml "$@"; }
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --no-color --tail 200 api web proxy >&2 || true; fi
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$env_file"
  exit "$status"
}
trap cleanup EXIT

if docker ps --format '{{.Names}}' | grep -q '^daybook-self-'; then
  echo "The daybook-self stack is running and holds ports 4318 and 8025; stop it first." >&2
  exit 1
fi

DAYBOOK_CONTACT_EMAIL=$contact compose up -d --build --wait
node scripts/e2e-account.mjs --origin "$origin" --mailpit http://127.0.0.1:8025 --out apps/web/.auth/e2e.json --env-out "$env_file"
set -a; . "$env_file"; set +a

cd apps/web
# No trailing slash: the specs send this value as the Origin header.
DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_BASE_URL="$origin" DAYBOOK_E2E_STORAGE_STATE=.auth/e2e.json DAYBOOK_E2E_EXPECT_CONTACT=$contact \
  npx playwright test --trace off "$@"
