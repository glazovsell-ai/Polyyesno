#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const SIGNAL_JSON = path.join(DATA_DIR, 'crypto15m_signal_snapshot.json');
const WATCHLIST_JSON = path.join(DATA_DIR, 'crypto15m_watchlist.json');
const OUT_JSON = path.join(DATA_DIR, 'crypto15m_observe_burst.json');
const OUT_TXT = path.join(DATA_DIR, 'crypto15m_observe_burst_report.txt');
const CLOB_HOST = process.env.POLY_CLOB_HOST || 'https://clob.polymarket.com';

const SAMPLE_EVERY_MS = Math.max(1000, Number(process.env.POLY_BURST_SAMPLE_MS || 3000));
const SAMPLE_FOR_MS = Math.max(5000, Number(process.env.POLY_BURST_WINDOW_MS || 55000));
const MAX_MARKETS = Math.max(1, Number(process.env.POLY_BURST_MAX_MARKETS || 6));
const NEAR_LIVE_BEFORE_MS = Math.max(0, Number(process.env.POLY_BURST_BEFORE_MS || 120000));
const NEAR_LIVE_AFTER_MS = Math.max(0, Number(process.env.POLY_BURST_AFTER_MS || 10000));

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}
function writeJson(p, value) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(value, null, 2));
}
function writeText(p, value) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, value);
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function firstLevel(side) {
  if (!Array.isArray(side) || !side.length) return { price: null, size: null };
  const x = side[0] || {};
  return { price: toNum(x.price), size: toNum(x.size) };
}
function pick(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] != null && obj[k] !== '') return obj[k];
  }
  return null;
}
function parseSlugWindow(slug) {
  const m = String(slug || '').match(/(?:^|[-_])(btc|eth)-updown-15m-(\d{10})(?:$|[-_])/i);
  if (!m) return null;
  const endMs = Number(m[2]) * 1000;
  return { asset: m[1].toUpperCase(), endMs, startMs: endMs - 15 * 60 * 1000 };
}
function parseTime(v) {
  if (!v) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}
