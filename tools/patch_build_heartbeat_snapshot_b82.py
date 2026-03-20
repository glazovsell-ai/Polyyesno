#!/usr/bin/env python3
import re
import sys
from pathlib import Path

path = Path(sys.argv[1])
text = path.read_text(encoding='utf-8')

# Skip if helper method already exists
if re.search(r'^\s*buildHeartbeatSnapshot\s*\(', text, flags=re.M):
    print(f'helper already present in {path}')
    raise SystemExit(0)

m = re.search(r'^\s*async\s+emitTelegramHeartbeat\s*\(', text, flags=re.M)
if not m:
    raise SystemExit('emitTelegramHeartbeat anchor not found')

indent = re.match(r'^(\s*)', m.group(0)).group(1)
helper = f"""{indent}buildHeartbeatSnapshot() {{
{indent}  const hb = this.lastHeartbeat || {{}};
{indent}  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
{indent}  const s = (v) => (v === undefined || v === null ? null : String(v));
{indent}  return {{
{indent}    best_current_sum: n(hb.best_current_sum),
{indent}    best_breach_sum: n(hb.best_breach_sum),
{indent}    best_ever_sum: n(hb.best_ever_sum),
{indent}    best_current_label: s(hb.best_current_label),
{indent}    raw_breach_last_reject_reason: s(hb.raw_breach_last_reject_reason),
{indent}    quality_hit_count: Number.isFinite(Number(hb.quality_hit_count)) ? Number(hb.quality_hit_count) : 0,
{indent}    hit_count: Number.isFinite(Number(hb.hit_count)) ? Number(hb.hit_count) : 0,
{indent}    active_pairs: Number.isFinite(Number(hb.active_pairs)) ? Number(hb.active_pairs) : 0,
{indent}    watchlist_markets: Number.isFinite(Number(hb.watchlist_markets)) ? Number(hb.watchlist_markets) : 0,
{indent}    near_pairs: Number.isFinite(Number(hb.near_pairs)) ? Number(hb.near_pairs) : 0,
{indent}    almost_pairs: Number.isFinite(Number(hb.almost_pairs)) ? Number(hb.almost_pairs) : 0,
{indent}    presignal_count: Number.isFinite(Number(hb.presignal_count)) ? Number(hb.presignal_count) : 0,
{indent}    raw_breach_count: Number.isFinite(Number(hb.raw_breach_count)) ? Number(hb.raw_breach_count) : 0,
{indent}    raw_breach_reject_count: Number.isFinite(Number(hb.raw_breach_reject_count)) ? Number(hb.raw_breach_reject_count) : 0,
{indent}    exec_candidate_count: Number.isFinite(Number(hb.exec_candidate_count)) ? Number(hb.exec_candidate_count) : 0,
{indent}  }};
{indent}}}

"""

new_text = text[:m.start()] + helper + text[m.start():]
path.write_text(new_text, encoding='utf-8')
print(f'patched {path}')
