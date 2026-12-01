#!/usr/bin/env bash
# One-time server setup for JM Board on Ubuntu 22.04/24.04 (run as root):
#   sudo bash deploy/install.sh
# Creates the jm-board user and directories, a 1 GB swap file if missing, installs Node.js 22,
# Caddy, unattended-upgrades, the systemd units/timers and a journald size limit. Idempotent.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root"; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"

echo "== user and directories"
id jm-board >/dev/null 2>&1 || useradd --system --home /var/lib/jm-board --shell /usr/sbin/nologin jm-board
install -d -m 755 -o root -g root /opt/jm-board /opt/jm-board/releases
install -d -m 700 -o jm-board -g jm-board /var/lib/jm-board
install -d -m 750 -o root -g jm-board /etc/jm-board
if [ ! -f /etc/jm-board/env ]; then
  install -m 640 -o root -g jm-board "$HERE/../.env.example" /etc/jm-board/env
  echo "  -> edit /etc/jm-board/env (sheet IDs, ADMIN_EMAIL, APP_ORIGIN, DATA_DIR=/var/lib/jm-board)"
fi
echo "  -> put the service account key at /etc/jm-board/sa.json, then:"
echo "     chown jm-board:jm-board /etc/jm-board/sa.json && chmod 600 /etc/jm-board/sa.json"

echo "== swap (1 GB) if missing"
if ! swapon --show | grep -q .; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-jm-board.conf
  sysctl -p /etc/sysctl.d/99-jm-board.conf >/dev/null
fi

echo "== packages"
apt-get update -y
apt-get install -y ca-certificates curl gnupg build-essential python3 unattended-upgrades \
  debian-keyring debian-archive-keyring apt-transport-https ufw rsync
# Node.js 22 (NodeSource repository)
if ! command -v node >/dev/null || ! node -v | grep -q '^v22'; then
  install -d -m 755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
fi
# Caddy (official repository)
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "== journald size limit"
install -d /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=200M\n' > /etc/systemd/journald.conf.d/jm-board.conf
systemctl restart systemd-journald

echo "== Caddy"
install -d -m 755 -o caddy -g caddy /var/log/caddy
install -m 644 "$HERE/Caddyfile" /etc/caddy/Caddyfile
systemctl enable --now caddy
systemctl reload caddy || true

echo "== firewall"
ufw allow OpenSSH >/dev/null
# SSH may listen on a non-standard port: allow every port sshd is configured with, so enabling
# the firewall never locks you out.
for p in $(sshd -T 2>/dev/null | awk '$1=="port"{print $2}'); do
  ufw allow "$p/tcp" >/dev/null
  echo "  allowed SSH port $p"
done
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
# HTTP/3 (QUIC): Caddy answers on UDP 443 too; faster first connection, especially on phones.
ufw allow 443/udp >/dev/null
ufw --force enable >/dev/null

echo "== systemd units"
for u in jm-board.service jm-board-health.service jm-board-health.timer jm-board-backup.service jm-board-backup.timer; do
  install -m 644 "$HERE/$u" "/etc/systemd/system/$u"
done
systemctl daemon-reload
systemctl enable jm-board.service jm-board-health.timer jm-board-backup.timer

echo
echo "Done. Next, from your machine: deploy/release.sh user@server"
echo "Then on the server: sudo systemctl start jm-board-health.timer jm-board-backup.timer"
