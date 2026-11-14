#!/usr/bin/env bash
# Release built ON THE SERVER (for when you upload the source instead of using release.sh).
# Run as root from the unpacked source folder:
#   sudo bash deploy/server-release.sh
# Builds, copies the result to /opt/jm-board/releases/<timestamp>, installs production
# dependencies, switches `current`, restarts, and rolls back if /health does not answer in 30 s.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)"; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
REL="/opt/jm-board/releases/$STAMP"
cd "$SRC"

echo "== build (in $SRC)"
npm ci --no-audit --no-fund
npm run build

echo "== copy to $REL"
install -d -m 755 "$REL/apps/server" "$REL/apps/web" "$REL/packages/shared" "$REL/deploy"
cp package.json package-lock.json "$REL/"
cp apps/server/package.json "$REL/apps/server/"
cp -r apps/server/dist "$REL/apps/server/dist"
cp apps/web/package.json "$REL/apps/web/"
cp -r apps/web/dist "$REL/apps/web/dist"
cp packages/shared/package.json "$REL/packages/shared/"
cp deploy/*.sh "$REL/deploy/"
chmod +x "$REL"/deploy/*.sh
echo "$STAMP server-build" > "$REL/RELEASE"

echo "== production dependencies"
(cd "$REL" && npm ci --omit=dev -w @jm/server --no-audit --no-fund)
chown -R root:root "$REL"

echo "== switch and restart"
[ -L /opt/jm-board/current ] && readlink -f /opt/jm-board/current > /opt/jm-board/previous || true
ln -sfn "$REL" /opt/jm-board/current
systemctl restart jm-board

echo "== health check (30 s)"
for _ in $(seq 1 15); do
  if curl -fsS --max-time 3 http://127.0.0.1:3000/health >/dev/null; then
    ls -1dt /opt/jm-board/releases/* | tail -n +6 | xargs -r rm -rf
    echo "Release $STAMP is live."
    exit 0
  fi
  sleep 2
done
echo "!! /health failed: rolling back. See: journalctl -u jm-board -n 100"
bash "$REL/deploy/rollback.sh"
exit 1
