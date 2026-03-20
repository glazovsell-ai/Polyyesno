#!/usr/bin/env bash
set -euo pipefail

BASE_DIR="${1:-/root/polyyesno}"
DATA_DIR="$BASE_DIR/data"
OUT_FILE="$DATA_DIR/crypto15m_ws_heartbeat.txt"
SRC_REPORT="$DATA_DIR/crypto15m_ws_microbreach_report.txt"
SRC_HEARTBEAT="$DATA_DIR/crypto15m_ws_microbreach_heartbeat.txt"
SUMMARY_JSON="$DATA_DIR/crypto15m_ws_microbreach_summary.json"
TMP_FILE="$OUT_FILE.tmp"

mkdir -p "$DATA_DIR"

if [[ -s "$SRC_REPORT" ]]; then
  cp "$SRC_REPORT" "$TMP_FILE"
elif [[ -s "$SRC_HEARTBEAT" ]]; then
  cp "$SRC_HEARTBEAT" "$TMP_FILE"
elif [[ -s "$SUMMARY_JSON" ]]; then
  python3 - "$SUMMARY_JSON" > "$TMP_FILE" <<'PY'
import json, sys
p = sys.argv[1]
with open(p, 'r', encoding='utf-8') as f:
    j = json.load(f)
st = j.get('stats', {})
inst = j.get('instance') or j.get('instanceName') or 'POLYYESNO'
best_now = st.get('bestNowSum', st.get('bestObservedSum', '-'))
pairs = st.get('pairCount', '-')
raw = st.get('belowOneEvents', '-')
qual = st.get('qualifiedLt1Events', '-')
conf = st.get('confidentLt1Events', '-')
active = st.get('activeCaptures', '-')
print(inst)
print(f"alive | pairs={pairs} | bestNow={best_now}")
print(f"rawLt1={raw} | qualified={qual} | confident={conf} | active={active}")
PY
else
  exit 0
fi

mv "$TMP_FILE" "$OUT_FILE"
cp "$OUT_FILE" "$DATA_DIR/crypto15m_ws_heartbeat_human.txt"
