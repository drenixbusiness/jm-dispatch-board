#!/usr/bin/env bash
# Switch back to the previous release and restart (on the server, as root):
#   sudo /opt/jm-board/current/deploy/rollback.sh [release-dir]
set -euo pipefail
TARGET="${1:-$(cat /opt/jm-board/previous 2>/dev/null || true)}"
CURRENT="$(readlink -f /opt/jm-board/current || true)"
if [ -z "$TARGET" ] || [ "$TARGET" = "$CURRENT" ]; then
  # Newest release that is not the current one.
  TARGET="$(ls -1dt /opt/jm-board/releases/* | grep -vx "$CURRENT" | head -n 1 || true)"
fi
[ -n "$TARGET" ] && [ -d "$TARGET" ] || { echo "No previous release found"; exit 1; }
ln -sfn "$TARGET" /opt/jm-board/current
systemctl restart jm-board
sleep 5
if curl -fsS --max-time 5 http://127.0.0.1:3000/health >/dev/null; then
  echo "Rolled back to $TARGET"
else
  echo "Rolled back to $TARGET, but /health does not answer yet: check journalctl -u jm-board"
  exit 1
fi
