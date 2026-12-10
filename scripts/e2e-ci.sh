#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD

project=daybook-e2e
origin=http://localhost:4318
contact=help@example.test
env_file=$(mktemp)
compose() { docker compose -p "$project" -f "$root/deploy/compose.yaml" "$@"; }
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

export DAYBOOK_LEGAL_OPERATOR="Example Operator" DAYBOOK_LEGAL_REGION="Example Region" DAYBOOK_LEGAL_HOST="Example Host" \
  DAYBOOK_LEGAL_BACKUP_PROVIDER="Example Backups" DAYBOOK_LEGAL_EMAIL_PROVIDER="Mailpit" \
  DAYBOOK_LEGAL_GOVERNING_LAW="the laws of Example" DAYBOOK_LEGAL_EFFECTIVE_DATE=2026-12-01
DAYBOOK_ORIGIN=$origin DAYBOOK_CONTACT_EMAIL=$contact compose up -d --build --wait
node scripts/e2e-account.mjs --origin "$origin" --mailpit http://127.0.0.1:8025 --out apps/web/.auth/e2e.json --env-out "$env_file"
set -a; . "$env_file"; set +a

cd apps/web
DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_BASE_URL="$origin" DAYBOOK_E2E_STORAGE_STATE=.auth/e2e.json DAYBOOK_E2E_EXPECT_CONTACT=$contact \
  npx playwright test --trace off "$@"
