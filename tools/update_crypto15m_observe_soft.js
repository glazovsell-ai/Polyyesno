#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const SNAPSHOT_JSON = path.join(DATA, 'crypto15m_signal_snapshot.json');
const OUT_JSON = path.join(DATA, 'crypto15m_observe_soft.json');
const OUT_TXT = path.join(DATA, 'crypto15m_observe_soft_report.txt');

const DURATION_SEC = Math.max(30, Number(process.env.POLYYESNO_SOFT_OBSERVE_DURATION_SEC || 300));
const INTERVAL_MS = Math.max(250, Number(process.env.POLYYESNO_SOFT_OBSERVE_INTERVAL_MS || 1000));
const RAW_ARB_MAX = Number(process.env.POLYYESNO_SOFT_RAW_ARB_MAX || 1.0);
const NEAR_ARB_MAX = Number(process.env.POLYYESNO_SOFT_NEAR_ARB_MAX || 1.10);
const DE_RAIL_MAX = Number(process.env.POLYYESNO_SOFT_DERAIL_MAX || 1.40);
const RAIL_ASK = Number(process.env.POLYYESNO_SOFT_RAIL_ASK || 0.99);
const RAIL_BID = Number(process.env.POLYYESNO_SOFT_RAIL_BID || 0.01);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowIso() {
  return new Date().toISOString();
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return null;
  }
}

