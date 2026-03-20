#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SNAPSHOT = path.join(DATA_DIR, 'crypto15m_signal_snapshot.txt');
const OUT_JSON = path.join(DATA_DIR, 'crypto15m_observe.json');
const OUT_TXT = path.join(DATA_DIR, 'crypto15m_observe_report.txt');

function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return ''; }
}
function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}
function writeJson(p, obj) {
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
}
function writeText(p, s) {
  fs.writeFileSync(p, s);
}
function toNum(v, fallback = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function parseHeaderLine(line) {
  const m = String(line || '').match(/^([^:]+)::\s*(.+)$/);
  if (!m) return null;
  const rank = String(m[1] || '').trim();
  const name = String(m[2] || '').trim();
  const slug = name.includes(' | ') ? name.split(' | ').slice(-1)[0].trim() : null;
  const title = name.includes(' | ') ? name.split(' | ').slice(0, -1).join(' | ').trim() : name;
  return { rank, name, title, slug };
}

function parseKvLine(line) {
  const out = {};
  const pairs = String(line || '').match(/[A-Z_]+=[^\s]+/g) || [];
  for (const p of pairs) {
    const idx = p.indexOf('=');
    if (idx <= 0) continue;
    out[p.slice(0, idx)] = p.slice(idx + 1);
  }
  return out;
}

function parsePriceLine(line) {
  const m = String(line || '').match(/ask\/bid=([0-9.]+)\/([0-9.]+)\s+size=([0-9.]+)\/([0-9.]+)/);
  if (!m) return null;
  return {
    ask: toNum(m[1], null),
    bid: toNum(m[2], null),
    askSize: toNum(m[3], null),
    bidSize: toNum(m[4], null),
  };
}

function parseSnapshot(text) {
  const lines = String(text || '').split(/\r?\n/);
  const meta = {};
  const signals = [];
  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '=== SIGNALS ===') { i++; break; }
    const idx = line.indexOf('=');
    if (idx > 0) meta[line.slice(0, idx)] = line.slice(idx + 1);
  }
  while (i < lines.length) {
    while (i < lines.length && !lines[i].trim()) i++;
    if (i >= lines.length) break;
    const head = parseHeaderLine(lines[i].trim());
    if (!head) { i++; continue; }
    const block = { ...head };
    i++;
    while (i < lines.length && lines[i].trim()) {
      const line = lines[i].trim();
      if (line.startsWith('ENTRY_VIABLE=')) Object.assign(block, parseKvLine(line));
      else if (line.startsWith('SCORE=')) Object.assign(block, parseKvLine(line));
      else if (line.startsWith('YES ask/bid=')) block.yes = parsePriceLine(line);
      else if (line.startsWith('NO  ask/bid=')) block.no = parsePriceLine(line);
      else if (line.startsWith('ASK_BALANCE=')) Object.assign(block, parseKvLine(line));
      else if (line.startsWith('FLAGS=')) block.FLAGS = line.replace(/^FLAGS=/, '').trim();
      i++;
    }
    signals.push(block);
  }
  return { meta, signals };
}

function loadState() {
  return readJson(OUT_JSON, {
    version: 1,
    created_at: new Date().toISOString(),
    updated_at: null,
    runs: 0,
    totals: {
      seen_signals: 0,
      near_live_seen: 0,
      rail_seen: 0,
      entry_viable_seen: 0,
      raw_arb_seen: 0,
    },
    markets: {},
    last_meta: {},
  });
}

function ensureMarket(state, sig) {
  const key = sig.slug || sig.name;
  if (!state.markets[key]) {
    state.markets[key] = {
      name: sig.name,
      title: sig.title,
      slug: sig.slug,
      rank_last: sig.rank || null,
      first_seen_at: null,
      last_seen_at: null,
      seen_count: 0,
      near_live_seen: 0,
      rail_seen: 0,
      entry_viable_seen: 0,
      raw_arb_seen: 0,
      best_gross_edge: null,
      best_mid_edge: null,
      best_score: null,
      min_spread_total: null,
      max_min_ask_size: null,
      last_flags: '',
      last_yes_ask: null,
      last_no_ask: null,
      last_start_in: null,
      last_end_in: null,
    };
  }
  return state.markets[key];
}

function updateBest(current, next, cmp) {
  if (next == null) return current;
  if (current == null) return next;
  return cmp(next, current) ? next : current;
}

