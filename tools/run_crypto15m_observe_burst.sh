#!/usr/bin/env bash
set -euo pipefail
ROOT="${1:-/root/polyyesno}"
LOCK="/tmp/polyyesno-observe-burst.lock"
cd "$ROOT"
exec flock -n "$LOCK" bash -lc '
  /root/.nvm/versions/node/v18.20.8/bin/node tools/refresh_crypto15m_watchlist.js >/dev/null 2>&1 || true
  /root/.nvm/versions/node/v18.20.8/bin/node tools/update_crypto15m_observe_burst.js
'
