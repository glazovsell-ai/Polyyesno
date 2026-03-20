#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = process.env.POLYYESNO_ROOT || process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const WATCHLIST_PATH = path.join(DATA_DIR, 'crypto15m_watchlist.json');

const REPORT_PATH = path.join(DATA_DIR, 'crypto15m_capture60_report.txt');
const HEARTBEAT_PATH = path.join(DATA_DIR, 'crypto15m_capture60_heartbeat.txt');
const HUMAN_PATH = path.join(DATA_DIR, 'crypto15m_capture60_human.txt');
const STATE_PATH = path.join(DATA_DIR, 'crypto15m_capture60_state.json');
const EVENTS_PATH = path.join(DATA_DIR, 'crypto15m_capture60_events.jsonl');
const QUALITY_JSON_PATH = path.join(DATA_DIR, 'crypto15m_capture63_quality.json');
const QUALITY_TXT_PATH = path.join(DATA_DIR, 'crypto15m_capture63_quality.txt');

const LOG_PREFIX = '[b63]';

const CFG = {
  nearSumLe: Number(process.env.CAP60_NEAR_SUM_LE || 1.03),
  burstNearSumLe: Number(process.env.CAP60_BURST_NEAR_SUM_LE || 1.02),
  rawSumLt: Number(process.env.CAP60_RAW_SUM_LT || 1.0),
  strongSumLt: Number(process.env.CAP60_STRONG_SUM_LT || 0.97),
  eliteSumLt: Number(process.env.CAP60_ELITE_SUM_LT || 0.93),
  deepSumLt: Number(process.env.CAP60_DEEP_SUM_LT || 0.95),
  extremeSumLt: Number(process.env.CAP60_EXTREME_SUM_LT || 0.90),
  depthCollapseBalanceLt: Number(process.env.CAP60_DEPTH_BAL_LT || 0.35),
  rejectBalanceLt: Number(process.env.CAP60_REJECT_BAL_LT || 0.22),
  minRawAskSize: Number(process.env.CAP60_MIN_RAW_ASK_SIZE || 8),
  minNetAskSize: Number(process.env.CAP60_MIN_NET_ASK_SIZE || 20),
  minStrongAskSize: Number(process.env.CAP60_MIN_STRONG_ASK_SIZE || 40),
  hotsetMax: Number(process.env.CAP60_HOTSET_MAX || 6),
  hotsetPerAsset: Number(process.env.CAP60_HOTSET_PER_ASSET || 3),
  reportEveryMs: Number(process.env.CAP60_REPORT_EVERY_MS || 5000),
  watchlistReloadMs: Number(process.env.CAP60_WATCHLIST_RELOAD_MS || 15000),
  burstMs: Number(process.env.CAP60_BURST_MS || 140),
  mediumMs: Number(process.env.CAP60_MEDIUM_MS || 420),
  slowMs: Number(process.env.CAP60_SLOW_MS || 1400),
  recentRawBurstMs: Number(process.env.CAP60_RECENT_RAW_BURST_MS || 12000),
  recentEliteBurstMs: Number(process.env.CAP60_RECENT_ELITE_BURST_MS || 18000),
  trendBurstDelta: Number(process.env.CAP60_TREND_BURST_DELTA || 0.012),
  requestTimeoutMs: Number(process.env.CAP60_REQUEST_TIMEOUT_MS || 7000),
  historyWindowMs: Number(process.env.CAP60_HISTORY_WINDOW_MS || 5000),
  strongPersistenceSamples: Number(process.env.CAP60_STRONG_PERSIST_SAMPLES || 2),
  takerFeeRate: Number(process.env.CAP60_TAKER_FEE_RATE || 0.015),
  batchUrl: process.env.CAP60_BOOKS_URL || 'https://clob.polymarket.com/books',
};

const runtime = {
  startedAt: Date.now(),
  watchlistMtimeMs: 0,
  watchlistLoadedAt: 0,
  allMarkets: [],
  marketState: new Map(),
  lastReportAt: 0,
  lastMode: 'boot',
  lastRawAt: 0,
  lastEliteAt: 0,
  loopCount: 0,
  pollOk: 0,
  pollErr: 0,
  transitions: 0,
  tierEvents: { near: 0, raw: 0, strong: 0, elite: 0, deep: 0, extreme: 0, depthCollapse: 0, usable: 0 },
  counts: { rawSeen: 0, rawNetPlus: 0, strongNetPlus: 0, eliteSeen: 0, deepSeen: 0, extremeSeen: 0 },
  rejects: { too_small: 0, fee_killed: 0, imbalance: 0, weak_persistence: 0 },
  bestEver: null,
  bestRaw: null,
  bestStrong: null,
  bestElite: null,
  bestExtreme: null,
  bestDeep: null,
  bestNet: null,
};