function applySnapshot(state, parsed) {
  const now = new Date().toISOString();
  state.updated_at = now;
  state.runs += 1;
  state.last_meta = parsed.meta || {};
  for (const sig of parsed.signals) {
    const m = ensureMarket(state, sig);
    m.rank_last = sig.rank || m.rank_last;
    m.first_seen_at ||= now;
    m.last_seen_at = now;
    m.seen_count += 1;
    state.totals.seen_signals += 1;

    const nearLive = String(sig.NEAR_LIVE || '').toUpperCase() === 'YES';
    const rail = String(sig.RAIL_BOOK || '').toUpperCase() === 'YES';
    const entry = String(sig.ENTRY_VIABLE || '').toUpperCase() === 'YES';
    const flags = String(sig.FLAGS || '');
    const rawArb = !flags.includes('no-raw-arb');

    if (nearLive) { m.near_live_seen += 1; state.totals.near_live_seen += 1; }
    if (rail) { m.rail_seen += 1; state.totals.rail_seen += 1; }
    if (entry) { m.entry_viable_seen += 1; state.totals.entry_viable_seen += 1; }
    if (rawArb) { m.raw_arb_seen += 1; state.totals.raw_arb_seen += 1; }

    const gross = toNum(sig.GROSS_EDGE, null);
    const mid = toNum(sig.MID_EDGE, null);
    const score = toNum(sig.SCORE, null);
    const spread = toNum(sig.SPREAD_TOTAL, null);
    const minAskSize = toNum(sig.MIN_ASK_SIZE, null);
    const startIn = toNum(String(sig.START_IN || '').replace(/m$/, ''), null);
    const endIn = toNum(String(sig.END_IN || '').replace(/m$/, ''), null);

    m.best_gross_edge = updateBest(m.best_gross_edge, gross, (a,b)=>a>b);
    m.best_mid_edge = updateBest(m.best_mid_edge, mid, (a,b)=>a>b);
    m.best_score = updateBest(m.best_score, score, (a,b)=>a>b);
    m.min_spread_total = updateBest(m.min_spread_total, spread, (a,b)=>a<b);
    m.max_min_ask_size = updateBest(m.max_min_ask_size, minAskSize, (a,b)=>a>b);
    m.last_flags = flags;
    m.last_yes_ask = sig.yes?.ask ?? m.last_yes_ask;
    m.last_no_ask = sig.no?.ask ?? m.last_no_ask;
    m.last_start_in = startIn;
    m.last_end_in = endIn;
  }
  return state;
}

function buildReport(state) {
  const lines = [];
  const markets = Object.values(state.markets || {});
  markets.sort((a, b) => {
    const av = a.best_gross_edge ?? -999;
    const bv = b.best_gross_edge ?? -999;
    if (bv !== av) return bv - av;
    return (b.entry_viable_seen || 0) - (a.entry_viable_seen || 0);
  });
  lines.push(`observe_runs=${state.runs}`);
  lines.push(`observed_markets=${markets.length}`);
  lines.push(`seen_signals=${state.totals.seen_signals}`);
  lines.push(`near_live_seen=${state.totals.near_live_seen}`);
  lines.push(`rail_seen=${state.totals.rail_seen}`);
  lines.push(`entry_viable_seen=${state.totals.entry_viable_seen}`);
  lines.push(`raw_arb_seen=${state.totals.raw_arb_seen}`);
  if (state.last_meta && Object.keys(state.last_meta).length) {
    lines.push(`last_signal_snapshot_count=${state.last_meta.crypto15m_signal_snapshot_count ?? 'n/a'}`);
    lines.push(`last_entry_viable_count=${state.last_meta.entry_viable_count ?? 'n/a'}`);
    lines.push(`last_rail_book_count=${state.last_meta.rail_book_count ?? 'n/a'}`);
    lines.push(`last_signal_input_source=${state.last_meta.signal_input_source ?? 'n/a'}`);
  }
  lines.push('');
  lines.push('=== TOP BY BEST_GROSS_EDGE ===');
  const top = markets.slice(0, 12);
  if (!top.length) lines.push('(none)');
  for (const m of top) {
    lines.push(`${m.title || m.name}`);
    if (m.slug) lines.push(`  SLUG=${m.slug}`);
    lines.push(`  seen=${m.seen_count} near_live=${m.near_live_seen} rail=${m.rail_seen} viable=${m.entry_viable_seen} raw_arb=${m.raw_arb_seen}`);
    lines.push(`  best_gross_edge=${m.best_gross_edge ?? 'n/a'} best_mid_edge=${m.best_mid_edge ?? 'n/a'} best_score=${m.best_score ?? 'n/a'}`);
    lines.push(`  min_spread_total=${m.min_spread_total ?? 'n/a'} max_min_ask_size=${m.max_min_ask_size ?? 'n/a'}`);
    lines.push(`  last_yes_ask=${m.last_yes_ask ?? 'n/a'} last_no_ask=${m.last_no_ask ?? 'n/a'} start_in=${m.last_start_in ?? 'n/a'} end_in=${m.last_end_in ?? 'n/a'}`);
    lines.push(`  last_flags=${m.last_flags || ''}`);
    lines.push('');
  }
  return lines.join('\n');
}

function main() {
  const text = readText(SNAPSHOT);
  if (!text.trim()) {
    console.error(`missing_or_empty ${SNAPSHOT}`);
    process.exit(1);
  }
  const parsed = parseSnapshot(text);
  const state = loadState();
  applySnapshot(state, parsed);
  writeJson(OUT_JSON, state);
  writeText(OUT_TXT, buildReport(state) + '\n');
  console.log(`observe_runs=${state.runs}`);
  console.log(`observed_markets=${Object.keys(state.markets || {}).length}`);
  console.log(`report=${OUT_TXT}`);
  console.log(`json=${OUT_JSON}`);
}

main();