function isNearLive(startMs, endMs, now = Date.now()) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return false;
  return now >= (startMs - NEAR_LIVE_BEFORE_MS) && now <= (endMs + NEAR_LIVE_AFTER_MS);
}
function coerceSlug(raw) {
  const direct = String(pick(raw, ['market_slug', 'slug', 'marketSlug']) || '').trim();
  if (direct) return direct;
  const name = String(pick(raw, ['name', 'question', 'title']) || '');
  const m = name.match(/\|\s*([a-z0-9-]+updown-15m-\d{10}[a-z0-9-]*)/i);
  return m ? m[1] : '';
}
function normalizeMarket(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const slug = coerceSlug(raw);
  const bySlug = parseSlugWindow(slug);
  const asset = String(pick(raw, ['asset']) || (bySlug && bySlug.asset) || '').toUpperCase();
  const startMs = parseTime(pick(raw, ['start_date', 'startDate'])) || (bySlug && bySlug.startMs) || null;
  const endMs = parseTime(pick(raw, ['end_date', 'endDate'])) || (bySlug && bySlug.endMs) || null;
  const yesTokenId = String(pick(raw, ['yes_token_id', 'yesTokenId', 'token_yes', 'tokenYes', 'yesClobTokenId']) || '').trim();
  const noTokenId = String(pick(raw, ['no_token_id', 'noTokenId', 'token_no', 'tokenNo', 'noClobTokenId']) || '').trim();
  const name = String(pick(raw, ['name', 'question', 'title']) || slug || '').trim();
  if (!asset || !yesTokenId || !noTokenId) return null;
  return {
    name,
    slug,
    asset,
    yesTokenId,
    noTokenId,
    startMs,
    endMs,
    nearLiveHint: pick(raw, ['near_live', 'nearLive']) === true,
  };
}
function extractWatchlistItems(root) {
  if (Array.isArray(root)) return root;
  if (!root || typeof root !== 'object') return [];
  if (Array.isArray(root.items)) return root.items;
  if (Array.isArray(root.markets)) return root.markets;
  if (Array.isArray(root.data)) return root.data;
  if (Array.isArray(root.watchlist)) return root.watchlist;
  return [];
}
function chooseInput(now = Date.now()) {
  const signalRoot = readJson(SIGNAL_JSON, null);
  const signalItemsRaw = Array.isArray(signalRoot && signalRoot.items) ? signalRoot.items : [];
  const signalItems = signalItemsRaw
    .map(normalizeMarket)
    .filter(Boolean)
    .filter((m) => isNearLive(m.startMs, m.endMs, now) || m.nearLiveHint)
    .slice(0, MAX_MARKETS);

  const watchRoot = readJson(WATCHLIST_JSON, null);
  const watchItemsRaw = extractWatchlistItems(watchRoot);
  const watchItems = watchItemsRaw
    .map(normalizeMarket)
    .filter(Boolean)
    .filter((m) => isNearLive(m.startMs, m.endMs, now) || m.nearLiveHint)
    .slice(0, MAX_MARKETS);

  if (signalItems.length) {
    return {
      inputSource: 'signal_snapshot',
      markets: signalItems,
      signalCount: signalItemsRaw.length,
      watchlistCount: watchItemsRaw.length,
    };
  }
  return {
    inputSource: 'watchlist',
    markets: watchItems,
    signalCount: signalItemsRaw.length,
    watchlistCount: watchItemsRaw.length,
  };
}
async function fetchBook(tokenId) {
  const url = `${CLOB_HOST}/book?token_id=${encodeURIComponent(tokenId)}`;
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`book ${tokenId} ${res.status} ${body}`.trim());
  }
  return res.json();
}
function grossEdgeFromBooks(yesBook, noBook) {
  const ya = firstLevel(yesBook.asks);
  const yb = firstLevel(yesBook.bids);
  const na = firstLevel(noBook.asks);
  const nb = firstLevel(noBook.bids);
  const grossEdge = (ya.price != null && na.price != null) ? +(1 - (ya.price + na.price)).toFixed(6) : null;
  const spreadTotal = [ya.price, yb.price, na.price, nb.price].every((v) => v != null)
    ? +((ya.price - yb.price) + (na.price - nb.price)).toFixed(6)
    : null;
  const railBook = [ya.price, yb.price, na.price, nb.price].every((v) => v != null)
    ? ((ya.price >= 0.99 && na.price >= 0.99 && yb.price <= 0.01 && nb.price <= 0.01) ||
       (ya.price >= 0.999 && na.price >= 0.999 && yb.price <= 0.001 && nb.price <= 0.001))
    : false;
  const rawArb = grossEdge != null && grossEdge > 0;
  return {
    yesAsk: ya.price, yesAskSize: ya.size, yesBid: yb.price, yesBidSize: yb.size,
    noAsk: na.price, noAskSize: na.size, noBid: nb.price, noBidSize: nb.size,
    grossEdge, spreadTotal, railBook, rawArb,
  };
}
function ensureMarketStats(state, market) {
  const key = market.slug || `${market.asset}:${market.yesTokenId}:${market.noTokenId}`;
  state.byMarket ||= {};
  state.byMarket[key] ||= {
    name: market.name,
    slug: market.slug,
    asset: market.asset,
    yesTokenId: market.yesTokenId,
    noTokenId: market.noTokenId,
    observedTicks: 0,
    rawArbTicks: 0,
    railTicks: 0,
    bestGrossEdge: null,
    minSpreadTotal: null,
    bestYesAsk: null,
    bestNoAsk: null,
    lastSeenAt: null,
  };
  return state.byMarket[key];
}
function updateBest(cur, next, cmp) {
  if (next == null) return cur;
  if (cur == null) return next;
  return cmp(next, cur) ? next : cur;
}
function buildReport(state) {
  const lines = [];
  lines.push(`observe_runs=${state.observeRuns || 0}`);
  lines.push(`sampled_markets=${state.sampledMarkets || 0}`);
  lines.push(`sampled_ticks=${state.sampledTicks || 0}`);
  lines.push(`raw_arb_ticks=${state.rawArbTicks || 0}`);
  lines.push(`rail_ticks=${state.railTicks || 0}`);
  lines.push(`last_run_at=${state.lastRunAt || ''}`);
  lines.push(`last_market_count=${state.lastMarketCount || 0}`);
  lines.push(`last_input_source=${state.lastInputSource || ''}`);
  lines.push(`last_signal_snapshot_count=${state.lastSignalSnapshotCount || 0}`);
  lines.push(`last_watchlist_count=${state.lastWatchlistCount || 0}`);
  lines.push('=== TOP BY BEST_GROSS_EDGE ===');
  const rows = Object.values(state.byMarket || {}).sort((a, b) => (b.bestGrossEdge ?? -999) - (a.bestGrossEdge ?? -999));
  for (const r of rows.slice(0, 12)) {
    lines.push(`${r.asset} :: ${r.name}`);
    lines.push(`  ticks=${r.observedTicks} raw_arb=${r.rawArbTicks} rail=${r.railTicks}`);
    lines.push(`  best_gross_edge=${r.bestGrossEdge == null ? '' : r.bestGrossEdge.toFixed(6)}`);
    lines.push(`  min_spread_total=${r.minSpreadTotal == null ? '' : r.minSpreadTotal.toFixed(6)}`);
    lines.push(`  best_yes_ask=${r.bestYesAsk == null ? '' : r.bestYesAsk.toFixed(6)} best_no_ask=${r.bestNoAsk == null ? '' : r.bestNoAsk.toFixed(6)}`);
    lines.push(`  last_seen_at=${r.lastSeenAt || ''}`);
  }
  return lines.join('\n');
}

