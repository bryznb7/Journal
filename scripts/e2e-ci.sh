#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD

project=nowment-e2e
origin=http://localhost:24318
mailpit=http://127.0.0.1:24319
contact=help@example.test
notice="Saving is slow right now. Your writing stays on this device and saves when it can."
compose_files=(-f "$root/deploy/compose.yaml" -f "$root/deploy/compose.e2e.yaml")
up_args=(up -d --build --wait)

if [ -n "${NOWMENT_E2E_RELEASE_ENV:-}" ]; then
  if [ ! -f "$NOWMENT_E2E_RELEASE_ENV" ]; then
    echo "NOWMENT_E2E_RELEASE_ENV does not name a file" >&2
    exit 1
  fi
  seen=" "
  number=0
  while IFS= read -r line || [ -n "$line" ]; do
    number=$((number + 1))
    line=${line%$'\r'}
    case "$line" in
      NOWMENT_VERSION=*) shape='^[0-9a-f]{12}$' ;;
      NOWMENT_API_DIGEST=* | NOWMENT_WEB_DIGEST=*) shape='^sha256:[0-9a-f]{64}$' ;;
      *)
        echo "release.env line $number is not NOWMENT_VERSION, NOWMENT_API_DIGEST or NOWMENT_WEB_DIGEST" >&2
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
  done < "$NOWMENT_E2E_RELEASE_ENV"
  for key in NOWMENT_VERSION NOWMENT_API_DIGEST NOWMENT_WEB_DIGEST; do
    if [[ $seen != *" $key "* ]]; then
      echo "release.env lacks $key" >&2
      exit 1
    fi
  done
  compose_files+=(-f "$root/deploy/compose.release.yaml")
  up_args=(up -d --wait)
fi

unset COMPOSE_ENV_FILES
export COMPOSE_DISABLE_ENV_FILE=1
auth=$root/apps/web/.auth
compose() { docker compose -p "$project" "${compose_files[@]}" "$@"; }

if [ "${1:-}" = images ]; then
  if [ $# -ne 1 ] || [ -n "${NOWMENT_E2E_RELEASE_ENV:-}" ]; then
    echo "usage: bash scripts/e2e-ci.sh images, without NOWMENT_E2E_RELEASE_ENV" >&2
    exit 2
  fi
  compose pull --quiet --ignore-buildable &
  pull=$!
  compose build --quiet
  wait "$pull"
  exit 0
fi

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --no-color --tail 200 api web proxy >&2 || true; fi
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$auth"/e2e-*.env
  exit "$status"
}
trap cleanup EXIT

export NOWMENT_LEGAL_OPERATOR="Example Operator" NOWMENT_LEGAL_REGION="Example Region" NOWMENT_LEGAL_HOST="Example Host" \
  NOWMENT_LEGAL_BACKUP_PROVIDER="Example Backups" NOWMENT_LEGAL_EMAIL_PROVIDER="Mailpit" \
  NOWMENT_LEGAL_GOVERNING_LAW="the laws of Example" NOWMENT_LEGAL_EFFECTIVE_DATE=2026-12-01
NOWMENT_FLAGS="$(node scripts/flags.mjs all)"
export NOWMENT_FLAGS
export NOWMENT_NOTICE=$notice
NOWMENT_ORIGIN=$origin NOWMENT_CONTACT_EMAIL=$contact compose "${up_args[@]}"
mkdir -p "$auth"
accounts=
for worker in 0 1 2 3; do
  account=.auth/e2e-$worker
  echo "NOWMENT_E2E_STORAGE_STATE=$account.json" > "apps/web/$account.env"
  node scripts/e2e-account.mjs --origin "$origin" --mailpit "$mailpit" --out "apps/web/$account.json" --env-out "apps/web/$account.env"
  accounts+=${accounts:+,}$account.env
done

cd apps/web
NOWMENT_E2E_ALLOW_RESTORE=1 NOWMENT_E2E_BASE_URL="$origin" NOWMENT_E2E_ACCOUNTS="$accounts" NOWMENT_E2E_EXPECT_CONTACT=$contact NOWMENT_E2E_EXPECT_NOTICE="$notice" \
  npx playwright test "$@"
