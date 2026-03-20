#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = process.env.POLYYESNO_ROOT || process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const WATCHLIST_PATH = path.join(DATA_DIR, 'crypto15m_watchlist.json');
const REPORT_PATH = path.join(DATA_DIR, 'crypto15m_capture59_report.txt');
const HEARTBEAT_PATH = path.join(DATA_DIR, 'crypto15m_capture59_heartbeat.txt');
const STATE_PATH = path.join(DATA_DIR, 'crypto15m_capture59_state.json');
const EVENTS_PATH = path.join(DATA_DIR, 'crypto15m_capture59_events.jsonl');
const LOG_PREFIX = '[b59]';

const CFG = {
  nearSumLe: Number(process.env.CAP59_NEAR_SUM_LE || 1.03),
  rawSumLt: Number(process.env.CAP59_RAW_SUM_LT || 1.0),
  strongSumLt: Number(process.env.CAP59_STRONG_SUM_LT || 0.97),
  eliteSumLt: Number(process.env.CAP59_ELITE_SUM_LT || 0.93),
  extremeSumLt: Number(process.env.CAP59_EXTREME_SUM_LT || 0.90),
  depthCollapseBalanceLt: Number(process.env.CAP59_DEPTH_BAL_LT || 0.35),
  minGoodAskSize: Number(process.env.CAP59_MIN_GOOD_ASK_SIZE || 100),
  hotsetMax: Number(process.env.CAP59_HOTSET_MAX || 6),
  hotsetPerAsset: Number(process.env.CAP59_HOTSET_PER_ASSET || 3),
  reportEveryMs: Number(process.env.CAP59_REPORT_EVERY_MS || 5000),
  watchlistReloadMs: Number(process.env.CAP59_WATCHLIST_RELOAD_MS || 15000),
  burstMs: Number(process.env.CAP59_BURST_MS || 220),
  mediumMs: Number(process.env.CAP59_MEDIUM_MS || 650),
  slowMs: Number(process.env.CAP59_SLOW_MS || 1800),
  recentRawBurstMs: Number(process.env.CAP59_RECENT_RAW_BURST_MS || 8000),
  requestTimeoutMs: Number(process.env.CAP59_REQUEST_TIMEOUT_MS || 7000),
  batchUrl: process.env.CAP59_BOOKS_URL || 'https://clob.polymarket.com/books',
};

const runtime = {
  startedAt: Date.now(),
  watchlistMtimeMs: 0,
  watchlistLoadedAt: 0,
  allMarkets: [],
  marketState: new Map(),
  bestEver: null,
  bestStrong: null,
  bestRaw: null,
  lastReportAt: 0,
  lastRawAt: 0,
  lastMode: 'slow',
  loopCount: 0,
  pollOk: 0,
  pollErr: 0,
  transitions: 0,
  tierEvents: {
    near: 0,
    raw: 0,
    strong: 0,
    elite: 0,
    extreme: 0,
    depthCollapse: 0,
    usable: 0,
  },
};

function logInfo(msg, extra) {
  if (extra === undefined) {
    console.log(`${LOG_PREFIX} ${msg}`);
    return;
  }
  try {
    console.log(`${LOG_PREFIX} ${msg} ${JSON.stringify(extra)}`);
  } catch {
    console.log(`${LOG_PREFIX} ${msg}`);
  }
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeTextAtomic(filePath, text) {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, filePath);
}

function appendJsonl(filePath, obj) {
  fs.appendFileSync(filePath, `${JSON.stringify(obj)}\n`, 'utf8');
}

function parseTimeValue(value) {
  if (value == null) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    if (value > 1e15) return Math.floor(value / 1000);
    if (value > 1e12) return Math.floor(value);
    if (value > 1e9) return Math.floor(value * 1000);
    return null;
  }
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  if (/^\d{13}$/.test(s)) return Number(s);
  if (/^\d{10}$/.test(s)) return Number(s) * 1000;
  const ts = Date.parse(s);
  return Number.isFinite(ts) ? ts : null;
}

function getAny(obj, paths) {
  for (const pathParts of paths) {
    let cur = obj;
    let ok = true;
    for (const part of pathParts) {
      if (cur && Object.prototype.hasOwnProperty.call(cur, part)) {
        cur = cur[part];
      } else {
        ok = false;
        break;
      }
    }
    if (ok && cur != null) return cur;
  }
  return null;
}

