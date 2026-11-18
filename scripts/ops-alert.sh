#!/usr/bin/env bash
# Ten-minute health check for the production stack; pings Healthchecks.io, or its /fail URL when anything is wrong.
# Cron line (owner server, from the repository root):
#   */10 * * * * cd ~/daybook && . ~/.daybook-backup.env && bash scripts/ops-alert.sh >/dev/null 2>&1
# Needs DAYBOOK_ALERT_PING_URL; optional DAYBOOK_BACKUP_MAX_DISK_PCT (default 85).
# Prints counts only (errors, near_limit, test_keys, restarted, cert_days, disk_pct), never a log line or a value.
set -u
cd "$(dirname "$0")/.."

dc() { docker compose -f deploy/compose.yaml -f deploy/compose.prod.yaml "$@"; }
url=${DAYBOOK_ALERT_PING_URL:?set DAYBOOK_ALERT_PING_URL}
max=${DAYBOOK_BACKUP_MAX_DISK_PCT:-85}
fail=0
now=$(date +%s)

# Log lines from the last 11 minutes (cron runs every 10).
if window=$(dc logs --no-log-prefix --since 11m api 2>/dev/null); then
  errors=$(printf '%s\n' "$window" | grep -cF '"level":"ERROR"')
  near=$(printf '%s\n' "$window" | grep -cF 'email sending near daily limit')
  echo "errors=$errors"
  echo "near_limit=$near"
  if [ "$errors" -gt 0 ] || [ "$near" -gt 0 ]; then fail=1; fi
else
  echo logs=unreadable
  fail=1
fi

# Cloudflare's always-pass, always-fail and force-interactive test secrets in the running api container.
api=$(dc ps -q api 2>/dev/null | head -n 1)
if [ -n "$api" ] && env=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$api" 2>/dev/null); then
  keys=$(printf '%s\n' "$env" | grep -cE '^TURNSTILE_SECRET_KEY=[123]x0000000000000000000000000000000AA$')
  echo "test_keys=$keys"
  if [ "$keys" -gt 0 ]; then fail=1; fi
else
  echo test_keys=unreadable
  fail=1
fi

# Containers Docker restarted that started in the last 11 minutes (a deploy recreates them with RestartCount 0).
restarted=0
for id in $(dc ps -aq api web db proxy 2>/dev/null); do
  read -r count started < <(docker inspect -f '{{.RestartCount}} {{.State.StartedAt}}' "$id" 2>/dev/null)
  at=$(date -d "${started:-}" +%s 2>/dev/null) || at=0
  if [ "${count:-0}" -gt 0 ] && [ "$at" -ge $((now - 660)) ]; then restarted=$((restarted + 1)); fi
done
echo "restarted=$restarted"
if [ "$restarted" -gt 0 ]; then fail=1; fi

# Days left on the site certificate.
origin=$(grep -m1 '^DAYBOOK_ORIGIN=' deploy/.env 2>/dev/null | cut -d= -f2- | tr -d '"\r')
hostport=${origin#https://}
cert_days=
if [ "$hostport" != "$origin" ]; then
  hostport=${hostport%%/*}
  case $hostport in *:*) ;; *) hostport=$hostport:443 ;; esac
  end=$(openssl s_client -connect "$hostport" -servername "${hostport%:*}" </dev/null 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null)
  end_at=$(date -d "${end#notAfter=}" +%s 2>/dev/null) && [ -n "$end" ] && cert_days=$(((end_at - now) / 86400))
fi
if [ -n "$cert_days" ]; then
  echo "cert_days=$cert_days"
  if [ "$cert_days" -lt 14 ]; then fail=1; fi
else
  echo cert=unknown
  fail=1
fi

disk=$(df -P / | awk 'NR==2{sub("%","",$5); print $5}')
echo "disk_pct=$disk"
if [ -z "$disk" ] || [ "$disk" -gt "$max" ]; then fail=1; fi

if [ "$fail" -eq 0 ]; then target=$url; else target=$url/fail; fi
curl -fsS -m 10 --retry 3 "$target" >/dev/null
