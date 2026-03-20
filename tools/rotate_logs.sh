#!/bin/bash
# Rotate large data/*.jsonl and data/*.ndjson files to last 5000 lines
set -euo pipefail

DATA_DIR="$(cd "$(dirname "$0")/../data" && pwd)"
MAX_LINES=5000

for f in "$DATA_DIR"/*.jsonl "$DATA_DIR"/*.ndjson; do
  [ -f "$f" ] || continue
  lines=$(wc -l < "$f")
  if [ "$lines" -gt "$MAX_LINES" ]; then
    tmp=$(mktemp)
    tail -n "$MAX_LINES" "$f" > "$tmp"
    mv "$tmp" "$f"
    echo "$(date -Iseconds) rotated $(basename "$f"): $lines -> $MAX_LINES lines"
  fi
done