function detectAsset(text) {
  const t = String(text || '').toLowerCase();
  if (t.includes('bitcoin') || t.includes(' btc') || t.startsWith('btc') || t.includes('btc-')) return 'BTC';
  if (t.includes('ethereum') || t.includes(' eth') || t.startsWith('eth') || t.includes('eth-')) return 'ETH';
  return 'OTHER';
}

function extractMarket(entry, idx) {
  if (!entry || typeof entry !== 'object') return null;

  let yesTokenId = getAny(entry, [
    ['yesTokenId'], ['yes_token_id'], ['yesClobTokenId'], ['yesAssetId'], ['yesAssetID'],
    ['yes', 'tokenId'], ['yes', 'asset_id'], ['yes', 'assetId'], ['yes', 'clobTokenId'],
    ['tokens', 'yes'], ['outcomes', 'yes', 'tokenId'],
  ]);
  let noTokenId = getAny(entry, [
    ['noTokenId'], ['no_token_id'], ['noClobTokenId'], ['noAssetId'], ['noAssetID'],
    ['no', 'tokenId'], ['no', 'asset_id'], ['no', 'assetId'], ['no', 'clobTokenId'],
    ['tokens', 'no'], ['outcomes', 'no', 'tokenId'],
  ]);

  const clobTokenIds = getAny(entry, [['clobTokenIds'], ['clob_token_ids'], ['tokenIds'], ['token_ids']]);
  if ((!yesTokenId || !noTokenId) && Array.isArray(clobTokenIds) && clobTokenIds.length >= 2) {
    yesTokenId = yesTokenId || clobTokenIds[0];
    noTokenId = noTokenId || clobTokenIds[1];
  }

  const outcomes = getAny(entry, [['outcomes'], ['tokens'], ['legs']]);
  if ((!yesTokenId || !noTokenId) && Array.isArray(outcomes) && outcomes.length >= 2) {
    const a = outcomes[0] || {};
    const b = outcomes[1] || {};
    const nameA = String(a.outcome || a.name || a.label || '').toUpperCase();
    const nameB = String(b.outcome || b.name || b.label || '').toUpperCase();
    const idA = a.tokenId || a.asset_id || a.assetId || a.clobTokenId || a.id;
    const idB = b.tokenId || b.asset_id || b.assetId || b.clobTokenId || b.id;
    if (nameA.includes('YES') && nameB.includes('NO')) {
      yesTokenId = yesTokenId || idA;
      noTokenId = noTokenId || idB;
    } else if (nameA.includes('NO') && nameB.includes('YES')) {
      yesTokenId = yesTokenId || idB;
      noTokenId = noTokenId || idA;
    } else {
      yesTokenId = yesTokenId || idA;
      noTokenId = noTokenId || idB;
    }
  }

  if (!yesTokenId || !noTokenId) return null;

  const label = String(
    getAny(entry, [['label'], ['title'], ['question'], ['marketLabel'], ['name'], ['slug']]) ||
    `market-${idx}`
  );
  const slug = String(getAny(entry, [['slug'], ['marketSlug'], ['market_slug'], ['id']]) || label);
  const startMs = parseTimeValue(getAny(entry, [
    ['startTime'], ['start_time'], ['startAt'], ['start_at'], ['start'], ['startsAt'],
    ['startDate'], ['start_date'], ['eventStart'], ['event_start'], ['windowStart'], ['window_start'],
  ]));
  let endMs = parseTimeValue(getAny(entry, [
    ['endTime'], ['end_time'], ['endAt'], ['end_at'], ['end'], ['endsAt'],
    ['endDate'], ['end_date'], ['eventEnd'], ['event_end'], ['windowEnd'], ['window_end'],
  ]));

  if (!endMs && startMs) endMs = startMs + 15 * 60 * 1000;

  const asset = detectAsset(`${label} ${slug} ${entry.asset || ''} ${entry.baseSymbol || ''}`);
  const uid = `${slug}|${yesTokenId}|${noTokenId}`;

  return {
    uid,
    idx,
    label,
    slug,
    asset,
    yesTokenId: String(yesTokenId),
    noTokenId: String(noTokenId),
    startMs,
    endMs,
  };
}

function collectEntries(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    for (const key of ['markets', 'pairs', 'items', 'data', 'results']) {
      if (Array.isArray(raw[key])) return raw[key];
    }
  }
  return [];
}

