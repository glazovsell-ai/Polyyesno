#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: run as root" >&2
  exit 1
fi

ROOT_DIR="/root/poly-arby"
UNIT_SRC="$ROOT_DIR/deploy/poly-arby.service"
UNIT_DST="/etc/systemd/system/poly-arby.service"

if [ ! -d "$ROOT_DIR" ]; then
  echo "ERROR: expected $ROOT_DIR to exist" >&2
  exit 1
fi

if [ ! -f "$UNIT_SRC" ]; then
  echo "ERROR: missing unit file: $UNIT_SRC" >&2
  exit 1
fi

cp -f "$UNIT_SRC" "$UNIT_DST"
chmod 0644 "$UNIT_DST"

systemctl daemon-reload
systemctl enable --now poly-arby

echo "OK: installed and started poly-arby.service"
systemctl --no-pager --full status poly-arby | sed -n '1,25p'