function logInfo(msg, extra) {
  if (extra === undefined) return console.log(`${LOG_PREFIX} ${msg}`);
  try { console.log(`${LOG_PREFIX} ${msg} ${JSON.stringify(extra)}`); } catch { console.log(`${LOG_PREFIX} ${msg}`); }
}
function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function readJsonSafe(filePath) { try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return null; } }
function writeTextAtomic(filePath, text) { const tmp = `${filePath}.tmp`; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, filePath); }
function writeJsonAtomic(filePath, obj) { writeTextAtomic(filePath, `${JSON.stringify(obj, null, 2)}\n`); }
function appendJsonl(filePath, obj) { fs.appendFileSync(filePath, `${JSON.stringify(obj)}\n`, 'utf8'); }
function fmtNum(x, digits = 4) { return Number.isFinite(x) ? Number(x).toFixed(digits) : 'n/a'; }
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
    let cur = obj, ok = true;
    for (const part of pathParts) {
      if (cur && Object.prototype.hasOwnProperty.call(cur, part)) cur = cur[part]; else { ok = false; break; }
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
    const a = outcomes[0] || {}, b = outcomes[1] || {};
    const nameA = String(a.outcome || a.name || a.label || '').toUpperCase();
    const nameB = String(b.outcome || b.name || b.label || '').toUpperCase();
    const idA = a.tokenId || a.asset_id || a.assetId || a.clobTokenId || a.id;
    const idB = b.tokenId || b.asset_id || b.assetId || b.clobTokenId || b.id;
    if (nameA.includes('YES') && nameB.includes('NO')) { yesTokenId = yesTokenId || idA; noTokenId = noTokenId || idB; }
    else if (nameA.includes('NO') && nameB.includes('YES')) { yesTokenId = yesTokenId || idB; noTokenId = noTokenId || idA; }
    else { yesTokenId = yesTokenId || idA; noTokenId = noTokenId || idB; }
  }
  if (!yesTokenId || !noTokenId) return null;
  const label = String(getAny(entry, [['label'], ['title'], ['question'], ['marketLabel'], ['name'], ['slug']]) || `market-${idx}`);
  const slug = String(getAny(entry, [['slug'], ['marketSlug'], ['market_slug'], ['id']]) || label);
  const startMs = parseTimeValue(getAny(entry, [['startTime'], ['start_time'], ['startAt'], ['start_at'], ['start'], ['startsAt'], ['startDate'], ['start_date'], ['eventStart'], ['event_start'], ['windowStart'], ['window_start']]));
  let endMs = parseTimeValue(getAny(entry, [['endTime'], ['end_time'], ['endAt'], ['end_at'], ['end'], ['endsAt'], ['endDate'], ['end_date'], ['eventEnd'], ['event_end'], ['windowEnd'], ['window_end']]));
  if (!endMs && startMs) endMs = startMs + 15 * 60 * 1000;
  const asset = detectAsset(`${label} ${slug} ${entry.asset || ''} ${entry.baseSymbol || ''}`);
  const uid = `${slug}|${yesTokenId}|${noTokenId}`;
  return { uid, idx, label, slug, asset, yesTokenId: String(yesTokenId), noTokenId: String(noTokenId), startMs, endMs };
}
function collectEntries(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    for (const key of ['markets', 'pairs', 'items', 'data', 'results']) if (Array.isArray(raw[key])) return raw[key];
  }
  return [];
}
function loadWatchlist(force = false) {
  let st;
  try { st = fs.statSync(WATCHLIST_PATH); } catch (err) {
    if (force || runtime.watchlistLoadedAt === 0) logInfo('watchlist_missing', { path: WATCHLIST_PATH, error: err.message });
    runtime.allMarkets = [];
    return;
  }
  if (!force && st.mtimeMs <= runtime.watchlistMtimeMs && (Date.now() - runtime.watchlistLoadedAt) < CFG.watchlistReloadMs) return;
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
  const phaseWeight = { hot: 100, 'live-early': 95, 'live-mid': 90, 'live-late': 86, warmup: 70, unknown: 55, cold: 40, expired: -999 }[phase] ?? 0;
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
    const res = await fetch(CFG.batchUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timeout); }
}
function bestAsk(book) {
  const asks = Array.isArray(book?.asks) ? book.asks : [];
  if (!asks.length) return { price: null, size: 0 };
  const top = asks[0] || {};
  const price = Number(top.price); const size = Number(top.size);
  return { price: Number.isFinite(price) ? price : null, size: Number.isFinite(size) ? size : 0 };
}
function snapshot(sample) {
  return {
    label: sample.label, slug: sample.slug, asset: sample.asset, phase: sample.phase,
    sum: sample.sum, yes: sample.yes, no: sample.no,
    minAskSize: sample.minAskSize, askBalance: sample.askBalance,
    grossOnMinSize: sample.grossOnMinSize, feeEstimate: sample.feeEstimate, netAfterFeesEstimate: sample.netAfterFeesEstimate,
    persistenceRaw: sample.persistenceRaw, sharp: sample.sharp, rejectReason: sample.rejectReason, ts: sample.ts,
  };
}
function updateBestMinSum(current, sample, predicate) {
  if (predicate && !predicate(sample)) return current;
  if (!current || sample.sum < current.sum) return snapshot(sample);
  return current;
}
function updateBestMaxNet(current, sample, predicate) {
  if (predicate && !predicate(sample)) return current;
  if (!current || sample.netAfterFeesEstimate > current.netAfterFeesEstimate) return snapshot(sample);
  return current;
}
function estimate(sample) {
  const grossEdge = Number.isFinite(sample.sum) ? (1 - sample.sum) : NaN;
  const grossOnMinSize = Number.isFinite(grossEdge) ? grossEdge * sample.minAskSize : NaN;
  const feeEstimate = Number.isFinite(sample.sum) ? (sample.sum * sample.minAskSize * CFG.takerFeeRate) : NaN;
  const netAfterFeesEstimate = Number.isFinite(grossOnMinSize) && Number.isFinite(feeEstimate) ? (grossOnMinSize - feeEstimate) : NaN;
  sample.edge = grossEdge;
  sample.grossOnMinSize = grossOnMinSize;
  sample.feeEstimate = feeEstimate;
  sample.netAfterFeesEstimate = netAfterFeesEstimate;
  sample.deep = Number.isFinite(sample.sum) && sample.sum < CFG.deepSumLt;
  return sample;
}
function summarizeSample(market, yesBook, noBook, nowMs) {
  const yes = bestAsk(yesBook); const no = bestAsk(noBook);
  const sum = (yes.price ?? Infinity) + (no.price ?? Infinity);
  const minAskSize = Math.min(yes.size || 0, no.size || 0);
  const maxAskSize = Math.max(yes.size || 0, no.size || 0, 1);
  const askBalance = minAskSize / maxAskSize;
  const phase = phaseOfWindow(market.startMs, market.endMs, nowMs);
  return estimate({
    uid: market.uid, label: market.label, slug: market.slug, asset: market.asset,
    yes: yes.price, no: no.price, yesSize: yes.size, noSize: no.size, sum, minAskSize, askBalance, phase,
    near: Number.isFinite(sum) && sum <= CFG.nearSumLe,
    raw: Number.isFinite(sum) && sum < CFG.rawSumLt,
    strong: Number.isFinite(sum) && sum < CFG.strongSumLt,
    elite: Number.isFinite(sum) && sum < CFG.eliteSumLt,
    extreme: Number.isFinite(sum) && sum < CFG.extremeSumLt,
    depthCollapse: askBalance < CFG.depthCollapseBalanceLt,
    usable: minAskSize >= CFG.minStrongAskSize,
    ts: nowMs,
  });
}
function classifyState(sample) {
  if (!Number.isFinite(sample.sum)) return 'OUT';
  if (sample.extreme) return 'EXTREME';
  if (sample.elite) return 'ELITE';
  if (sample.strong) return 'STRONG';
  if (sample.raw) return 'RAW_LT1';
  if (sample.near && sample.depthCollapse) return 'NEAR_DEPTH';
  if (sample.near) return 'NEAR';
  if (sample.depthCollapse) return 'DEPTH_COLLAPSE';
  return 'OUT';
}
function enrichFromHistory(sample, st) {
  const nowMs = sample.ts;
  const history = (st.history || []).filter((x) => (nowMs - x.ts) <= CFG.historyWindowMs);
  history.push({ ts: nowMs, sum: sample.sum, near: sample.near, raw: sample.raw });
  st.history = history;

  let persistenceRaw = 0;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].raw) persistenceRaw += 1; else break;
  }
  let persistenceNear = 0;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].near) persistenceNear += 1; else break;
  }
  const first = history[0];
  const dtMs = first ? Math.max(nowMs - first.ts, 1) : 1;
  const sharp = first && Number.isFinite(first.sum) && Number.isFinite(sample.sum) ? Math.max(0, first.sum - sample.sum) : 0;
  const velocity = first && Number.isFinite(first.sum) && Number.isFinite(sample.sum) ? ((first.sum - sample.sum) / (dtMs / 1000)) : 0;
  sample.persistenceRaw = persistenceRaw;
  sample.persistenceNear = persistenceNear;
  sample.sharp = sharp;
  sample.velocity = velocity;
}
function classifyReject(sample) {
  if (!sample.raw) return 'none';
  if (sample.minAskSize < CFG.minRawAskSize) return 'too_small';
  if (sample.askBalance < CFG.rejectBalanceLt) return 'imbalance';
  if (!Number.isFinite(sample.netAfterFeesEstimate) || sample.netAfterFeesEstimate <= 0) return 'fee_killed';
  if (sample.persistenceRaw < CFG.strongPersistenceSamples) return 'weak_persistence';
  return 'none';
}
function applyQuality(sample, st) {
  enrichFromHistory(sample, st);
  sample.rejectReason = classifyReject(sample);
  sample.rawSeen = sample.raw && sample.minAskSize >= CFG.minRawAskSize;
  sample.rawNetPlus = sample.raw && sample.minAskSize >= CFG.minNetAskSize && sample.netAfterFeesEstimate > 0;
  sample.strongNetPlus = sample.strong && sample.minAskSize >= CFG.minStrongAskSize && sample.netAfterFeesEstimate > 0 && sample.persistenceRaw >= CFG.strongPersistenceSamples;
  sample.eliteSeen = sample.elite && sample.minAskSize >= CFG.minNetAskSize;
  sample.deepSeen = sample.deep && sample.minAskSize >= CFG.minNetAskSize;
  sample.extremeSeen = sample.extreme && sample.minAskSize >= CFG.minRawAskSize;
  if (sample.raw) runtime.lastRawAt = sample.ts;
  if (sample.elite || sample.extreme || sample.deep) runtime.lastEliteAt = sample.ts;

  if (sample.raw && !st.tierFlags.discoveryRaw) runtime.counts.rawSeen += 1;
  if (sample.rawNetPlus && !st.tierFlags.discoveryRawNetPlus) runtime.counts.rawNetPlus += 1;
  if (sample.strongNetPlus && !st.tierFlags.discoveryStrongNetPlus) runtime.counts.strongNetPlus += 1;
  if (sample.eliteSeen && !st.tierFlags.discoveryElite) runtime.counts.eliteSeen += 1;
  if (sample.deepSeen && !st.tierFlags.discoveryDeep) runtime.counts.deepSeen += 1;
  if (sample.extremeSeen && !st.tierFlags.discoveryExtreme) runtime.counts.extremeSeen += 1;

  if (sample.raw && sample.rejectReason !== 'none' && st.lastRejectReason !== sample.rejectReason) {
    runtime.rejects[sample.rejectReason] = (runtime.rejects[sample.rejectReason] || 0) + 1;
    appendJsonl(EVENTS_PATH, { ts: new Date(sample.ts).toISOString(), kind: 'REJECT', reason: sample.rejectReason, label: sample.label, sum: sample.sum, size: sample.minAskSize, bal: sample.askBalance, net: sample.netAfterFeesEstimate, persistenceRaw: sample.persistenceRaw });
  }
  st.lastRejectReason = sample.raw ? sample.rejectReason : 'none';
  st.tierFlags.discoveryRaw = sample.raw;
  st.tierFlags.discoveryRawNetPlus = sample.rawNetPlus;
  st.tierFlags.discoveryStrongNetPlus = sample.strongNetPlus;
  st.tierFlags.discoveryElite = sample.eliteSeen;
  st.tierFlags.discoveryDeep = sample.deepSeen;
  st.tierFlags.discoveryExtreme = sample.extremeSeen;
}
function processSamples(hotset, books, nowMs) {
  const byToken = new Map();
  for (const book of Array.isArray(books) ? books : []) {
    const id = String(book?.asset_id || book?.assetId || '');
    if (id) byToken.set(id, book);
  }
  const samples = [];
  for (const market of hotset) {
    const yesBook = byToken.get(market.yesTokenId); const noBook = byToken.get(market.noTokenId);
    if (!yesBook || !noBook) continue;
    const sample = summarizeSample(market, yesBook, noBook, nowMs);
    let st = runtime.marketState.get(sample.uid);
    if (!st) {
      st = {
        uid: sample.uid, label: sample.label, state: 'INIT', bestSum: null, bestTs: null, lastSeenTs: null, transitions: 0,
        history: [], lastRejectReason: 'none',
        tierFlags: {
          near: false, raw: false, strong: false, elite: false, deep: false, extreme: false, depthCollapse: false, usable: false,
          discoveryRaw: false, discoveryRawNetPlus: false, discoveryStrongNetPlus: false, discoveryElite: false, discoveryDeep: false, discoveryExtreme: false,
        },
      };
    }
    st.lastSeenTs = nowMs;
    if (st.bestSum == null || sample.sum < st.bestSum) { st.bestSum = sample.sum; st.bestTs = nowMs; }

    applyQuality(sample, st);
    const nextState = classifyState(sample);
    if (st.state !== nextState) {
      runtime.transitions += 1; st.transitions += 1;
      appendJsonl(EVENTS_PATH, { ts: new Date(nowMs).toISOString(), kind: 'STATE_CHANGE', label: sample.label, from: st.state, to: nextState, sum: sample.sum, yes: sample.yes, no: sample.no, minAskSize: sample.minAskSize, askBalance: sample.askBalance, phase: sample.phase, net: sample.netAfterFeesEstimate, persistenceRaw: sample.persistenceRaw });
      st.state = nextState;
    }

    for (const key of ['near', 'raw', 'strong', 'elite', 'deep', 'extreme', 'depthCollapse', 'usable']) {
      const active = Boolean(sample[key]);
      if (active && !st.tierFlags[key]) {
        runtime.tierEvents[key] += 1;
        appendJsonl(EVENTS_PATH, { ts: new Date(nowMs).toISOString(), kind: 'TIER_ENTER', tier: key, label: sample.label, sum: sample.sum, yes: sample.yes, no: sample.no, minAskSize: sample.minAskSize, askBalance: sample.askBalance, phase: sample.phase, net: sample.netAfterFeesEstimate, persistenceRaw: sample.persistenceRaw });
      }
      st.tierFlags[key] = active;
    }

    runtime.marketState.set(sample.uid, st);
    samples.push(sample);
    runtime.bestEver = updateBestMinSum(runtime.bestEver, sample, () => Number.isFinite(sample.sum));
    runtime.bestRaw = updateBestMinSum(runtime.bestRaw, sample, (x) => x.raw);
    runtime.bestStrong = updateBestMinSum(runtime.bestStrong, sample, (x) => x.strong);
    runtime.bestElite = updateBestMinSum(runtime.bestElite, sample, (x) => x.elite);
    runtime.bestDeep = updateBestMinSum(runtime.bestDeep, sample, (x) => x.deep);
    runtime.bestExtreme = updateBestMinSum(runtime.bestExtreme, sample, (x) => x.extreme);
    runtime.bestNet = updateBestMaxNet(runtime.bestNet, sample, (x) => x.netAfterFeesEstimate > 0 && x.minAskSize >= CFG.minNetAskSize);
  }
  return samples.sort((a, b) => a.sum - b.sum);
}
function choosePollMode(samples) {
  const best = samples[0];
  const nowMs = Date.now();
  if ((nowMs - runtime.lastEliteAt) <= CFG.recentEliteBurstMs) return 'burst';
  if ((nowMs - runtime.lastRawAt) <= CFG.recentRawBurstMs) return 'burst';
  if (samples.some((s) => s.extreme || s.elite || s.deepSeen)) return 'burst';
  if (samples.some((s) => s.raw && (s.persistenceRaw >= 2 || s.sharp >= CFG.trendBurstDelta || s.depthCollapse))) return 'burst';
  if (best && Number.isFinite(best.sum) && best.sum <= CFG.burstNearSumLe) return 'burst';
  if (samples.some((s) => s.phase === 'hot' || s.phase === 'live-late' || s.phase === 'live-mid')) return 'medium';
  return 'slow';
}
function pollIntervalMs(mode) { if (mode === 'burst') return CFG.burstMs; if (mode === 'medium') return CFG.mediumMs; return CFG.slowMs; }
function fmtSample(label, sample) {
  if (!sample) return `${label} | none`;
  return `${label} | ${sample.label} | sum=${fmtNum(sample.sum)} yes=${fmtNum(sample.yes)} no=${fmtNum(sample.no)} size=${fmtNum(sample.minAskSize, 2)} bal=${fmtNum(sample.askBalance, 3)} net=${fmtNum(sample.netAfterFeesEstimate, 2)} pr=${sample.persistenceRaw || 0} phase=${sample.phase}`;
}
function humanBottomLine(bestNow) {
  if (!bestNow) return 'BOTTOM | hotset empty or books unavailable';
  if (bestNow.extremeSeen) return `BOTTOM | extreme ${bestNow.asset} ${fmtNum(bestNow.sum)} seen — preserve this window even if size is thin`;
  if (bestNow.eliteSeen) return `BOTTOM | elite ${bestNow.asset} ${fmtNum(bestNow.sum)} seen — stay in burst and watch persistence`;
  if (bestNow.strongNetPlus) return `BOTTOM | strong usable ${bestNow.asset} ${fmtNum(bestNow.sum)} net≈${fmtNum(bestNow.netAfterFeesEstimate, 2)}`;
  if (bestNow.rawNetPlus) return `BOTTOM | raw<1 net+ ${bestNow.asset} ${fmtNum(bestNow.sum)} — quality not lost to gross100 gate`;
  if (bestNow.raw) return `BOTTOM | raw<1 ${bestNow.asset} ${fmtNum(bestNow.sum)} rejected=${bestNow.rejectReason}`;
  if (bestNow.near) return `BOTTOM | near zone ${bestNow.asset} ${fmtNum(bestNow.sum)} — stay sharp`;
  return `BOTTOM | no near window, best current ${bestNow.asset} ${fmtNum(bestNow.sum)}`;
}
function buildQualitySummary() {
  return {
    ts: new Date().toISOString(),
    mode: runtime.lastMode,
    counts: runtime.counts,
    rejects: runtime.rejects,
    best: {
      ever: runtime.bestEver,
      raw: runtime.bestRaw,
      strong: runtime.bestStrong,
      elite: runtime.bestElite,
      deep: runtime.bestDeep,
      extreme: runtime.bestExtreme,
      net: runtime.bestNet,
    },
  };
}
function buildReport(hotset, samples, boot = false) {
  const bestNow = samples[0] || null;
  const q = buildQualitySummary();
  const lines = [];
  lines.push('POLYYESNO CAPTURE63');
  lines.push(`TS | ${q.ts}`);
  lines.push(`SOURCE | b63 sidecar | no write into canonical debug`);
  lines.push(`MODE | ${runtime.lastMode}`);
  lines.push(`HOTSET | total=${hotset.length} | ${hotset.map((m) => `${m.asset}:${m.phase}:${m.label}`).join(' || ') || 'none'}`);
  lines.push(`COUNTERS | near=${runtime.tierEvents.near} raw=${runtime.tierEvents.raw} strong=${runtime.tierEvents.strong} elite=${runtime.tierEvents.elite} deep=${runtime.tierEvents.deep} extreme=${runtime.tierEvents.extreme} usable=${runtime.tierEvents.usable} depthCollapse=${runtime.tierEvents.depthCollapse}`);
  lines.push(`DISCOVERY | rawSeen=${q.counts.rawSeen} rawNet+=${q.counts.rawNetPlus} strongNet+=${q.counts.strongNetPlus} eliteSeen=${q.counts.eliteSeen} deepSeen=${q.counts.deepSeen} extremeSeen=${q.counts.extremeSeen}`);
  lines.push(`REJECTS | too_small=${q.rejects.too_small} fee_killed=${q.rejects.fee_killed} imbalance=${q.rejects.imbalance} weak_persistence=${q.rejects.weak_persistence}`);
  lines.push(`ENGINE | loops=${runtime.loopCount} poll_ok=${runtime.pollOk} poll_err=${runtime.pollErr} transitions=${runtime.transitions} watchlist=${runtime.allMarkets.length}`);
  if (boot) lines.push('BOOT | service started, waiting first poll');
  lines.push(fmtSample('BEST NOW', bestNow));
  lines.push(fmtSample('BEST NET', runtime.bestNet));
  lines.push(fmtSample('BEST STRONG', runtime.bestStrong));
  lines.push(fmtSample('BEST ELITE', runtime.bestElite));
  lines.push(fmtSample('BEST DEEP', runtime.bestDeep));
  lines.push(fmtSample('BEST EXTREME', runtime.bestExtreme));
  lines.push('TOP NOW');
  for (const sample of samples.slice(0, 6)) {
    lines.push(`- ${sample.asset} | ${sample.phase} | ${sample.label} | sum=${fmtNum(sample.sum)} | size=${fmtNum(sample.minAskSize, 2)} | bal=${fmtNum(sample.askBalance, 3)} | net=${fmtNum(sample.netAfterFeesEstimate, 2)} | pr=${sample.persistenceRaw} | sharp=${fmtNum(sample.sharp, 4)} | raw=${sample.raw ? '1' : '0'} strong=${sample.strong ? '1' : '0'} elite=${sample.elite ? '1' : '0'} deep=${sample.deep ? '1' : '0'} extreme=${sample.extreme ? '1' : '0'} | reject=${sample.rejectReason}`);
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
  lines.push(`deep_events=${runtime.tierEvents.deep}`);
  lines.push(`extreme_events=${runtime.tierEvents.extreme}`);
  lines.push(`usable_events=${runtime.tierEvents.usable}`);
  lines.push(`depthcollapse_events=${runtime.tierEvents.depthCollapse}`);
  lines.push(`discovery_raw_seen=${runtime.counts.rawSeen}`);
  lines.push(`discovery_raw_net_plus=${runtime.counts.rawNetPlus}`);
  lines.push(`discovery_strong_net_plus=${runtime.counts.strongNetPlus}`);
  lines.push(`reject_too_small=${runtime.rejects.too_small}`);
  lines.push(`reject_fee_killed=${runtime.rejects.fee_killed}`);
  lines.push(`reject_imbalance=${runtime.rejects.imbalance}`);
  lines.push(`reject_weak_persistence=${runtime.rejects.weak_persistence}`);
  lines.push(`best_now_label=${bestNow?.label || ''}`);
  lines.push(`best_now_sum=${bestNow ? fmtNum(bestNow.sum, 6) : ''}`);
  lines.push(`best_now_size=${bestNow ? fmtNum(bestNow.minAskSize, 2) : ''}`);
  lines.push(`best_now_net=${bestNow ? fmtNum(bestNow.netAfterFeesEstimate, 6) : ''}`);
  lines.push(`best_net_sum=${runtime.bestNet ? fmtNum(runtime.bestNet.sum, 6) : ''}`);
  lines.push(`best_elite_sum=${runtime.bestElite ? fmtNum(runtime.bestElite.sum, 6) : ''}`);
  lines.push(`best_deep_sum=${runtime.bestDeep ? fmtNum(runtime.bestDeep.sum, 6) : ''}`);
  lines.push(`best_extreme_sum=${runtime.bestExtreme ? fmtNum(runtime.bestExtreme.sum, 6) : ''}`);
  return `${lines.join('\n')}\n`;
}
function buildHumanHeartbeat(hotset, samples, boot = false) {
  const bestNow = samples[0] || null;
  const lines = [];
  lines.push('POLYYESNO CAPTURE63 HUMAN');
  lines.push(`ts=${new Date().toISOString()}`);
  lines.push(`mode=${runtime.lastMode} hotset=${hotset.length} watchlist=${runtime.allMarkets.length}`);
  lines.push(`tiers near=${runtime.tierEvents.near} raw=${runtime.tierEvents.raw} strong=${runtime.tierEvents.strong} elite=${runtime.tierEvents.elite} deep=${runtime.tierEvents.deep} extreme=${runtime.tierEvents.extreme}`);
  lines.push(`disc rawSeen=${runtime.counts.rawSeen} rawNet+=${runtime.counts.rawNetPlus} strongNet+=${runtime.counts.strongNetPlus}`);
  lines.push(`reject small=${runtime.rejects.too_small} fee=${runtime.rejects.fee_killed} imbalance=${runtime.rejects.imbalance} persist=${runtime.rejects.weak_persistence}`);
  if (boot) lines.push('boot=started waiting_first_poll=1');
  if (bestNow) lines.push(`bestNow ${bestNow.asset} sum=${fmtNum(bestNow.sum)} size=${fmtNum(bestNow.minAskSize,2)} net=${fmtNum(bestNow.netAfterFeesEstimate,2)} pr=${bestNow.persistenceRaw} phase=${bestNow.phase} reject=${bestNow.rejectReason} market=${bestNow.label}`); else lines.push('bestNow none');
  if (runtime.bestNet) lines.push(`bestNet ${runtime.bestNet.asset} sum=${fmtNum(runtime.bestNet.sum)} size=${fmtNum(runtime.bestNet.minAskSize,2)} net=${fmtNum(runtime.bestNet.netAfterFeesEstimate,2)} market=${runtime.bestNet.label}`); else lines.push('bestNet none');
  if (runtime.bestExtreme) lines.push(`bestExtreme ${runtime.bestExtreme.asset} sum=${fmtNum(runtime.bestExtreme.sum)} size=${fmtNum(runtime.bestExtreme.minAskSize,2)} market=${runtime.bestExtreme.label}`); else lines.push('bestExtreme none');
  lines.push(humanBottomLine(bestNow));
  return `${lines.join('\n')}\n`;
}
function buildQualityText() {
  const q = buildQualitySummary();
  const lines = [];
  lines.push('POLYYESNO CAPTURE63 QUALITY');
  lines.push(`ts=${q.ts}`);
  lines.push(`mode=${q.mode}`);
  lines.push(`rawSeen=${q.counts.rawSeen} rawNetPlus=${q.counts.rawNetPlus} strongNetPlus=${q.counts.strongNetPlus} eliteSeen=${q.counts.eliteSeen} deepSeen=${q.counts.deepSeen} extremeSeen=${q.counts.extremeSeen}`);
  lines.push(`rejectSmall=${q.rejects.too_small} rejectFee=${q.rejects.fee_killed} rejectImbalance=${q.rejects.imbalance} rejectPersist=${q.rejects.weak_persistence}`);
  lines.push(fmtSample('BEST NET', q.best.net));
  lines.push(fmtSample('BEST ELITE', q.best.elite));
  lines.push(fmtSample('BEST DEEP', q.best.deep));
  lines.push(fmtSample('BEST EXTREME', q.best.extreme));
  lines.push('');
  return lines.join('\n');
}
function persistState(hotset, samples) {
  const state = {
    ts: new Date().toISOString(),
    config: CFG,
    stats: {
      startedAt: new Date(runtime.startedAt).toISOString(), loopCount: runtime.loopCount, pollOk: runtime.pollOk, pollErr: runtime.pollErr,
      transitions: runtime.transitions, tierEvents: runtime.tierEvents, counts: runtime.counts, rejects: runtime.rejects, lastMode: runtime.lastMode,
    },
    best: { ever: runtime.bestEver, raw: runtime.bestRaw, strong: runtime.bestStrong, elite: runtime.bestElite, deep: runtime.bestDeep, extreme: runtime.bestExtreme, net: runtime.bestNet },
    hotset: hotset.map((m) => ({ label: m.label, asset: m.asset, phase: m.phase, slug: m.slug })),
    samples: samples.slice(0, 12).map(snapshot),
  };
  writeJsonAtomic(STATE_PATH, state);
  writeJsonAtomic(QUALITY_JSON_PATH, buildQualitySummary());
  writeTextAtomic(QUALITY_TXT_PATH, buildQualityText());
}
function writeVisibleFiles(hotset, samples, boot = false) {
  writeTextAtomic(REPORT_PATH, buildReport(hotset, samples, boot));
  writeTextAtomic(HEARTBEAT_PATH, buildHeartbeat(hotset, samples));
  writeTextAtomic(HUMAN_PATH, buildHumanHeartbeat(hotset, samples, boot));
  persistState(hotset, samples);
  runtime.lastReportAt = Date.now();
}
async function mainLoop() {
  ensureDir(DATA_DIR);
  loadWatchlist(true);
  writeVisibleFiles([], [], true);
  logInfo('bootstrap_written', { report: REPORT_PATH, quality: QUALITY_TXT_PATH });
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
        writeVisibleFiles(hotset, samples, false);
        const best = samples[0];
        logInfo('status', {
          hotset: hotset.length, mode: runtime.lastMode,
          bestNow: best ? Number(best.sum.toFixed(4)) : null,
          bestNet: runtime.bestNet ? Number(runtime.bestNet.netAfterFeesEstimate.toFixed(2)) : null,
          rawSeen: runtime.counts.rawSeen, rawNetPlus: runtime.counts.rawNetPlus, strongNetPlus: runtime.counts.strongNetPlus,
          eliteSeen: runtime.counts.eliteSeen, extremeSeen: runtime.counts.extremeSeen,
        });
      }
    } catch (err) {
      runtime.pollErr += 1;
      logInfo('loop_error', { message: err.message });
      if ((Date.now() - runtime.lastReportAt) >= CFG.reportEveryMs) writeVisibleFiles([], [], false);
    }
    await sleep(pollIntervalMs(runtime.lastMode));
  }
}

mainLoop().catch((err) => { logInfo('fatal', { message: err.message, stack: err.stack }); process.exit(1); });
