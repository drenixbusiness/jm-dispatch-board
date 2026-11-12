#!/usr/bin/env bash
# Watchdog (run every minute by jm-board-health.timer as root).
# Restarts jm-board if /health fails 3 times in a row (5 s apart).
set -u
URL="http://127.0.0.1:${PORT:-3000}/health"
for i in 1 2 3; do
  if curl -fsS --max-time 8 "$URL" >/dev/null 2>&1; then exit 0; fi
  sleep 5
done
logger -t jm-board-health "health check failed 3 times: restarting jm-board | /health 3 marta javob bermadi: jm-board qayta ishga tushirilmoqda"
systemctl restart jm-board
