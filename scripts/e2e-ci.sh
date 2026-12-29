#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD

project=nowment-e2e
origin=http://localhost:4318
contact=help@example.test
notice="Saving is slow right now. Your writing stays on this device and saves when it can."
compose_files=(-f "$root/deploy/compose.yaml")
up_args=(up -d --build --wait)

if [ -n "${DAYBOOK_E2E_RELEASE_ENV:-}" ]; then
  if [ ! -f "$DAYBOOK_E2E_RELEASE_ENV" ]; then
    echo "DAYBOOK_E2E_RELEASE_ENV does not name a file" >&2
    exit 1
  fi
  seen=" "
  number=0
  while IFS= read -r line || [ -n "$line" ]; do
    number=$((number + 1))
    line=${line%$'\r'}
    case "$line" in
      DAYBOOK_VERSION=*) shape='^[0-9a-f]{12}$' ;;
      DAYBOOK_API_DIGEST=* | DAYBOOK_WEB_DIGEST=*) shape='^sha256:[0-9a-f]{64}$' ;;
      *)
        echo "release.env line $number is not DAYBOOK_VERSION, DAYBOOK_API_DIGEST or DAYBOOK_WEB_DIGEST" >&2
        exit 1
        ;;
    esac
    key=${line%%=*}
    value=${line#*=}
    if [[ $seen == *" $key "* ]]; then
      echo "release.env line $number repeats $key" >&2
      exit 1
    fi
    if ! [[ $value =~ $shape ]]; then
      echo "release.env line $number does not hold a valid $key" >&2
      exit 1
    fi
    seen+="$key "
    export "$key=$value"
  done < "$DAYBOOK_E2E_RELEASE_ENV"
  for key in DAYBOOK_VERSION DAYBOOK_API_DIGEST DAYBOOK_WEB_DIGEST; do
    if [[ $seen != *" $key "* ]]; then
      echo "release.env lacks $key" >&2
      exit 1
    fi
  done
  compose_files+=(-f "$root/deploy/compose.release.yaml")
  up_args=(up -d --wait)
fi

env_file=$(mktemp)
compose() { docker compose -p "$project" "${compose_files[@]}" "$@"; }
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --no-color --tail 200 api web proxy >&2 || true; fi
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$env_file"
  exit "$status"
}
trap cleanup EXIT

names=$(docker ps --format '{{.Names}}')
for self in nowment-self daybook-self; do
  if grep -q "^$self-" <<<"$names"; then
    echo "The $self stack is running and holds ports 4318 and 8025; stop it first." >&2
    exit 1
  fi
done

export DAYBOOK_LEGAL_OPERATOR="Example Operator" DAYBOOK_LEGAL_REGION="Example Region" DAYBOOK_LEGAL_HOST="Example Host" \
  DAYBOOK_LEGAL_BACKUP_PROVIDER="Example Backups" DAYBOOK_LEGAL_EMAIL_PROVIDER="Mailpit" \
  DAYBOOK_LEGAL_GOVERNING_LAW="the laws of Example" DAYBOOK_LEGAL_EFFECTIVE_DATE=2026-12-01
DAYBOOK_FLAGS="$(node scripts/flags.mjs all)"
export DAYBOOK_FLAGS
export DAYBOOK_NOTICE=$notice
DAYBOOK_ORIGIN=$origin DAYBOOK_CONTACT_EMAIL=$contact compose "${up_args[@]}"
node scripts/e2e-account.mjs --origin "$origin" --mailpit http://127.0.0.1:8025 --out apps/web/.auth/e2e.json --env-out "$env_file"
set -a; . "$env_file"; set +a

cd apps/web
DAYBOOK_E2E_ALLOW_RESTORE=1 DAYBOOK_E2E_BASE_URL="$origin" DAYBOOK_E2E_STORAGE_STATE=.auth/e2e.json DAYBOOK_E2E_EXPECT_CONTACT=$contact DAYBOOK_E2E_EXPECT_NOTICE="$notice" \
  npx playwright test "$@"