function num(v, d = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function fmt(v, digits = 4) {
  return Number.isFinite(v) ? v.toFixed(digits) : 'n/a';
}

function marketKey(item, idx) {
  return item.slug || item.market_slug || item.marketSlug || `${item.asset || 'UNK'}:${item.yes_token_id || item.yesTokenId || 'na'}:${idx}`;
}

function marketLabel(item) {
  return item.slug || item.market_slug || item.marketSlug || item.name || item.question || 'unknown';
}

function railBook(item) {
  if (item.rail_book === true) return true;
  const ya = num(item.yes_ask, num(item.yesAsk));
  const na = num(item.no_ask, num(item.noAsk));
  const yb = num(item.yes_bid, num(item.yesBid));
  const nb = num(item.no_bid, num(item.noBid));
  if (![ya, na, yb, nb].every(Number.isFinite)) return false;
  return ya >= RAIL_ASK && na >= RAIL_ASK && yb <= RAIL_BID && nb <= RAIL_BID;
}

function classify(item) {
  const ya = num(item.yes_ask, num(item.yesAsk));
  const na = num(item.no_ask, num(item.noAsk));
  const spread = num(item.spread_total, num(item.spreadTotal));
  const gross = num(item.gross_edge, num(item.grossEdge));
  const nearLive = item.near_live === true || item.nearLive === true;
  const sumAsk = Number.isFinite(ya) && Number.isFinite(na) ? ya + na : null;
  const rail = railBook(item);
  return {
    nearLive,
    rail,
    sumAsk,
    spread,
    gross,
    rawArb: Number.isFinite(sumAsk) && sumAsk < RAW_ARB_MAX,
    nearArb: Number.isFinite(sumAsk) && sumAsk <= NEAR_ARB_MAX,
    deRail: (Number.isFinite(sumAsk) && sumAsk <= DE_RAIL_MAX) || !rail,
  };
}

async function main() {
  const startedAt = Date.now();
  const startedIso = nowIso();
  const totalTicks = Math.max(1, Math.floor((DURATION_SEC * 1000) / INTERVAL_MS));
  const state = {
    started_at: startedIso,
    duration_sec: DURATION_SEC,
    interval_ms: INTERVAL_MS,
    raw_arb_max: RAW_ARB_MAX,
    near_arb_max: NEAR_ARB_MAX,
    de_rail_max: DE_RAIL_MAX,
    ticks_target: totalTicks,
    ticks_done: 0,
    snapshot_reads_ok: 0,
    snapshot_missing_ticks: 0,
    near_live_ticks: 0,
    sampled_markets_total: 0,
    sampled_markets_set: new Set(),
    raw_arb_ticks: 0,
    near_arb_ticks: 0,
    de_rail_ticks: 0,
    rail_ticks: 0,
    last_snapshot_count: 0,
    best_gross_edge: -Infinity,
    min_sum_ask: Infinity,
    min_spread_total: Infinity,
    per_market: {},
  };

  for (let t = 0; t < totalTicks; t += 1) {
    const snap = readJsonSafe(SNAPSHOT_JSON);
    state.ticks_done += 1;
    if (!snap || !Array.isArray(snap.items)) {
      state.snapshot_missing_ticks += 1;
      await sleep(INTERVAL_MS);
      continue;
    }
    state.snapshot_reads_ok += 1;
    state.last_snapshot_count = num(snap.count, snap.items.length) || snap.items.length;
    const items = snap.items.filter(Boolean).filter((i) => i.near_live === true || i.nearLive === true);
    state.near_live_ticks += items.length ? 1 : 0;
    state.sampled_markets_total += items.length;

    items.forEach((item, idx) => {
      const key = marketKey(item, idx);
      const label = marketLabel(item);
      const c = classify(item);
      state.sampled_markets_set.add(key);
      if (!state.per_market[key]) {
        state.per_market[key] = {
          label,
          ticks: 0,
          raw_arb_ticks: 0,
          near_arb_ticks: 0,
          de_rail_ticks: 0,
          rail_ticks: 0,
          best_gross_edge: -Infinity,
          min_sum_ask: Infinity,
          min_spread_total: Infinity,
        };
      }
      const pm = state.per_market[key];
      pm.ticks += 1;
      if (c.rawArb) { state.raw_arb_ticks += 1; pm.raw_arb_ticks += 1; }
      if (c.nearArb) { state.near_arb_ticks += 1; pm.near_arb_ticks += 1; }
      if (c.deRail) { state.de_rail_ticks += 1; pm.de_rail_ticks += 1; }
      if (c.rail) { state.rail_ticks += 1; pm.rail_ticks += 1; }
      if (Number.isFinite(c.gross)) {
        state.best_gross_edge = Math.max(state.best_gross_edge, c.gross);
        pm.best_gross_edge = Math.max(pm.best_gross_edge, c.gross);
      }
      if (Number.isFinite(c.sumAsk)) {
        state.min_sum_ask = Math.min(state.min_sum_ask, c.sumAsk);
        pm.min_sum_ask = Math.min(pm.min_sum_ask, c.sumAsk);
      }
      if (Number.isFinite(c.spread)) {
        state.min_spread_total = Math.min(state.min_spread_total, c.spread);
        pm.min_spread_total = Math.min(pm.min_spread_total, c.spread);
      }
    });

    await sleep(INTERVAL_MS);
  }

  const serializable = {
    started_at: state.started_at,
    finished_at: nowIso(),
    duration_sec: state.duration_sec,
    interval_ms: state.interval_ms,
    raw_arb_max: state.raw_arb_max,
    near_arb_max: state.near_arb_max,
    de_rail_max: state.de_rail_max,
    ticks_target: state.ticks_target,
    ticks_done: state.ticks_done,
    snapshot_reads_ok: state.snapshot_reads_ok,
    snapshot_missing_ticks: state.snapshot_missing_ticks,
    near_live_ticks: state.near_live_ticks,
    sampled_markets_total: state.sampled_markets_total,
    sampled_markets_unique: state.sampled_markets_set.size,
    raw_arb_ticks: state.raw_arb_ticks,
    near_arb_ticks: state.near_arb_ticks,
    de_rail_ticks: state.de_rail_ticks,
    rail_ticks: state.rail_ticks,
    last_snapshot_count: state.last_snapshot_count,
    best_gross_edge: Number.isFinite(state.best_gross_edge) ? state.best_gross_edge : null,
    min_sum_ask: Number.isFinite(state.min_sum_ask) ? state.min_sum_ask : null,
    min_spread_total: Number.isFinite(state.min_spread_total) ? state.min_spread_total : null,
    elapsed_sec: ((Date.now() - startedAt) / 1000).toFixed(1),
    per_market: Object.fromEntries(Object.entries(state.per_market).sort((a, b) => {
      const av = a[1].min_sum_ask;
      const bv = b[1].min_sum_ask;
      if (Number.isFinite(av) && Number.isFinite(bv)) return av - bv;
      if (Number.isFinite(av)) return -1;
      if (Number.isFinite(bv)) return 1;
      return String(a[0]).localeCompare(String(b[0]));
    })),
  };

  fs.writeFileSync(OUT_JSON, JSON.stringify(serializable, null, 2));

  const lines = [];
  lines.push(`started_at=${serializable.started_at}`);
  lines.push(`finished_at=${serializable.finished_at}`);
  lines.push(`duration_sec=${serializable.duration_sec}`);
  lines.push(`interval_ms=${serializable.interval_ms}`);
  lines.push(`ticks_target=${serializable.ticks_target}`);
  lines.push(`ticks_done=${serializable.ticks_done}`);
  lines.push(`snapshot_reads_ok=${serializable.snapshot_reads_ok}`);
  lines.push(`snapshot_missing_ticks=${serializable.snapshot_missing_ticks}`);
  lines.push(`last_snapshot_count=${serializable.last_snapshot_count}`);
  lines.push(`sampled_markets_unique=${serializable.sampled_markets_unique}`);
  lines.push(`sampled_markets_total=${serializable.sampled_markets_total}`);
  lines.push(`near_live_ticks=${serializable.near_live_ticks}`);
  lines.push(`raw_arb_max=${fmt(serializable.raw_arb_max, 2)}`);
  lines.push(`near_arb_max=${fmt(serializable.near_arb_max, 2)}`);
  lines.push(`de_rail_max=${fmt(serializable.de_rail_max, 2)}`);
  lines.push(`raw_arb_ticks=${serializable.raw_arb_ticks}`);
  lines.push(`near_arb_ticks=${serializable.near_arb_ticks}`);
  lines.push(`de_rail_ticks=${serializable.de_rail_ticks}`);
  lines.push(`rail_ticks=${serializable.rail_ticks}`);
  lines.push(`best_gross_edge=${fmt(serializable.best_gross_edge)}`);
  lines.push(`min_sum_ask=${fmt(serializable.min_sum_ask)}`);
  lines.push(`min_spread_total=${fmt(serializable.min_spread_total)}`);
  lines.push('');
  lines.push('per_market:');
  for (const [key, pm] of Object.entries(serializable.per_market)) {
    lines.push(`- ${pm.label}`);
    lines.push(`  key=${key}`);
    lines.push(`  ticks=${pm.ticks}`);
    lines.push(`  raw_arb_ticks=${pm.raw_arb_ticks}`);
    lines.push(`  near_arb_ticks=${pm.near_arb_ticks}`);
    lines.push(`  de_rail_ticks=${pm.de_rail_ticks}`);
    lines.push(`  rail_ticks=${pm.rail_ticks}`);
    lines.push(`  best_gross_edge=${fmt(pm.best_gross_edge)}`);
    lines.push(`  min_sum_ask=${fmt(pm.min_sum_ask)}`);
    lines.push(`  min_spread_total=${fmt(pm.min_spread_total)}`);
  }
  fs.writeFileSync(OUT_TXT, lines.join('\n') + '\n');
  console.log(`soft_observe_done ticks=${serializable.ticks_done} unique_markets=${serializable.sampled_markets_unique} raw=${serializable.raw_arb_ticks} near=${serializable.near_arb_ticks} derail=${serializable.de_rail_ticks}`);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
