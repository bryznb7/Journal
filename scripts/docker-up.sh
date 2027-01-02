#!/usr/bin/env bash
set -euo pipefail

up() { docker info >/dev/null 2>&1; }

if up; then exit 0; fi
if ! command -v docker >/dev/null 2>&1; then
  echo "docker-up: Docker is not installed here" >&2
  exit 1
fi

log=$(mktemp)
fail() {
  tail -n 5 "$log" >&2
  echo "docker-up: Docker did not start" >&2
  exit 1
}
echo "docker-up: Docker is not running; starting it" >&2
if docker desktop status >/dev/null 2>&1 || docker desktop version >/dev/null 2>&1; then
  docker desktop start >"$log" 2>&1 || fail
elif [ -x "${PROGRAMFILES:-/nowhere}/Docker/Docker/Docker Desktop.exe" ]; then
  "$PROGRAMFILES/Docker/Docker/Docker Desktop.exe" >"$log" 2>&1 &
elif [ "$(uname -s)" = Darwin ]; then
  open -a Docker >"$log" 2>&1 || fail
elif [ "$(id -u)" = 0 ] && command -v dockerd >/dev/null 2>&1; then
  nohup dockerd >"$log" 2>&1 </dev/null &
else
  echo "docker-up: no way to start Docker here" >"$log"
  fail
fi

deadline=$((SECONDS + ${NOWMENT_DOCKER_WAIT:-120}))
until up; do
  if [ "$SECONDS" -ge "$deadline" ]; then fail; fi
  sleep 1
done
echo "docker-up: Docker is running" >&2