function loadWatchlist(force = false) {
  let st;
  try {
    st = fs.statSync(WATCHLIST_PATH);
  } catch (err) {
    if (force || runtime.watchlistLoadedAt === 0) {
      logInfo('watchlist_missing', { path: WATCHLIST_PATH, error: err.message });
    }
    runtime.allMarkets = [];
    return;
  }
  if (!force && st.mtimeMs <= runtime.watchlistMtimeMs && (Date.now() - runtime.watchlistLoadedAt) < CFG.watchlistReloadMs) {
    return;
  }
  const raw = readJsonSafe(WATCHLIST_PATH);
  const entries = collectEntries(raw);
  const markets = entries.map((entry, idx) => extractMarket(entry, idx)).filter(Boolean);
  runtime.watchlistMtimeMs = st.mtimeMs;
  runtime.watchlistLoadedAt = Date.now();
  runtime.allMarkets = markets;
  logInfo('watchlist_loaded', { count: markets.length, path: WATCHLIST_PATH });
}

function phaseOfWindow(startMs, endMs, nowMs) {
  if (endMs && nowMs >= endMs) return 'expired';
  if (startMs == null && endMs == null) return 'unknown';
  if (startMs != null) {
    const toStart = startMs - nowMs;
    if (toStart > 15 * 60 * 1000) return 'cold';
    if (toStart > 90 * 1000) return 'warmup';
    if (toStart > 0) return 'hot';
  }
  if (endMs != null) {
    const toEnd = endMs - nowMs;
    if (toEnd > 10 * 60 * 1000) return 'live-early';
    if (toEnd > 3 * 60 * 1000) return 'live-mid';
    if (toEnd > 0) return 'live-late';
    return 'expired';
  }
  return 'unknown';
}

function hotScore(market, nowMs) {
  const phase = phaseOfWindow(market.startMs, market.endMs, nowMs);
  const phaseWeight = {
    hot: 100,
    'live-early': 95,
    'live-mid': 90,
    'live-late': 85,
    warmup: 70,
    unknown: 55,
    cold: 40,
    expired: -999,
  }[phase] ?? 0;
  let timePenalty = 0;
  const refMs = market.startMs || market.endMs;
  if (refMs) timePenalty = Math.min(Math.abs(refMs - nowMs) / 60000, 120);
  return phaseWeight - timePenalty;
}

function selectHotset(nowMs) {
  const candidates = runtime.allMarkets
    .filter((m) => (m.asset === 'BTC' || m.asset === 'ETH'))
    .filter((m) => phaseOfWindow(m.startMs, m.endMs, nowMs) !== 'expired')
    .map((m) => ({ ...m, phase: phaseOfWindow(m.startMs, m.endMs, nowMs), score: hotScore(m, nowMs) }))
    .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));

  const picked = [];
  const perAsset = new Map();
  for (const market of candidates) {
    const current = perAsset.get(market.asset) || 0;
    if (current >= CFG.hotsetPerAsset) continue;
    picked.push(market);
    perAsset.set(market.asset, current + 1);
    if (picked.length >= CFG.hotsetMax) break;
  }
  return picked;
}

