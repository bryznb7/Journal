#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/docker-up.sh

image=jdkato/vale:v3.33.1@sha256:730cdabcecbf5f24705abd86daca6044a0a9ad6cdcb70b65351ffd44d9b23c12
repo_dir=$(pwd -W 2>/dev/null || pwd)

vale() {
  MSYS_NO_PATHCONV=1 docker run --rm -i --network none -v "$repo_dir:/repo:ro" -w /repo -e VALE_STYLES_PATH=/tmp/styles \
    --entrypoint sh "$image" -c 'mkdir /tmp/styles && cp -r .vale/config /tmp/styles/ && unzip -q .vale/Google-0.8.0.zip -d /tmp/styles && exec vale --no-exit --output line "$@"' vale "$@"
}

canary=$(printf '# Canary\n\nThe server will restart.\n' | vale --ext=.md)
if ! grep -q 'Google\.Will' <<<"$canary"; then
  printf '%s\n' "$canary" >&2
  echo "vale missed the known fault in the canary, so it checks nothing" >&2
  exit 1
fi

mapfile -t files < <(git ls-files -- README.md SECURITY.md CODING_STANDARDS.md docs/CODEBASE.md docs/tutorials docs/how-to docs/reference docs/explanation | grep '\.md$')
if [ "${#files[@]}" -lt 5 ]; then
  echo "found no pages to lint" >&2
  exit 1
fi
findings=$(vale "${files[@]}")
if [ -n "$findings" ]; then
  printf '%s\n' "$findings"
  exit 1
fi
echo "prose: ${#files[@]} pages follow the enabled Google style rules"
