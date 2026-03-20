#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: run as root" >&2
  exit 1
fi

UNIT_DST="/etc/systemd/system/poly-arby.service"

systemctl disable --now poly-arby 2>/dev/null || true
rm -f "$UNIT_DST"
systemctl daemon-reload

echo "OK: removed poly-arby.service"
