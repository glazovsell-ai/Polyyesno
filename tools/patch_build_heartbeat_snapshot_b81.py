#!/usr/bin/env python3
import sys
from pathlib import Path

path = Path(sys.argv[1])
text = path.read_text(encoding='utf-8')

if 'buildHeartbeatSnapshot(' in text:
    # if helper already exists as a method, leave file unchanged
    # but only if it's not merely a call site
    if '\n  buildHeartbeatSnapshot(' in text or '\n    buildHeartbeatSnapshot(' in text:
        print(f'helper already present in {path}')
        sys.exit(0)

anchor = '  async emitTelegramHeartbeat(reason = '\''alive'\'') {'
idx = text.find(anchor)
if idx == -1:
    raise SystemExit('emitTelegramHeartbeat anchor not found')

helper = """
  buildHeartbeatSnapshot() {
    const hb = this.lastHeartbeat || {};
    const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const s = (v) => (v === undefined || v === null ? null : String(v));
    return {
      best_current_sum: n(hb.best_current_sum),
      best_breach_sum: n(hb.best_breach_sum),
      best_ever_sum: n(hb.best_ever_sum),
      best_current_label: s(hb.best_current_label),
      raw_breach_last_reject_reason: s(hb.raw_breach_last_reject_reason),
      quality_hit_count: Number.isFinite(Number(hb.quality_hit_count)) ? Number(hb.quality_hit_count) : 0,
      hit_count: Number.isFinite(Number(hb.hit_count)) ? Number(hb.hit_count) : 0,
      active_pairs: Number.isFinite(Number(hb.active_pairs)) ? Number(hb.active_pairs) : 0,
      watchlist_markets: Number.isFinite(Number(hb.watchlist_markets)) ? Number(hb.watchlist_markets) : 0,
      near_pairs: Number.isFinite(Number(hb.near_pairs)) ? Number(hb.near_pairs) : 0,
      almost_pairs: Number.isFinite(Number(hb.almost_pairs)) ? Number(hb.almost_pairs) : 0,
      presignal_count: Number.isFinite(Number(hb.presignal_count)) ? Number(hb.presignal_count) : 0,
      raw_breach_count: Number.isFinite(Number(hb.raw_breach_count)) ? Number(hb.raw_breach_count) : 0,
      raw_breach_reject_count: Number.isFinite(Number(hb.raw_breach_reject_count)) ? Number(hb.raw_breach_reject_count) : 0,
      exec_candidate_count: Number.isFinite(Number(hb.exec_candidate_count)) ? Number(hb.exec_candidate_count) : 0,
    };
  }

"""
new_text = text[:idx] + helper + text[idx:]
path.write_text(new_text, encoding='utf-8')
print(f'patched {path}')
