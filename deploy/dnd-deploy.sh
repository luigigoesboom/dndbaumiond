#!/usr/bin/env bash
# Installs a freshly built dnd-server and restarts it. If it doesn't come back up, puts the
# previous binary and database back. The CI runner (root, in the server's container) runs it from
# the checkout after each build:
#
#   deploy/dnd-deploy.sh /root/cargo-target/release/dnd-server
#
# It also installs deploy/dnd-server.service, so changes to either file go live with the push.
set -euo pipefail

SRC=${1:?usage: dnd-deploy.sh <path to the new dnd-server binary>}
HERE=$(dirname "$(readlink -f "$0")")
APP=/opt/dnd-server
DATA=/var/lib/dnd-server
DB=$DATA/dnd.sqlite
BACKUPS=$DATA/backups
UNIT=/etc/systemd/system/dnd-server.service
KEEP=30 # database backups to keep, one per deploy
HEALTH=http://127.0.0.1:8787/api/health

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS --max-time 2 "$HEALTH" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

[[ -f $SRC ]] || { echo "no binary at $SRC" >&2; exit 1; }
install -d -m 755 "$APP"
install -d -m 750 "$DATA"
install -d -m 700 "$BACKUPS"
install -m 755 "$SRC" "$APP/dnd-server.new"

if ! cmp -s "$HERE/dnd-server.service" "$UNIT"; then
  install -m 644 "$HERE/dnd-server.service" "$UNIT"
  systemctl daemon-reload
  systemctl enable dnd-server
fi

stamp=$(date +%Y%m%d-%H%M%S)

# The server folds its write-ahead log into dnd.sqlite on the way down, so the copy is complete.
systemctl stop dnd-server
if [[ -f $DB ]]; then
  cp -p "$DB" "$BACKUPS/dnd-$stamp.sqlite"
fi
if [[ -f $APP/dnd-server ]]; then
  mv -f "$APP/dnd-server" "$APP/dnd-server.prev"
fi
mv -f "$APP/dnd-server.new" "$APP/dnd-server"
systemctl start dnd-server

if healthy; then
  # Keep the newest $KEEP database backups.
  { ls -1t "$BACKUPS"/dnd-*.sqlite 2>/dev/null || true; } | tail -n +$((KEEP + 1)) | xargs -r rm -f --
  echo "dnd-server deployed ($stamp)"
  exit 0
fi

echo "dnd-server didn't come up; rolling back" >&2
journalctl -u dnd-server -n 40 --no-pager >&2 || true
systemctl stop dnd-server || true
if [[ -f $APP/dnd-server.prev ]]; then
  mv -f "$APP/dnd-server" "$APP/dnd-server.failed"
  mv -f "$APP/dnd-server.prev" "$APP/dnd-server"
fi
if [[ -f $BACKUPS/dnd-$stamp.sqlite ]]; then
  # The new version may have migrated the database; set its files aside and restore the copy.
  for f in "$DB" "$DB-wal" "$DB-shm"; do
    if [[ -f $f ]]; then mv -f "$f" "$BACKUPS/failed-$stamp-$(basename "$f")"; fi
  done
  cp -p "$BACKUPS/dnd-$stamp.sqlite" "$DB"
fi
systemctl start dnd-server
if healthy; then
  echo "rolled back to the previous version" >&2
else
  echo "the previous version didn't start either" >&2
fi
exit 1
