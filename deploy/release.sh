#!/usr/bin/env bash
# Release: build locally, upload to /opt/jm-board/releases/<timestamp>, install production
# dependencies ON THE SERVER (better-sqlite3 and argon2 are native modules and must be built for
# the server's OS and CPU), switch the `current` symlink, restart, and roll back automatically
# if /health does not answer within 30 s.
#   deploy/release.sh user@server
# The SSH user needs sudo on the server.
set -euo pipefail
TARGET="${1:?usage: deploy/release.sh user@server}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
REL="/opt/jm-board/releases/$STAMP"
cd "$ROOT"

echo "== build and verify"
npm ci
npm run verify
npm run build

echo "== stage"
STAGE="$(mktemp -d)"
mkdir -p "$STAGE/apps/server" "$STAGE/apps/web" "$STAGE/packages/shared" "$STAGE/deploy"
cp package.json package-lock.json "$STAGE/"
cp apps/server/package.json "$STAGE/apps/server/"
cp -r apps/server/dist "$STAGE/apps/server/dist"
cp apps/web/package.json "$STAGE/apps/web/"
cp -r apps/web/dist "$STAGE/apps/web/dist"
cp packages/shared/package.json "$STAGE/packages/shared/"
cp deploy/*.sh "$STAGE/deploy/"
echo "$STAMP $(git rev-parse --short HEAD 2>/dev/null || echo nogit)" > "$STAGE/RELEASE"

echo "== upload to $TARGET:$REL"
ssh "$TARGET" "sudo install -d -m 755 -o \$(id -un) $REL"
rsync -az --delete "$STAGE/" "$TARGET:$REL/"
rm -rf "$STAGE"

echo "== install production dependencies on the server (native build)"
ssh "$TARGET" "cd $REL && npm ci --omit=dev -w @jm/server --no-audit --no-fund && chmod +x deploy/*.sh && sudo chown -R root:root $REL"

echo "== switch and restart"
ssh "$TARGET" "set -e; readlink -f /opt/jm-board/current > /tmp/jm-prev 2>/dev/null || true; sudo mv /tmp/jm-prev /opt/jm-board/previous; sudo ln -sfn $REL /opt/jm-board/current; sudo systemctl restart jm-board"

echo "== health check (30 s)"
OK=0
for i in $(seq 1 15); do
  if ssh "$TARGET" "curl -fsS --max-time 3 http://127.0.0.1:3000/health >/dev/null"; then
    OK=1
    break
  fi
  sleep 2
done
if [ "$OK" -ne 1 ]; then
  echo "!! /health failed after the release: rolling back"
  ssh "$TARGET" "sudo /opt/jm-board/releases/$STAMP/deploy/rollback.sh"
  exit 1
fi
# Keep the 5 newest releases.
ssh "$TARGET" "ls -1dt /opt/jm-board/releases/* | tail -n +6 | xargs -r sudo rm -rf"
echo "Release $STAMP is live."
