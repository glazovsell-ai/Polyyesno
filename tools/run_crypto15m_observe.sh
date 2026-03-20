#!/usr/bin/env bash
set -euo pipefail
ROOT="${1:-/root/polyyesno}"
cd "$ROOT"
NODE_BIN=""
for p in \
  /root/.nvm/versions/node/v18.20.8/bin/node \
  /root/.nvm/versions/node/v20.19.5/bin/node \
  /usr/bin/node \
  /usr/local/bin/node
 do
  if [ -x "$p" ]; then NODE_BIN="$p"; break; fi
done
if [ -z "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node || true)"
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "node_not_found"
  exit 1
fi
if [ ! -f "$ROOT/tools/update_crypto15m_observe.js" ]; then
  echo "missing_update_crypto15m_observe_js"
  exit 1
fi
if [ ! -f "$ROOT/data/crypto15m_signal_snapshot.txt" ]; then
  echo "missing_crypto15m_signal_snapshot_txt"
  exit 1
fi
exec "$NODE_BIN" "$ROOT/tools/update_crypto15m_observe.js"
