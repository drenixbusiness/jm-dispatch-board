#!/usr/bin/env bash
# Daily SQLite backup (online, safe while the server runs). Keeps 14 days.
# Run by jm-board-backup.timer as the jm-board user.
set -euo pipefail
DATA_DIR="${DATA_DIR:-/var/lib/jm-board}"
DEST="${BACKUP_DIR:-/var/lib/jm-board/backups}"
mkdir -p "$DEST"
chmod 700 "$DEST"
STAMP="$(date +%F)"
/usr/bin/node /opt/jm-board/current/apps/server/dist/tools/backup.js "$DATA_DIR/jm-board.db" "$DEST/jm-board-$STAMP.db"
find "$DEST" -name 'jm-board-*.db' -type f -mtime +14 -delete
echo "backup ok: $DEST/jm-board-$STAMP.db"