async function main() {
  const state = readJson(OUT_JSON, {});
  state.observeRuns = Number(state.observeRuns || 0) + 1;

  const chosen = chooseInput(Date.now());
  const markets = chosen.markets;
  state.lastRunAt = new Date().toISOString();
  state.lastMarketCount = markets.length;
  state.lastInputSource = chosen.inputSource;
  state.lastSignalSnapshotCount = chosen.signalCount;
  state.lastWatchlistCount = chosen.watchlistCount;
  state.sampledMarkets = markets.length;

  const started = Date.now();
  while (markets.length && (Date.now() - started) < SAMPLE_FOR_MS) {
    for (const market of markets) {
      try {
        const [yesBook, noBook] = await Promise.all([fetchBook(market.yesTokenId), fetchBook(market.noTokenId)]);
        const snap = grossEdgeFromBooks(yesBook, noBook);
        const row = ensureMarketStats(state, market);
        row.observedTicks += 1;
        row.lastSeenAt = new Date().toISOString();
        if (snap.rawArb) row.rawArbTicks += 1;
        if (snap.railBook) row.railTicks += 1;
        row.bestGrossEdge = updateBest(row.bestGrossEdge, snap.grossEdge, (a, b) => a > b);
        row.minSpreadTotal = updateBest(row.minSpreadTotal, snap.spreadTotal, (a, b) => a < b);
        row.bestYesAsk = updateBest(row.bestYesAsk, snap.yesAsk, (a, b) => a < b);
        row.bestNoAsk = updateBest(row.bestNoAsk, snap.noAsk, (a, b) => a < b);
        state.sampledTicks = Number(state.sampledTicks || 0) + 1;
        if (snap.rawArb) state.rawArbTicks = Number(state.rawArbTicks || 0) + 1;
        if (snap.railBook) state.railTicks = Number(state.railTicks || 0) + 1;
      } catch {
        // keep silent in report; failures are expected around market rollover
      }
    }
    if ((Date.now() - started) + SAMPLE_EVERY_MS >= SAMPLE_FOR_MS) break;
    await sleep(SAMPLE_EVERY_MS);
  }

  writeJson(OUT_JSON, state);
  writeText(OUT_TXT, buildReport(state));
  console.log(`observe_runs=${state.observeRuns || 0}`);
  console.log(`sampled_markets=${state.sampledMarkets || 0}`);
  console.log(`sampled_ticks=${state.sampledTicks || 0}`);
  console.log(`raw_arb_ticks=${state.rawArbTicks || 0}`);
  console.log(`rail_ticks=${state.railTicks || 0}`);
  console.log(`last_input_source=${state.lastInputSource || ''}`);
  console.log(`last_signal_snapshot_count=${state.lastSignalSnapshotCount || 0}`);
  console.log(`last_watchlist_count=${state.lastWatchlistCount || 0}`);
  console.log(`report=${OUT_TXT}`);
  console.log(`json=${OUT_JSON}`);
}

main().catch((e) => {
  console.error(e?.stack || e?.message || String(e));
  process.exit(1);
});