async function fetchBooks(tokenIds) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CFG.requestTimeoutMs);
  try {
    const body = tokenIds.map((tokenId) => ({ token_id: String(tokenId) }));
    const res = await fetch(CFG.batchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

function bestAsk(book) {
  const asks = Array.isArray(book?.asks) ? book.asks : [];
  if (!asks.length) return { price: null, size: 0 };
  const top = asks[0] || {};
  const price = Number(top.price);
  const size = Number(top.size);
  return {
    price: Number.isFinite(price) ? price : null,
    size: Number.isFinite(size) ? size : 0,
  };
}

function summarizeSample(market, yesBook, noBook, nowMs) {
  const yes = bestAsk(yesBook);
  const no = bestAsk(noBook);
  const sum = (yes.price ?? Infinity) + (no.price ?? Infinity);
  const minAskSize = Math.min(yes.size || 0, no.size || 0);
  const maxAskSize = Math.max(yes.size || 0, no.size || 0, 1);
  const askBalance = minAskSize / maxAskSize;
  const phase = phaseOfWindow(market.startMs, market.endMs, nowMs);
  const usable = minAskSize >= CFG.minGoodAskSize;
  const rail = (yes.price ?? 0) >= 0.95 && (no.price ?? 0) >= 0.95;
  return {
    uid: market.uid,
    label: market.label,
    slug: market.slug,
    asset: market.asset,
    yes: yes.price,
    no: no.price,
    yesSize: yes.size,
    noSize: no.size,
    sum,
    minAskSize,
    askBalance,
    phase,
    rail,
    near: Number.isFinite(sum) && sum <= CFG.nearSumLe,
    raw: Number.isFinite(sum) && sum < CFG.rawSumLt,
    strong: Number.isFinite(sum) && sum < CFG.strongSumLt,
    elite: Number.isFinite(sum) && sum < CFG.eliteSumLt,
    extreme: Number.isFinite(sum) && sum < CFG.extremeSumLt,
    depthCollapse: askBalance < CFG.depthCollapseBalanceLt,
    usable,
    ts: nowMs,
  };
}

function classifyState(sample) {
  if (!Number.isFinite(sample.sum)) return 'OUT';
  if (sample.raw) return 'RAW_LT1';
  if (sample.near && sample.depthCollapse) return 'NEAR_DEPTH';
  if (sample.near) return 'NEAR';
  if (sample.depthCollapse) return 'DEPTH_COLLAPSE';
  return 'OUT';
}

function updateBest(current, sample, requiredKey) {
  if (requiredKey && !sample[requiredKey]) return current;
  if (!current || sample.sum < current.sum) {
    return {
      label: sample.label,
      slug: sample.slug,
      asset: sample.asset,
      sum: sample.sum,
      yes: sample.yes,
      no: sample.no,
      minAskSize: sample.minAskSize,
      askBalance: sample.askBalance,
      phase: sample.phase,
      ts: sample.ts,
      usable: sample.usable,
      depthCollapse: sample.depthCollapse,
    };
  }
  return current;
}

function processSamples(hotset, books, nowMs) {
  const byToken = new Map();
  for (const book of Array.isArray(books) ? books : []) {
    const id = String(book?.asset_id || book?.assetId || '');
    if (id) byToken.set(id, book);
  }

  const samples = [];
  for (const market of hotset) {
    const yesBook = byToken.get(market.yesTokenId);
    const noBook = byToken.get(market.noTokenId);
    if (!yesBook || !noBook) continue;
    const sample = summarizeSample(market, yesBook, noBook, nowMs);
    samples.push(sample);

    let st = runtime.marketState.get(sample.uid);
    if (!st) {
      st = {
        uid: sample.uid,
        label: sample.label,
        state: 'INIT',
        bestSum: null,
        bestTs: null,
        lastSeenTs: null,
        transitions: 0,
        tierFlags: { near: false, raw: false, strong: false, elite: false, extreme: false, depthCollapse: false, usable: false },
      };
    }

    st.lastSeenTs = nowMs;
    if (st.bestSum == null || sample.sum < st.bestSum) {
      st.bestSum = sample.sum;
      st.bestTs = nowMs;
    }

    const nextState = classifyState(sample);
    if (st.state !== nextState) {
      runtime.transitions += 1;
      st.transitions += 1;
      appendJsonl(EVENTS_PATH, {
        ts: new Date(nowMs).toISOString(),
        kind: 'STATE_CHANGE',
        label: sample.label,
        from: st.state,
        to: nextState,
        sum: sample.sum,
        yes: sample.yes,
        no: sample.no,
        minAskSize: sample.minAskSize,
        askBalance: sample.askBalance,
        phase: sample.phase,
      });
      st.state = nextState;
    }

    for (const key of ['near', 'raw', 'strong', 'elite', 'extreme', 'depthCollapse', 'usable']) {
      const active = Boolean(sample[key]);
      if (active && !st.tierFlags[key]) {
        runtime.tierEvents[key] += 1;
        appendJsonl(EVENTS_PATH, {
          ts: new Date(nowMs).toISOString(),
          kind: 'TIER_ENTER',
          tier: key,
          label: sample.label,
          sum: sample.sum,
          yes: sample.yes,
          no: sample.no,
          minAskSize: sample.minAskSize,
          askBalance: sample.askBalance,
          phase: sample.phase,
        });
      }
      st.tierFlags[key] = active;
    }

    if (sample.raw) runtime.lastRawAt = nowMs;
    runtime.marketState.set(sample.uid, st);
    runtime.bestEver = updateBest(runtime.bestEver, sample);
    runtime.bestStrong = updateBest(runtime.bestStrong, sample, 'strong');
    runtime.bestRaw = updateBest(runtime.bestRaw, sample, 'raw');
  }

  return samples.sort((a, b) => a.sum - b.sum);
}

function choosePollMode(samples) {
  const best = samples[0];
  const nowMs = Date.now();
  if ((nowMs - runtime.lastRawAt) <= CFG.recentRawBurstMs) return 'burst';
  if (best && Number.isFinite(best.sum) && best.sum <= CFG.nearSumLe) return 'burst';
  if (samples.some((s) => s.phase === 'hot' || s.phase === 'live-late')) return 'medium';
  return 'slow';
}

function pollIntervalMs(mode) {
  if (mode === 'burst') return CFG.burstMs;
  if (mode === 'medium') return CFG.mediumMs;
  return CFG.slowMs;
}

function fmtNum(x, digits = 4) {
  return Number.isFinite(x) ? Number(x).toFixed(digits) : 'n/a';
}

function fmtSample(label, sample) {
  if (!sample) return `${label} | none`;
  return `${label} | ${sample.label} | sum=${fmtNum(sample.sum)} yes=${fmtNum(sample.yes)} no=${fmtNum(sample.no)} size=${fmtNum(sample.minAskSize, 2)} bal=${fmtNum(sample.askBalance, 3)} phase=${sample.phase}`;
}

function humanBottomLine(bestNow) {
  if (!bestNow) return 'BOTTOM | hotset empty or books unavailable';
  if (bestNow.extreme) return `BOTTOM | extreme capture ${bestNow.asset} ${fmtNum(bestNow.sum)} — do not miss follow-through`;
  if (bestNow.elite) return `BOTTOM | elite capture ${bestNow.asset} ${fmtNum(bestNow.sum)} — keep burst locked`;
  if (bestNow.strong) return `BOTTOM | strong capture ${bestNow.asset} ${fmtNum(bestNow.sum)} — raw window is real`;
  if (bestNow.raw) return `BOTTOM | raw<1 seen ${bestNow.asset} ${fmtNum(bestNow.sum)} — watch usable size`;
  if (bestNow.near) return `BOTTOM | near zone ${bestNow.asset} ${fmtNum(bestNow.sum)} — stay in burst`;
  return `BOTTOM | no near window, best current ${bestNow.asset} ${fmtNum(bestNow.sum)}`;
}

function buildReport(hotset, samples) {
  const bestNow = samples[0] || null;
  const lines = [];
  lines.push('POLYYESNO CAPTURE59');
  lines.push(`TS | ${new Date().toISOString()}`);
  lines.push(`MODE | ${runtime.lastMode}`);
  lines.push(`HOTSET | total=${hotset.length} | ${hotset.map((m) => `${m.asset}:${m.phase}:${m.label}`).join(' || ') || 'none'}`);
  lines.push(`COUNTERS | near=${runtime.tierEvents.near} raw=${runtime.tierEvents.raw} strong=${runtime.tierEvents.strong} elite=${runtime.tierEvents.elite} extreme=${runtime.tierEvents.extreme} usable=${runtime.tierEvents.usable} depthCollapse=${runtime.tierEvents.depthCollapse}`);
  lines.push(`ENGINE | loops=${runtime.loopCount} poll_ok=${runtime.pollOk} poll_err=${runtime.pollErr} transitions=${runtime.transitions} watchlist=${runtime.allMarkets.length}`);
  lines.push(fmtSample('BEST NOW', bestNow));
  lines.push(fmtSample('BEST EVER', runtime.bestEver));
  lines.push(fmtSample('BEST RAW', runtime.bestRaw));
  lines.push(fmtSample('BEST STRONG', runtime.bestStrong));
  lines.push('TOP NOW');
  for (const sample of samples.slice(0, 6)) {
    lines.push(`- ${sample.asset} | ${sample.phase} | ${sample.label} | sum=${fmtNum(sample.sum)} | yes=${fmtNum(sample.yes)} no=${fmtNum(sample.no)} | size=${fmtNum(sample.minAskSize, 2)} | bal=${fmtNum(sample.askBalance, 3)} | near=${sample.near ? '1' : '0'} raw=${sample.raw ? '1' : '0'} strong=${sample.strong ? '1' : '0'} elite=${sample.elite ? '1' : '0'} extreme=${sample.extreme ? '1' : '0'} depth=${sample.depthCollapse ? '1' : '0'}`);
  }
  lines.push(humanBottomLine(bestNow));
  return `${lines.join('\n')}\n`;
}

function buildHeartbeat(hotset, samples) {
  const bestNow = samples[0] || null;
  const lines = [];
  lines.push(`ts=${new Date().toISOString()}`);
  lines.push(`mode=${runtime.lastMode}`);
  lines.push(`watchlist_markets=${runtime.allMarkets.length}`);
  lines.push(`hotset_markets=${hotset.length}`);
  lines.push(`poll_ok=${runtime.pollOk}`);
  lines.push(`poll_err=${runtime.pollErr}`);
  lines.push(`transition_count=${runtime.transitions}`);
  lines.push(`near_events=${runtime.tierEvents.near}`);
  lines.push(`raw_events=${runtime.tierEvents.raw}`);
  lines.push(`strong_events=${runtime.tierEvents.strong}`);
  lines.push(`elite_events=${runtime.tierEvents.elite}`);
  lines.push(`extreme_events=${runtime.tierEvents.extreme}`);
  lines.push(`usable_events=${runtime.tierEvents.usable}`);
  lines.push(`depthcollapse_events=${runtime.tierEvents.depthCollapse}`);
  lines.push(`best_now_label=${bestNow?.label || ''}`);
  lines.push(`best_now_sum=${bestNow ? fmtNum(bestNow.sum, 6) : ''}`);
  lines.push(`best_now_phase=${bestNow?.phase || ''}`);
  lines.push(`best_now_size=${bestNow ? fmtNum(bestNow.minAskSize, 2) : ''}`);
  lines.push(`best_ever_label=${runtime.bestEver?.label || ''}`);
  lines.push(`best_ever_sum=${runtime.bestEver ? fmtNum(runtime.bestEver.sum, 6) : ''}`);
  lines.push(`best_strong_sum=${runtime.bestStrong ? fmtNum(runtime.bestStrong.sum, 6) : ''}`);
  lines.push(`best_raw_sum=${runtime.bestRaw ? fmtNum(runtime.bestRaw.sum, 6) : ''}`);
  return `${lines.join('\n')}\n`;
}

function persistState(hotset, samples) {
  const state = {
    ts: new Date().toISOString(),
    config: CFG,
    stats: {
      startedAt: new Date(runtime.startedAt).toISOString(),
      loopCount: runtime.loopCount,
      pollOk: runtime.pollOk,
      pollErr: runtime.pollErr,
      transitions: runtime.transitions,
      tierEvents: runtime.tierEvents,
      lastMode: runtime.lastMode,
    },
    bestEver: runtime.bestEver,
    bestStrong: runtime.bestStrong,
    bestRaw: runtime.bestRaw,
    hotset: hotset.map((m) => ({ label: m.label, asset: m.asset, phase: m.phase, slug: m.slug })),
    samples: samples.slice(0, 10),
  };
  writeTextAtomic(STATE_PATH, JSON.stringify(state, null, 2));
}

async function mainLoop() {
  ensureDir(DATA_DIR);
  loadWatchlist(true);
  while (true) {
    runtime.loopCount += 1;
    const nowMs = Date.now();
    try {
      loadWatchlist(false);
      const hotset = selectHotset(nowMs);
      const tokenIds = hotset.flatMap((m) => [m.yesTokenId, m.noTokenId]);
      let samples = [];
      if (tokenIds.length > 0) {
        const books = await fetchBooks(tokenIds);
        runtime.pollOk += 1;
        samples = processSamples(hotset, books, nowMs);
      }
      runtime.lastMode = choosePollMode(samples);
      if ((Date.now() - runtime.lastReportAt) >= CFG.reportEveryMs) {
        writeTextAtomic(REPORT_PATH, buildReport(hotset, samples));
        writeTextAtomic(HEARTBEAT_PATH, buildHeartbeat(hotset, samples));
        persistState(hotset, samples);
        runtime.lastReportAt = Date.now();
        const best = samples[0];
        logInfo('status', {
          hotset: hotset.length,
          mode: runtime.lastMode,
          bestNow: best ? Number(best.sum.toFixed(4)) : null,
          bestEver: runtime.bestEver ? Number(runtime.bestEver.sum.toFixed(4)) : null,
          raw: runtime.tierEvents.raw,
          strong: runtime.tierEvents.strong,
          elite: runtime.tierEvents.elite,
          extreme: runtime.tierEvents.extreme,
        });
      }
    } catch (err) {
      runtime.pollErr += 1;
      logInfo('loop_error', { message: err.message });
    }
    await sleep(pollIntervalMs(runtime.lastMode));
  }
}

mainLoop().catch((err) => {
  logInfo('fatal', { message: err.message, stack: err.stack });
  process.exit(1);
});
