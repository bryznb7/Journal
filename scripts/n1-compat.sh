#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
unset $(git rev-parse --local-env-vars)
root=$PWD

usage() {
  echo "usage: bash scripts/n1-compat.sh --previous <ref> [--release-env <file>]" >&2
  exit 2
}

previous=
release_env=
while [ $# -gt 0 ]; do
  case "$1" in
    --previous)
      [ $# -ge 2 ] || usage
      previous=$2
      shift 2
      ;;
    --release-env)
      [ $# -ge 2 ] || usage
      release_env=$2
      shift 2
      ;;
    *) usage ;;
  esac
done
[ -n "$previous" ] || usage

if [ -n "$release_env" ]; then
  if [ ! -f "$release_env" ]; then
    echo "n1-compat: --release-env $release_env is not a file" >&2
    exit 1
  fi
  release_env="$(cd "$(dirname "$release_env")" && pwd)/$(basename "$release_env")"
fi

if ! commit=$(git rev-parse --verify --quiet "$previous^{commit}"); then
  echo "n1-compat: $previous does not name a commit in this repository" >&2
  exit 1
fi

tmp=$(mktemp -d)
tree="$tmp/previous"
cleanup() {
  status=$?
  git -C "$root" worktree remove --force "$tree" >/dev/null 2>&1 || true
  rm -rf "$tmp"
  git -C "$root" worktree prune || true
  exit "$status"
}
trap cleanup EXIT

git worktree add --detach "$tree" "$commit"
rm -rf "$tree/apps/api/db/migrations"
cp -R apps/api/db/migrations "$tree/apps/api/db/migrations"
echo "n1-compat: running $previous ($commit) on this checkout's migrations"

npm --prefix "$tree/apps/web" ci
npx --prefix "$tree/apps/web" playwright install chromium

e2e_status=0
if [ -z "$release_env" ]; then
  echo "building $previous from source: no release.env was given"
  bash "$tree/scripts/e2e-ci.sh" || e2e_status=$?
elif ! grep -q DAYBOOK_E2E_RELEASE_ENV "$tree/scripts/e2e-ci.sh"; then
  echo "building $previous from source: it predates release overlays"
  bash "$tree/scripts/e2e-ci.sh" || e2e_status=$?
else
  DAYBOOK_E2E_RELEASE_ENV=$release_env bash "$tree/scripts/e2e-ci.sh" || e2e_status=$?
fi

if [ "$e2e_status" -ne 0 ] && [ -d "$tree/apps/web/test-results" ]; then
  mkdir -p apps/web/test-results
  cp -R "$tree/apps/web/test-results/." apps/web/test-results/
  echo "n1-compat: copied $previous's failure traces to apps/web/test-results/" >&2
fi
exit "$e2e_status"
