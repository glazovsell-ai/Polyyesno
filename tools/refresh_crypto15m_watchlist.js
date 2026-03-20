#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { DATA_FILE } = require(path.join(ROOT, 'src', 'config'));
const { discoverCrypto15mWatchlist } = require(path.join(ROOT, 'src', 'core', 'crypto15mDiscovery'));
const { scoreCrypto15mSignals } = require(path.join(ROOT, 'src', 'core', 'crypto15mSignalScore'));

const MAX_KEEP = 96;
const SIGNAL_SNAPSHOT_LIMIT = 24;
const KEEP_STALE_MINUTES = 35;

function readState(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function fmt(n, digits = 4) {
  return Number.isFinite(Number(n)) ? Number(n).toFixed(digits) : '';
}

function toStateCandidate(candidate) {
  return {
    name: candidate.name,
    yesTokenId: candidate.yes_token_id,
    noTokenId: candidate.no_token_id,
    exp: 'default',
    enabled: true,
    source: 'crypto15m',
    strategyMode: 'crypto15m',
    strategy: 'crypto15m',
    asset: candidate.asset || null,
    gammaId: candidate.gamma_id || null,
    startDate: candidate.start_date || null,
    endDate: candidate.end_date || null,
    liveScore: candidate.live_score || 0,
    validatedAt: candidate.validated_at || null,
  };
}

function normalizeKeptMarket(m) {
  const yes = String(m?.yesTokenId || m?.yes_token_id || '').trim();
  const no = String(m?.noTokenId || m?.no_token_id || '').trim();
  if (!m?.name || !yes || !no) return null;
  return {
    name: m.name,
    yes_token_id: yes,
    no_token_id: no,
    enabled: m.enabled !== false,
    source: 'crypto15m',
    strategy: 'crypto15m',
    asset: m.asset || null,
    gamma_id: m.gammaId || m.gamma_id || null,
    start_date: m.startDate || m.start_date || null,
    end_date: m.endDate || m.end_date || null,
    live_score: Number(m.liveScore || m.live_score || 0) || 0,
    validated_at: m.validatedAt || m.validated_at || null,
  };
}

function isStillFresh(m) {
  const end = Date.parse(m?.end_date || '');
  if (!Number.isFinite(end)) return true;
  return end >= (Date.now() - KEEP_STALE_MINUTES * 60 * 1000);
}

function dedupeByTokens(items) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    const key = `${item?.yes_token_id || ''}|${item?.no_token_id || ''}`;
    if (!item || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function mergeState(state, candidates) {
  const markets = Array.isArray(state.markets) ? state.markets : [];
  const manual = markets.filter((m) => String(m.source || '') === 'manual');
  const nextMarkets = [...manual, ...candidates.map(toStateCandidate)];

  state.markets = nextMarkets;
  state.run = Object.assign({}, state.run || {}, { mode: 'scan', enabled: true });
  state.scan = Object.assign({}, state.scan || {}, {
    strategyMode: 'crypto15m',
    autoUniverseLimit: MAX_KEEP,
    autoUniverseRefreshSec: 60,
  });
  state.meta = Object.assign({}, state.meta || {}, {
    lastWatchlistRefreshTs: Date.now(),
    crypto15mWatchlistCount: candidates.length,
  });
  return state;
}

function buildWatchlistReport(items, stats, rejects, meta) {
  const lines = [];
  lines.push(`crypto15m_watchlist_count=${items.length}`);
  if (meta) {
    lines.push(`fresh_discovery_count=${meta.freshCount || 0}`);
    lines.push(`kept_from_state_count=${meta.keptCount || 0}`);
    lines.push(`effective_source=${meta.effectiveSource || 'fresh'}`);
  }
  Object.keys(stats || {}).sort().forEach((key) => {
    lines.push(`${key}=${stats[key]}`);
  });
  lines.push('');
  lines.push('=== ACCEPTED ===');
  if (!items.length) {
    lines.push('(none)');
  }
  for (const item of items) {
    lines.push(item.name);
    lines.push(`  ASSET=${item.asset || ''}`);
    lines.push(`  YES=${item.yes_token_id}`);
    lines.push(`  NO=${item.no_token_id}`);
    lines.push(`  START=${item.start_date || ''}`);
    lines.push(`  END=${item.end_date || ''}`);
    lines.push(`  LIVE_SCORE=${item.live_score || 0}`);
    lines.push(`  VALIDATED_AT=${item.validated_at || ''}`);
    lines.push(`  BOOK=yes(${item.yes_ask_count || 0}/${item.yes_bid_count || 0}) no(${item.no_ask_count || 0}/${item.no_bid_count || 0})`);
    lines.push('');
  }

  lines.push('=== REJECT SAMPLE ===');
  if (!Array.isArray(rejects) || !rejects.length) {
    lines.push('(none)');
  } else {
    for (const reject of rejects) {
      lines.push(`[${reject.stage}] ${reject.reason} :: ${reject.name || '(unknown)'}`);
      if (reject.detail) lines.push(`  DETAIL=${reject.detail}`);
      if (reject.yes_token_id) lines.push(`  YES=${reject.yes_token_id}`);
      if (reject.no_token_id) lines.push(`  NO=${reject.no_token_id}`);
      if (reject.gamma_id != null) lines.push(`  GAMMA_ID=${reject.gamma_id}`);
      lines.push('');
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}

function buildSignalReport(scored, meta) {
  const lines = [];
  const list = Array.isArray(scored) ? scored : [];
  const viableCount = list.filter((item) => item && item.entry_viable).length;
  const railCount = list.filter((item) => item && item.rail_book).length;
  lines.push(`crypto15m_signal_snapshot_count=${list.length}`);
  lines.push(`entry_viable_count=${viableCount}`);
  lines.push(`rail_book_count=${railCount}`);
  if (meta) {
    lines.push(`signal_input_source=${meta.effectiveSource || 'fresh'}`);
  }
  lines.push('');
  lines.push('=== SIGNALS ===');
  if (!Array.isArray(scored) || !scored.length) {
    lines.push('(none)');
    return lines.join('\n') + '\n';
  }
  for (const item of scored) {
    lines.push(`${item.quality_tier || ''} :: ${item.name}`);
    lines.push(`  ENTRY_VIABLE=${item.entry_viable ? 'YES' : 'NO'}  NEAR_LIVE=${item.near_live ? 'YES' : 'NO'}  RAIL_BOOK=${item.rail_book ? 'YES' : 'NO'}`);
    lines.push(`  SCORE=${fmt(item.signal_score, 2)}  GROSS_EDGE=${fmt(item.gross_edge)}  MID_EDGE=${fmt(item.mid_edge)}  SPREAD_TOTAL=${fmt(item.spread_total)}`);
    lines.push(`  YES ask/bid=${fmt(item.yes_ask)}/${fmt(item.yes_bid)} size=${fmt(item.yes_ask_size, 2)}/${fmt(item.yes_bid_size, 2)}`);
    lines.push(`  NO  ask/bid=${fmt(item.no_ask)}/${fmt(item.no_bid)} size=${fmt(item.no_ask_size, 2)}/${fmt(item.no_bid_size, 2)}`);
    lines.push(`  ASK_BALANCE=${fmt(item.ask_balance, 3)}  MIN_ASK_SIZE=${fmt(item.min_ask_size, 2)}  START_IN=${fmt(item.start_mins_hint, 2)}m  END_IN=${fmt(item.mins_left_hint, 2)}m`);
    lines.push(`  FLAGS=${Array.isArray(item.risk_flags) ? item.risk_flags.join(',') : ''}`);
    if (item.error) lines.push(`  ERROR=${item.error}`);
    lines.push('');
  }
  return lines.join('\n').trimEnd() + '\n';
}

async function main() {
  const state = readState(DATA_FILE);
  const detailed = await discoverCrypto15mWatchlist({
    limit: MAX_KEEP,
    includeDiagnostics: true,
  });
  const freshItems = Array.isArray(detailed?.items) ? detailed.items : [];
  const stats = detailed?.stats || {};
  const rejects = Array.isArray(detailed?.rejects) ? detailed.rejects : [];

  const previousItems = dedupeByTokens(
    (Array.isArray(state?.markets) ? state.markets : [])
      .filter((m) => String(m?.source || '') === 'crypto15m' && m?.enabled !== false)
      .map(normalizeKeptMarket)
      .filter(Boolean)
      .filter(isStillFresh)
  );

  const effectiveItems = freshItems.length ? freshItems : previousItems;
  const meta = {
    freshCount: freshItems.length,
    keptCount: freshItems.length ? 0 : previousItems.length,
    effectiveSource: freshItems.length ? 'fresh' : (previousItems.length ? 'kept_state' : 'none'),
  };
  stats.kept_from_state = meta.keptCount;
  stats.effective_count = effectiveItems.length;

  mergeState(state, effectiveItems);
  writeJson(DATA_FILE, state);

  const dataDir = path.dirname(DATA_FILE);
  const jsonPath = path.join(dataDir, 'crypto15m_watchlist.json');
  const reportPath = path.join(dataDir, 'crypto15m_watchlist_report.txt');
  const signalJsonPath = path.join(dataDir, 'crypto15m_signal_snapshot.json');
  const signalReportPath = path.join(dataDir, 'crypto15m_signal_snapshot.txt');

  writeJson(jsonPath, {
    generatedAt: new Date().toISOString(),
    count: effectiveItems.length,
    stats,
    rejects,
    meta,
    items: effectiveItems,
  });
  writeText(reportPath, buildWatchlistReport(effectiveItems, stats, rejects, meta));

  const scored = await scoreCrypto15mSignals(effectiveItems, { limit: SIGNAL_SNAPSHOT_LIMIT, concurrency: 4 });
  writeJson(signalJsonPath, {
    generatedAt: new Date().toISOString(),
    count: scored.length,
    note: 'gross-edge snapshot only; fees/slippage not netted',
    meta,
    items: scored,
  });
  writeText(signalReportPath, buildSignalReport(scored, meta));

  console.log(`crypto15m live-watchlist refreshed: ${effectiveItems.length} (fresh=${freshItems.length}, kept=${meta.keptCount})`);
  console.log(`json=${jsonPath}`);
  console.log(`report=${reportPath}`);
  console.log(`signal_json=${signalJsonPath}`);
  console.log(`signal_report=${signalReportPath}`);
}

main().catch((e) => {
  console.error(e?.stack || e?.message || String(e));
  process.exit(1);
});
