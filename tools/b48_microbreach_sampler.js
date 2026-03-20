#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

let WebSocket;
try {
  WebSocket = require('ws');
} catch (err) {
  console.error('[b56] dependency error: module "ws" is required. Install project deps first.');
  console.error(String(err && err.message || err));
  process.exit(2);
}

const PROJECT_ROOT = process.env.POLYYESNO_ROOT || path.resolve(__dirname, '..');
const DATA_DIR = process.env.POLYYESNO_DATA_DIR || path.join(PROJECT_ROOT, 'data');
const MICRO_DIR = path.join(DATA_DIR, 'microbreach');
const WS_URL = process.env.MICROBREACH_WS_URL || 'wss://ws-subscriptions-clob.polymarket.com/ws/market';
const ENTER_SUM = numberEnv('MICROBREACH_ENTER_SUM', 1.005);
const EXIT_SUM = numberEnv('MICROBREACH_EXIT_SUM', 1.02);
const FRESH_MS = intEnv('MICROBREACH_FRESH_MS', 1500);
const HOLD_MS = intEnv('MICROBREACH_HOLD_MS', 1500);
const PRE_ARM_SUM = numberEnv('MICROBREACH_PRE_ARM_SUM', 1.015);
const PRE_NEAR_SUM = numberEnv('MICROBREACH_PRE_NEAR_SUM', 1.03);
const FAST_PHASE_PRE_ARM_SUM = numberEnv('MICROBREACH_FAST_PHASE_PRE_ARM_SUM', 1.025);
const FAST_PHASE_PRE_NEAR_SUM = numberEnv('MICROBREACH_FAST_PHASE_PRE_NEAR_SUM', 1.05);
const VELOCITY_TRIGGER_SUM = numberEnv('MICROBREACH_VELOCITY_TRIGGER_SUM', 1.03);
const VELOCITY_TRIGGER_DELTA = numberEnv('MICROBREACH_VELOCITY_TRIGGER_DELTA', 0.004);
const VELOCITY_MIN_ASK_SIZE = numberEnv('MICROBREACH_VELOCITY_MIN_ASK_SIZE', 15);
const EXTREME_SIDE_LOW = numberEnv('MICROBREACH_EXTREME_SIDE_LOW', 0.15);
const EXTREME_SIDE_HIGH = numberEnv('MICROBREACH_EXTREME_SIDE_HIGH', 0.85);
const EXTREME_SIDE_ARM_SUM = numberEnv('MICROBREACH_EXTREME_SIDE_ARM_SUM', 1.03);
const STRONG_SIGNAL_SUM = numberEnv('MICROBREACH_STRONG_SIGNAL_SUM', 0.98);
const STRONG_SIGNAL_MIN_NET = numberEnv('MICROBREACH_STRONG_SIGNAL_MIN_NET', 0.25);
const STRONG_SIGNAL_MIN_ASK_SIZE = numberEnv('MICROBREACH_STRONG_SIGNAL_MIN_ASK_SIZE', 20);
const DEPTH_COLLAPSE_BALANCE = numberEnv('MICROBREACH_DEPTH_COLLAPSE_BALANCE', 0.35);
const SHARP_IMPROVE_DELTA = numberEnv('MICROBREACH_SHARP_IMPROVE_DELTA', 0.005);
const QUALIFIED_MIN_ASK_SIZE = numberEnv('MICROBREACH_QUALIFIED_MIN_ASK_SIZE', 20);
const QUALIFIED_MAX_SKEW_MS = intEnv('MICROBREACH_QUALIFIED_MAX_SKEW_MS', 25);
const QUALIFIED_MIN_NET = numberEnv('MICROBREACH_QUALIFIED_MIN_NET', 0.10);
const CONFIDENT_MIN_HITS = intEnv('MICROBREACH_CONFIDENT_MIN_HITS', 2);
const CONFIDENT_MIN_SPAN_MS = intEnv('MICROBREACH_CONFIDENT_MIN_SPAN_MS', 120);
const CONFIDENT_MIN_ASK_SIZE = numberEnv('MICROBREACH_CONFIDENT_MIN_ASK_SIZE', 15);
const CONFIDENT_MAX_SKEW_MS = intEnv('MICROBREACH_CONFIDENT_MAX_SKEW_MS', 15);
const CONFIDENT_MIN_NET = numberEnv('MICROBREACH_CONFIDENT_MIN_NET', 0.10);
const CONFIDENT_STRONG_SUM = numberEnv('MICROBREACH_CONFIDENT_STRONG_SUM', 0.95);
const CONFIDENT_STRONG_MIN_SIZE = numberEnv('MICROBREACH_CONFIDENT_STRONG_MIN_SIZE', 5);
const PREBUFFER = intEnv('MICROBREACH_PREBUFFER', 18);
const MAX_CAPTURE = intEnv('MICROBREACH_MAX_CAPTURE', 60);
const WATCHLIST_RELOAD_MS = intEnv('MICROBREACH_WATCHLIST_RELOAD_MS', 30000);
const STATUS_LOG_MS = intEnv('MICROBREACH_STATUS_LOG_MS', 30000);
const SUMMARY_FLUSH_MS = intEnv('MICROBREACH_SUMMARY_FLUSH_MS', 5000);
const SUBSCRIBE_STAGGER_MS = intEnv('MICROBREACH_SUBSCRIBE_STAGGER_MS', 250);
const CUSTOM_FEATURE_ENABLED = stringEnv('MICROBREACH_CUSTOM_FEATURE_ENABLED', 'true') !== 'false';
const RECENT_FEED_LIMIT = intEnv('MICROBREACH_RECENT_FEED_LIMIT', 12);
const INSTANCE_NAME = stringEnv('MICROBREACH_INSTANCE_NAME', `POLYYESNO ${os.hostname().split('.')[0]}`);

const FILES = {
  ledger: path.join(DATA_DIR, 'crypto15m_ws_microbreach_ledger.jsonl'),
  summary: path.join(DATA_DIR, 'crypto15m_ws_microbreach_summary.json'),
  heartbeat: path.join(DATA_DIR, 'crypto15m_ws_microbreach_heartbeat.txt'),
  heartbeatDebug: path.join(DATA_DIR, 'crypto15m_ws_microbreach_heartbeat_debug.txt'),
  state: path.join(DATA_DIR, 'crypto15m_ws_microbreach_state.json'),
  debug: path.join(DATA_DIR, 'crypto15m_ws_microbreach_debug.json'),
  lt1Ledger: path.join(DATA_DIR, 'crypto15m_ws_microbreach_lt1.jsonl'),
  qualifiedLedger: path.join(DATA_DIR, 'crypto15m_ws_microbreach_qualified.jsonl'),
  rawFeed: path.join(DATA_DIR, 'crypto15m_ws_microbreach_raw_feed.jsonl'),
  netFeed: path.join(DATA_DIR, 'crypto15m_ws_microbreach_net_feed.jsonl'),
  lastRawAlert: path.join(DATA_DIR, 'crypto15m_ws_microbreach_last_raw_alert.txt'),
  lastNetAlert: path.join(DATA_DIR, 'crypto15m_ws_microbreach_last_net_alert.txt'),
  report: path.join(DATA_DIR, 'crypto15m_ws_microbreach_report.txt'),
  reportDebug: path.join(DATA_DIR, 'crypto15m_ws_microbreach_report_debug.txt'),
};

const runtime = {
  bootIso: new Date().toISOString(),
  ws: null,
  wsOpenedAtMs: 0,
  wsClosedAtMs: 0,
  reconnectTimer: null,
  watchlistFile: null,
  watchlistMtimeMs: 0,
  watchlistReloadedAtMs: 0,
  lastWatchlistError: null,
  pairs: [],
  pairByKey: new Map(),
  pairByAssetId: new Map(),
  assetIds: [],
  subscribedAssetIds: new Set(),
  sideStateByAsset: new Map(),
  ringByPair: new Map(),
  activeCaptureByPair: new Map(),
  lastLt1Event: null,
  lastConfidentEvent: null,
  bestSignal: null,
  bestQualifiedSignal: null,
  bestConfidentSignal: null,
  bestPositiveRawSignal: null,
  bestStrongSignal: null,
  recentRawFeed: [],
  recentNetFeed: [],
  stats: {
    wsMessages: 0,
    wsBook: 0,
    wsBestBidAsk: 0,
    wsPriceChange: 0,
    pairCount: 0,
    assetCount: 0,
    candidateStarts: 0,
    candidateEnds: 0,
    belowOneEvents: 0,
    lt1Windows: 0,
    bestObservedSum: null,
    lastBelowOneAt: null,
    lastLt1EventAt: null,
    qualifiedLt1Events: 0,
    confidentLt1Events: 0,
    lastQualifiedAt: null,
    lastConfidentAt: null,
    lastStartAt: null,
    lastEndAt: null,
    lastStatusAt: null,
    watchlistReloads: 0,
    subscribeOps: 0,
    unsubscribeOps: 0,
    phaseArmStarts: 0,
    depthArmStarts: 0,
    velocityArmStarts: 0,
    extremeArmStarts: 0,
    sharpArmStarts: 0,
    deepLt1Events: 0,
    netPositiveRawEvents: 0,
    strongSignalEvents: 0,
    lastPositiveRawAt: null,
  },
};

ensureDir(DATA_DIR);
ensureDir(MICRO_DIR);

function numberEnv(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const val = Number(raw);
  return Number.isFinite(val) ? val : fallback;
}

function intEnv(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const val = parseInt(raw, 10);
  return Number.isFinite(val) ? val : fallback;
}

function stringEnv(name, fallback) {
  const raw = process.env[name];
  return raw == null || raw === '' ? fallback : raw;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function safeWriteText(file, text) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function appendJsonLine(file, obj) {
  fs.appendFileSync(file, `${JSON.stringify(obj)}\n`);
}

function pushRecent(arr, obj, limit = RECENT_FEED_LIMIT) {
  arr.push(obj);
  while (arr.length > limit) arr.shift();
}

function compactFeedItem(obj) {
  if (!obj) return null;
  return {
    type: obj.type || null,
    layer: obj.layer || null,
    trigger: obj.trigger || null,
    observedAtIso: obj.observedAtIso || obj.lt1AtIso || obj.confirmedAtIso || null,
    pairKey: obj.pairKey || null,
    label: obj.label || null,
    phase: obj.phase || null,
    sum: obj.bestSum != null ? obj.bestSum : (obj.sum != null ? obj.sum : null),
    bestEdge: obj.bestEdge != null ? obj.bestEdge : null,
    minAskSize: obj.minAskSize != null ? obj.minAskSize : null,
    grossOnMinSize: obj.grossOnMinSize != null ? obj.grossOnMinSize : null,
    feeEstimateOnMinSize: obj.feeEstimateOnMinSize != null ? obj.feeEstimateOnMinSize : null,
    netAfterFeesEstimate: obj.netAfterFeesEstimate != null ? obj.netAfterFeesEstimate : null,
    net: obj.net != null ? obj.net : null,
    confidenceTier: obj.confidenceTier || null,
    startReason: obj.startReason || null,
    qualified: !!obj.qualified,
    confident: !!obj.confident,
    yesAsk: obj.yesAsk != null ? obj.yesAsk : null,
    noAsk: obj.noAsk != null ? obj.noAsk : null,
    humanText: obj.humanText || null,
    smsText: obj.smsText || null,
  };
}


function fmtNum(value, digits = 4) {
  return Number.isFinite(value) ? value.toFixed(digits) : '-';
}

function fmtMoney(value, digits = 2, signed = false) {
  if (!Number.isFinite(value)) return 'n/a';
  const abs = Math.abs(value).toFixed(digits);
  if (!signed) return `$${abs}`;
  if (value > 0) return `+$${abs}`;
  if (value < 0) return `-$${abs}`;
  return `$${abs}`;
}

function fmtSize(value) {
  return Number.isFinite(value) ? value.toFixed(2) : '-';
}

function shortLabel(label) {
  return String(label || '-').replace(/\s+/g, ' ').trim();
}

function currentBestNow() {
  const t = nowMs();
  let best = null;
  for (const pair of runtime.pairs) {
    const yes = runtime.sideStateByAsset.get(pair.yesAssetId);
    const no = runtime.sideStateByAsset.get(pair.noAssetId);
    if (!yes || !no) continue;
    if (!Number.isFinite(yes.bestAsk) || !Number.isFinite(no.bestAsk)) continue;
    const ageYes = t - (yes.localTsMs || t);
    const ageNo = t - (no.localTsMs || t);
    if (ageYes > FRESH_MS || ageNo > FRESH_MS) continue;
    const sum = round4(yes.bestAsk + no.bestAsk);
    const minAskSize = finiteMin(yes.askSize, no.askSize);
    const candidate = {
      pairKey: pair.pairKey,
      label: pair.label,
      sum,
      bestEdge: round6(1 - sum),
      minAskSize,
      yesAsk: yes.bestAsk,
      noAsk: no.bestAsk,
      ageMsA: ageYes,
      ageMsB: ageNo,
      skewMs: Math.abs((yes.localTsMs || t) - (no.localTsMs || t)),
    };
    if (!best || candidate.sum < best.sum) best = candidate;
  }
  return best;
}

function formatSignalLine(kind, event, opts = {}) {
  if (!event) return `${kind}: n/a`;
  const head = opts.withLabel === false
    ? `${kind}`
    : `${kind} | ${shortLabel(event.label)}`;
  const parts = [
    head,
    `sum=${fmtNum(event.bestSum != null ? event.bestSum : event.sum, 4)}`,
    `edge=${fmtNum(event.bestEdge, 4)}`,
  ];
  if (opts.withPrices) {
    parts.push(`yes=${fmtNum(event.yesAsk, 4)}`);
    parts.push(`no=${fmtNum(event.noAsk, 4)}`);
  }
  if (Number.isFinite(event.minAskSize)) parts.push(`size=${fmtSize(event.minAskSize)}`);
  if (Number.isFinite(event.grossOnMinSize)) parts.push(`gross=${fmtMoney(event.grossOnMinSize)}`);
  if (Number.isFinite(event.feeEstimateOnMinSize)) parts.push(`fee≈${fmtMoney(event.feeEstimateOnMinSize)}`);
  if (Number.isFinite(event.netAfterFeesEstimate)) parts.push(`net≈${fmtMoney(event.netAfterFeesEstimate, 2, true)}`);
  if (Number.isFinite(event.skewMs)) parts.push(`skew=${event.skewMs}ms`);
  if (event.confidenceTier) parts.push(`tier=${event.confidenceTier}`);
  if (event.startReason) parts.push(`arm=${event.startReason}`);
  if (event.reportKind) parts.push(`kind=${event.reportKind}`);
  return parts.join(' ');
}

function formatMarketStateLine(current) {
  if (!current) return 'MARKET | bestNow=n/a';
  let tag = 'far';
  if (Number.isFinite(current.sum)) {
    if (current.sum < 1) tag = 'lt1';
    else if (current.sum <= 1.005) tag = 'knife';
    else if (current.sum <= 1.01) tag = 'near';
    else if (current.sum <= 1.02) tag = 'watch';
  }
  return `MARKET | bestNow=${fmtNum(current.sum, 4)} | ${tag}${current.label ? ` | ${shortLabel(current.label)}` : ''}`;
}

function buildReportHumanText() {
  const current = currentBestNow();
  const bestNet = bestNetReportCandidate();
  const bestStrong = runtime.bestStrongSignal || null;
  const bestRawPlus = runtime.bestPositiveRawSignal || null;
  const weakRaw = Math.max(0, runtime.stats.belowOneEvents - runtime.stats.netPositiveRawEvents);
  const lines = [
    INSTANCE_NAME,
    formatMarketStateLine(current),
    `FLOW | rawLt1=${runtime.stats.belowOneEvents} | rawNet+=${runtime.stats.netPositiveRawEvents} | weakRaw=${weakRaw} | deep<=0.97=${runtime.stats.deepLt1Events}`,
    `QUAL | qualified=${runtime.stats.qualifiedLt1Events} | confident=${runtime.stats.confidentLt1Events} | strong=${runtime.stats.strongSignalEvents} | active=${runtime.activeCaptureByPair.size}`,
    bestStrong ? formatSignalLine('BEST STRONG', bestStrong, { withPrices: true }) : 'BEST STRONG: n/a',
    bestNet ? formatSignalLine('BEST NET', bestNet, { withPrices: true }) : 'BEST NET: n/a',
    bestRawPlus ? formatSignalLine('BEST RAW+', bestRawPlus, { withPrices: true }) : 'BEST RAW+: n/a',
    `ARM | phase=${runtime.stats.phaseArmStarts} depth=${runtime.stats.depthArmStarts} vel=${runtime.stats.velocityArmStarts} edge=${runtime.stats.extremeArmStarts} sharp=${runtime.stats.sharpArmStarts}`,
  ];
  return `${lines.join('\n')}\n`;
}

function buildHeartbeatHumanText() {
  const report = bestNetReportCandidate();
  const rawReport = runtime.bestSignal || runtime.lastLt1Event || null;
  const current = currentBestNow();
  const lines = [
    INSTANCE_NAME,
    `alive | pairs=${runtime.stats.pairCount} assets=${runtime.stats.assetCount} | bestNow=${current ? fmtNum(current.sum, 4) : '-'}${current && current.label ? ` | ${shortLabel(current.label)}` : ''}`,
    `rawLt1=${runtime.stats.belowOneEvents} | qualified=${runtime.stats.qualifiedLt1Events} | confident=${runtime.stats.confidentLt1Events} | active=${runtime.activeCaptureByPair.size}`,
    `deep<=0.97=${runtime.stats.deepLt1Events} | rawNet+=${runtime.stats.netPositiveRawEvents} | arm phase=${runtime.stats.phaseArmStarts} vel=${runtime.stats.velocityArmStarts} edge=${runtime.stats.extremeArmStarts}`,
    report
      ? formatSignalLine(`BEST NET ${report.confidenceTier || '-'}`, report)
      : 'BEST NET: n/a',
    rawReport
      ? formatSignalLine('BEST RAW', rawReport)
      : 'BEST RAW: n/a',
  ];
  return `${lines.join('\n')}\n`;
}

function buildHeartbeatDebugText() {
  const report = bestNetReportCandidate();
  const rawReport = runtime.bestSignal || runtime.lastLt1Event || null;
  const current = currentBestNow();
  const lines = [
    `boot=${runtime.bootIso}`,
    `now=${new Date().toISOString()}`,
    `instance=${INSTANCE_NAME}`,
    `watchlist_file=${runtime.watchlistFile || '-'}`,
    `pairs=${runtime.stats.pairCount}`,
    `assets=${runtime.stats.assetCount}`,
    `candidate_starts=${runtime.stats.candidateStarts}`,
    `candidate_ends=${runtime.stats.candidateEnds}`,
    `below_one_events=${runtime.stats.belowOneEvents}`,
    `lt1_windows=${runtime.stats.lt1Windows}`,
    `best_observed_sum=${runtime.stats.bestObservedSum == null ? '-' : runtime.stats.bestObservedSum.toFixed(4)}`,
    `best_now_sum=${current && Number.isFinite(current.sum) ? current.sum.toFixed(4) : '-'}`,
    `best_now_label=${current && current.label ? current.label : '-'}`,
    `report_kind=${report && report.reportKind ? report.reportKind : '-'}`,
    `raw_report_kind=${rawReport && rawReport.reportKind ? rawReport.reportKind : '-'}`,
    `bestSum=${report && Number.isFinite(report.bestSum) ? report.bestSum.toFixed(4) : '-'}` ,
    `bestEdge=${report && Number.isFinite(report.bestEdge) ? report.bestEdge.toFixed(4) : '-'}` ,
    `grossOnMinSize=${report && Number.isFinite(report.grossOnMinSize) ? report.grossOnMinSize.toFixed(4) : '-'}` ,
    `netAfterFeesEstimate=${report && Number.isFinite(report.netAfterFeesEstimate) ? report.netAfterFeesEstimate.toFixed(4) : '-'}` ,
    `net=${report && Number.isFinite(report.net) ? report.net.toFixed(4) : '-'}` ,
    `rawBestSum=${rawReport && Number.isFinite(rawReport.bestSum) ? rawReport.bestSum.toFixed(4) : '-'}` ,
    `rawNetAfterFeesEstimate=${rawReport && Number.isFinite(rawReport.netAfterFeesEstimate) ? rawReport.netAfterFeesEstimate.toFixed(4) : '-'}` ,
    `active_captures=${runtime.activeCaptureByPair.size}`,
    `active_lt1=${activeLt1Count()}`,
    `qualified_lt1_events=${runtime.stats.qualifiedLt1Events}`,
    `confident_lt1_events=${runtime.stats.confidentLt1Events}`,
    `deep_lt1_events=${runtime.stats.deepLt1Events}`,
    `net_positive_raw_events=${runtime.stats.netPositiveRawEvents}`,
    `strong_signal_events=${runtime.stats.strongSignalEvents}`,
    `last_positive_raw_at=${runtime.stats.lastPositiveRawAt || '-'}`,
    `phase_arm_starts=${runtime.stats.phaseArmStarts}`,
    `depth_arm_starts=${runtime.stats.depthArmStarts}`,
    `velocity_arm_starts=${runtime.stats.velocityArmStarts}`,
    `extreme_arm_starts=${runtime.stats.extremeArmStarts}`,
    `sharp_arm_starts=${runtime.stats.sharpArmStarts}`,
    `last_lt1_event_at=${runtime.stats.lastLt1EventAt || '-'}`,
    `last_qualified_at=${runtime.stats.lastQualifiedAt || '-'}`,
    `last_confident_at=${runtime.stats.lastConfidentAt || '-'}`,
    `ws_messages=${runtime.stats.wsMessages}`,
    `ws_opened_at=${runtime.wsOpenedAtMs ? iso(runtime.wsOpenedAtMs) : '-'}`,
    `ws_closed_at=${runtime.wsClosedAtMs ? iso(runtime.wsClosedAtMs) : '-'}`,
  ];
  return `${lines.join('\n')}\n`;
}

function writeAlertTexts(rawEvent, netEvent) {
  if (rawEvent) safeWriteText(FILES.lastRawAlert, `${formatSignalLine('RAW LT1', rawEvent, { withPrices: true })}\n`);
  if (netEvent) safeWriteText(FILES.lastNetAlert, `${formatSignalLine(netEvent.confident ? 'CONFIDENT' : 'QUALIFIED', netEvent, { withPrices: true })}\n`);
}

function addRawFeed(event) {
  const item = compactFeedItem({ ...event, layer: 'raw', observedAtIso: event.lt1AtIso || event.observedAtIso || null, bestSum: event.bestSum != null ? event.bestSum : event.sum, humanText: formatSignalLine('RAW LT1', event, { withPrices: true }), smsText: formatSignalLine('RAW LT1', event) });
  appendJsonLine(FILES.rawFeed, item);
  pushRecent(runtime.recentRawFeed, item);
}

function addNetFeed(event) {
  const item = compactFeedItem({ ...event, layer: event.confident ? 'confident' : 'qualified', observedAtIso: event.confirmedAtIso || event.observedAtIso || event.lt1AtIso || null, bestSum: event.bestSum != null ? event.bestSum : event.sum, humanText: formatSignalLine(event.confident ? 'CONFIDENT' : 'QUALIFIED', event, { withPrices: true }), smsText: formatSignalLine(event.confident ? 'CONFIDENT' : 'QUALIFIED', event) });
  appendJsonLine(FILES.netFeed, item);
  pushRecent(runtime.recentNetFeed, item);
}

function nowMs() {
  return Date.now();
}

function iso(ms) {
  return new Date(ms).toISOString();
}

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseTs(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    if (/^\d{10,16}$/.test(value)) return Number(value);
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

function priceLevelBest(levels, side) {
  if (!Array.isArray(levels) || !levels.length) return { price: null, size: null };
  let best = null;
  for (const row of levels) {
    const price = num(row && row.price);
    const size = num(row && row.size);
    if (!Number.isFinite(price)) continue;
    if (best == null) {
      best = { price, size };
      continue;
    }
    if (side === 'bid') {
      if (price > best.price) best = { price, size };
    } else {
      if (price < best.price) best = { price, size };
    }
  }
  return best || { price: null, size: null };
}

function scanWatchlistFiles() {
  const envFile = process.env.MICROBREACH_WATCHLIST_FILE;
  const explicit = envFile ? [envFile] : [];
  const canned = [
    path.join(DATA_DIR, 'crypto15m_watchlist.json'),
    path.join(DATA_DIR, 'crypto15m_watchlist.latest.json'),
    path.join(DATA_DIR, 'crypto15m_watchlist_current.json'),
    path.join(DATA_DIR, 'crypto15m_watchlist_state.json'),
    path.join(DATA_DIR, 'crypto15m_watchlist_snapshot.json'),
    path.join(DATA_DIR, 'watchlist.json'),
  ];
  const found = new Set([...explicit, ...canned].filter(Boolean));
  try {
    for (const name of fs.readdirSync(DATA_DIR)) {
      if (!name.endsWith('.json')) continue;
      const lower = name.toLowerCase();
      if (lower.includes('watchlist') || (lower.includes('crypto15m') && lower.includes('market'))) {
        found.add(path.join(DATA_DIR, name));
      }
    }
  } catch (_) {}
  return [...found].filter((file) => {
    try {
      return fs.statSync(file).isFile();
    } catch (_) {
      return false;
    }
  }).sort((a, b) => {
    try {
      return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
    } catch (_) {
      return 0;
    }
  });
}

function deepCollectArrays(root) {
  const out = [];
  const seen = new Set();
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      if (node.length) out.push(node);
      for (const item of node) walk(item);
      return;
    }
    for (const value of Object.values(node)) walk(value);
  })(root);
  return out;
}

function normalizeKey(value) {
  return String(value == null ? '' : value).trim();
}

function extractPairFromDirect(entry, idx) {
  if (!entry || typeof entry !== 'object') return null;

  const yesAssetId = pickFirst(entry, [
    'yesAssetId', 'yes_asset_id', 'yesTokenId', 'yes_token_id', 'yesClobTokenId', 'yes_clob_token_id',
  ]);
  const noAssetId = pickFirst(entry, [
    'noAssetId', 'no_asset_id', 'noTokenId', 'no_token_id', 'noClobTokenId', 'no_clob_token_id',
  ]);

  let yes = normalizeToken(yesAssetId);
  let no = normalizeToken(noAssetId);

  if ((!yes || !no) && Array.isArray(entry.clobTokenIds) && entry.clobTokenIds.length >= 2) {
    yes = yes || normalizeToken(entry.clobTokenIds[0]);
    no = no || normalizeToken(entry.clobTokenIds[1]);
  }
  if ((!yes || !no) && Array.isArray(entry.assets_ids) && entry.assets_ids.length >= 2) {
    yes = yes || normalizeToken(entry.assets_ids[0]);
    no = no || normalizeToken(entry.assets_ids[1]);
  }
  if ((!yes || !no) && Array.isArray(entry.assetIds) && entry.assetIds.length >= 2) {
    yes = yes || normalizeToken(entry.assetIds[0]);
    no = no || normalizeToken(entry.assetIds[1]);
  }

  if (!yes || !no) return null;

  const label = pickFirst(entry, ['question', 'title', 'slug', 'marketSlug', 'ticker']) || `pair_${idx + 1}`;
  const pairKey =
    pickFirst(entry, ['pairKey', 'conditionId', 'condition_id', 'market', 'marketId', 'slug']) ||
    `${yes}:${no}`;

  const startMs = parseTs(pickFirst(entry, [
    'startTime', 'start_time', 'startDate', 'start_date', 'windowStart', 'window_start', 'opensAt', 'open_time',
  ]));
  const endMs = parseTs(pickFirst(entry, [
    'endTime', 'end_time', 'endDate', 'end_date', 'windowEnd', 'window_end', 'closeTime', 'close_time', 'expiresAt',
  ]));

  return {
    pairKey: normalizeKey(pairKey),
    label: String(label),
    marketId: normalizeKey(pickFirst(entry, ['market', 'marketId', 'conditionId', 'condition_id']) || pairKey),
    slug: normalizeKey(pickFirst(entry, ['slug', 'marketSlug', 'ticker']) || ''),
    yesAssetId: yes,
    noAssetId: no,
    startMs,
    endMs,
    sourceKind: 'direct',
  };
}

function extractPairsFromOutcomeRows(rows) {
  const byMarket = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const outcome = String(pickFirst(row, ['outcome', 'side', 'position', 'name']) || '').trim().toLowerCase();
    if (!outcome) continue;
    const tokenId = normalizeToken(pickFirst(row, ['asset_id', 'assetId', 'token_id', 'tokenId', 'clobTokenId', 'clob_token_id']));
    if (!tokenId) continue;
    if (outcome !== 'yes' && outcome !== 'no') continue;
    const marketId = normalizeKey(pickFirst(row, ['market', 'marketId', 'conditionId', 'condition_id', 'slug', 'question']) || '');
    if (!marketId) continue;
    const slot = byMarket.get(marketId) || {
      pairKey: marketId,
      marketId,
      label: String(pickFirst(row, ['question', 'title', 'slug']) || marketId),
      slug: normalizeKey(pickFirst(row, ['slug', 'ticker']) || ''),
      startMs: parseTs(pickFirst(row, ['startTime', 'start_time', 'startDate', 'start_date', 'windowStart', 'window_start'])),
      endMs: parseTs(pickFirst(row, ['endTime', 'end_time', 'endDate', 'end_date', 'windowEnd', 'window_end', 'closeTime', 'close_time'])),
      sourceKind: 'outcome_rows',
    };
    if (outcome === 'yes') slot.yesAssetId = tokenId;
    if (outcome === 'no') slot.noAssetId = tokenId;
    byMarket.set(marketId, slot);
  }
  return [...byMarket.values()].filter((x) => x.yesAssetId && x.noAssetId);
}

function pickFirst(obj, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] != null && obj[key] !== '') {
      return obj[key];
    }
  }
  return null;
}

function normalizeToken(token) {
  if (token == null || token === '') return null;
  const s = String(token).trim();
  return s ? s : null;
}


function round6(x) {
  return Math.round(x * 1000000) / 1000000;
}

function feeEstimateUsd(price, shares) {
  if (!Number.isFinite(price) || !Number.isFinite(shares)) return null;
  const fee = shares * price * 0.25 * Math.pow(price * (1 - price), 2);
  return round6(fee);
}

function tradeMetricsFromSnapshot(snapshot) {
  const shares = Number.isFinite(snapshot.minAskSize) ? snapshot.minAskSize : null;
  const entryCostOnMinSize = shares == null ? null : round6(shares * snapshot.sum);
  const grossOnMinSize = shares == null ? null : round6(shares * (1 - snapshot.sum));
  const yesFeeEstimate = feeEstimateUsd(snapshot.yesAsk, shares);
  const noFeeEstimate = feeEstimateUsd(snapshot.noAsk, shares);
  const feeEstimateOnMinSize = (yesFeeEstimate == null || noFeeEstimate == null) ? null : round6(yesFeeEstimate + noFeeEstimate);
  const netAfterFeesEstimate = (grossOnMinSize == null || feeEstimateOnMinSize == null) ? null : round6(grossOnMinSize - feeEstimateOnMinSize);
  const net = (shares == null || feeEstimateOnMinSize == null) ? null : round6(shares - feeEstimateOnMinSize);
  const bestEdge = Number.isFinite(snapshot.sum) ? round6(1 - snapshot.sum) : null;
  const qualified = !!(
    snapshot.belowOne &&
    Number.isFinite(netAfterFeesEstimate) && netAfterFeesEstimate >= QUALIFIED_MIN_NET &&
    Number.isFinite(shares) && shares >= QUALIFIED_MIN_ASK_SIZE &&
    Number.isFinite(snapshot.skewMs) && snapshot.skewMs <= QUALIFIED_MAX_SKEW_MS
  );
  let confidenceScore = 0;
  if (snapshot.belowOne) confidenceScore += 40;
  if (Number.isFinite(bestEdge)) {
    if (bestEdge >= 0.05) confidenceScore += 24;
    else if (bestEdge >= 0.02) confidenceScore += 18;
    else if (bestEdge >= 0.01) confidenceScore += 12;
    else if (bestEdge > 0) confidenceScore += 6;
  }
  if (Number.isFinite(netAfterFeesEstimate)) {
    if (netAfterFeesEstimate >= 1.0) confidenceScore += 24;
    else if (netAfterFeesEstimate >= 0.5) confidenceScore += 20;
    else if (netAfterFeesEstimate >= QUALIFIED_MIN_NET) confidenceScore += 14;
    else if (netAfterFeesEstimate > 0) confidenceScore += 8;
  }
  if (Number.isFinite(shares)) {
    if (shares >= 100) confidenceScore += 16;
    else if (shares >= 50) confidenceScore += 12;
    else if (shares >= QUALIFIED_MIN_ASK_SIZE) confidenceScore += 8;
    else if (shares >= 5) confidenceScore += 3;
  }
  if (Number.isFinite(snapshot.skewMs)) {
    if (snapshot.skewMs <= 5) confidenceScore += 10;
    else if (snapshot.skewMs <= 10) confidenceScore += 8;
    else if (snapshot.skewMs <= QUALIFIED_MAX_SKEW_MS) confidenceScore += 5;
    else if (snapshot.skewMs <= 50) confidenceScore += 2;
  }
  if (Number.isFinite(snapshot.askBalance)) {
    if (snapshot.askBalance >= 0.45) confidenceScore += 8;
    else if (snapshot.askBalance >= 0.35) confidenceScore += 6;
    else if (snapshot.askBalance >= 0.2) confidenceScore += 3;
  }
  if (['hot', 'live-early', 'live-mid', 'live-late'].includes(snapshot.phase)) confidenceScore += 4;
  let confidenceTier = 'D';
  if (confidenceScore >= 90) confidenceTier = 'A';
  else if (confidenceScore >= 70) confidenceTier = 'B';
  else if (confidenceScore >= 45) confidenceTier = 'C';
  const strongSignal = !!(
    snapshot.belowOne &&
    Number.isFinite(snapshot.sum) && snapshot.sum <= STRONG_SIGNAL_SUM &&
    Number.isFinite(netAfterFeesEstimate) && netAfterFeesEstimate >= STRONG_SIGNAL_MIN_NET &&
    Number.isFinite(shares) && shares >= STRONG_SIGNAL_MIN_ASK_SIZE &&
    Number.isFinite(snapshot.skewMs) && snapshot.skewMs <= QUALIFIED_MAX_SKEW_MS
  );
  return {
    shares,
    entryCostOnMinSize,
    bestEdge,
    grossOnMinSize,
    yesFeeEstimate,
    noFeeEstimate,
    feeEstimateOnMinSize,
    netAfterFeesEstimate,
    net,
    qualified,
    strongSignal,
    confidenceScore,
    confidenceTier,
  };
}

function isConfidentCandidate(snapshot, metrics, capture) {
  const shares = metrics.shares;
  const net = metrics.netAfterFeesEstimate;
  const skewOk = Number.isFinite(snapshot.skewMs) && snapshot.skewMs <= CONFIDENT_MAX_SKEW_MS;
  const stableHits = !!(capture && (capture.belowOneCount || 0) >= CONFIDENT_MIN_HITS);
  const stableSpan = !!(capture && capture.firstBelowOneTsMs != null && (snapshot.tsMs - capture.firstBelowOneTsMs) >= CONFIDENT_MIN_SPAN_MS);
  const strongEdge = Number.isFinite(snapshot.sum) && snapshot.sum <= CONFIDENT_STRONG_SUM && Number.isFinite(shares) && shares >= CONFIDENT_STRONG_MIN_SIZE && Number.isFinite(net) && net > 0;
  const stableQualified = (
    snapshot.belowOne &&
    skewOk &&
    Number.isFinite(shares) && shares >= CONFIDENT_MIN_ASK_SIZE &&
    Number.isFinite(net) && net >= CONFIDENT_MIN_NET &&
    stableHits && stableSpan
  );
  const topTier = (
    snapshot.belowOne &&
    skewOk &&
    metrics.confidenceTier === 'A' &&
    Number.isFinite(net) && net > 0
  );
  return strongEdge || stableQualified || topTier;
}

function candidateForReport(pair, snapshot, trigger, capture) {
  const metrics = tradeMetricsFromSnapshot(snapshot);
  const confident = isConfidentCandidate(snapshot, metrics, capture || null);
  let reportKind = 'raw';
  if (confident) reportKind = 'confident';
  else if (metrics.qualified) reportKind = 'qualified';
  return {
    trigger,
    observedAtMs: snapshot.tsMs,
    observedAtIso: snapshot.tsIso,
    pairKey: pair.pairKey,
    label: pair.label,
    marketId: pair.marketId,
    slug: pair.slug,
    phase: snapshot.phase,
    bestSum: snapshot.sum,
    bestEdge: metrics.bestEdge,
    grossOnMinSize: metrics.grossOnMinSize,
    feeEstimateOnMinSize: metrics.feeEstimateOnMinSize,
    netAfterFeesEstimate: metrics.netAfterFeesEstimate,
    net: metrics.net,
    entryCostOnMinSize: metrics.entryCostOnMinSize,
    minAskSize: snapshot.minAskSize,
    askBalance: snapshot.askBalance,
    skewMs: snapshot.skewMs,
    yesAsk: snapshot.yesAsk,
    noAsk: snapshot.noAsk,
    confidenceScore: metrics.confidenceScore,
    confidenceTier: metrics.confidenceTier,
    qualified: metrics.qualified,
    strongSignal: metrics.strongSignal,
    confident,
    reportKind,
  };
}

function betterCandidate(a, b) {
  if (!a) return b;
  if (!b) return a;
  const rank = (x) => x && x.reportKind === 'confident' ? 3 : (x && x.reportKind === 'qualified' ? 2 : 1);
  const ar = rank(a);
  const br = rank(b);
  if (br > ar) return b;
  if (ar > br) return a;
  const an = Number.isFinite(a.netAfterFeesEstimate) ? a.netAfterFeesEstimate : -Infinity;
  const bn = Number.isFinite(b.netAfterFeesEstimate) ? b.netAfterFeesEstimate : -Infinity;
  if (bn > an + 1e-9) return b;
  if (an > bn + 1e-9) return a;
  const ag = Number.isFinite(a.grossOnMinSize) ? a.grossOnMinSize : -Infinity;
  const bg = Number.isFinite(b.grossOnMinSize) ? b.grossOnMinSize : -Infinity;
  if (bg > ag + 1e-9) return b;
  if (ag > bg + 1e-9) return a;
  const asu = Number.isFinite(a.bestSum) ? a.bestSum : Infinity;
  const bsu = Number.isFinite(b.bestSum) ? b.bestSum : Infinity;
  if (bsu < asu - 1e-9) return b;
  if (asu < bsu - 1e-9) return a;
  return (b.observedAtMs || 0) >= (a.observedAtMs || 0) ? b : a;
}

function updateBestSignals(pair, snapshot, trigger, capture) {
  if (!snapshot.belowOne) return;
  const candidate = candidateForReport(pair, snapshot, trigger, capture || null);
  runtime.bestSignal = betterCandidate(runtime.bestSignal, candidate);
  if (Number.isFinite(candidate.netAfterFeesEstimate) && candidate.netAfterFeesEstimate > 0) {
    runtime.bestPositiveRawSignal = betterCandidate(runtime.bestPositiveRawSignal, candidate);
    runtime.stats.lastPositiveRawAt = candidate.observedAtIso;
  }
  if (candidate.strongSignal) {
    runtime.bestStrongSignal = betterCandidate(runtime.bestStrongSignal, candidate);
  }
  if (candidate.qualified) {
    const prev = runtime.bestQualifiedSignal;
    runtime.bestQualifiedSignal = betterCandidate(runtime.bestQualifiedSignal, candidate);
    if (prev !== runtime.bestQualifiedSignal) {
      runtime.stats.lastQualifiedAt = candidate.observedAtIso;
    }
  }
  if (candidate.confident) {
    const prev = runtime.bestConfidentSignal;
    runtime.bestConfidentSignal = betterCandidate(runtime.bestConfidentSignal, candidate);
    if (prev !== runtime.bestConfidentSignal) {
      runtime.stats.lastConfidentAt = candidate.observedAtIso;
    }
  }
}

function isFastPhase(phase) {
  return phase === 'hot' || phase === 'live-early' || phase === 'live-mid' || phase === 'live-late';
}

function dynamicHoldMs(snapshot) {
  let hold = HOLD_MS;
  if (snapshot && isFastPhase(snapshot.phase)) hold += 500;
  if (snapshot && Number.isFinite(snapshot.sum) && snapshot.sum <= STRONG_SIGNAL_SUM) hold += 700;
  else if (snapshot && Number.isFinite(snapshot.sum) && snapshot.sum <= 1.0) hold += 500;
  else if (snapshot && Number.isFinite(snapshot.sum) && snapshot.sum <= 1.01) hold += 250;
  if (snapshot && ((Number.isFinite(snapshot.yesAsk) && (snapshot.yesAsk <= EXTREME_SIDE_LOW || snapshot.yesAsk >= EXTREME_SIDE_HIGH)) || (Number.isFinite(snapshot.noAsk) && (snapshot.noAsk <= EXTREME_SIDE_LOW || snapshot.noAsk >= EXTREME_SIDE_HIGH)))) hold += 250;
  return hold;
}

function recentVelocityDelta(pairKey, snapshot) {
  const ring = runtime.ringByPair.get(pairKey) || [];
  if (!ring.length) return null;
  const recent = ring.slice(Math.max(0, ring.length - 6));
  let oldest = null;
  for (const x of recent) {
    if (!x || !Number.isFinite(x.sum)) continue;
    if (!oldest || x.tsMs < oldest.tsMs) oldest = x;
  }
  if (!oldest || !Number.isFinite(snapshot.sum)) return null;
  return round4(oldest.sum - snapshot.sum);
}

function captureStartReason(snapshot) {
  if (!snapshot || !Number.isFinite(snapshot.sum)) return null;
  const fast = isFastPhase(snapshot.phase);
  if (snapshot.sum <= ENTER_SUM) return 'enter_sum';
  const ring = runtime.ringByPair.get(snapshot.pairKey) || [];
  const prev = ring.length ? ring[ring.length - 1] : null;
  const sharpImprove = !!(prev && Number.isFinite(prev.sum) && (prev.sum - snapshot.sum) >= SHARP_IMPROVE_DELTA && snapshot.sum <= PRE_NEAR_SUM);
  const phaseNear = fast && snapshot.sum <= FAST_PHASE_PRE_ARM_SUM;
  const depthNear = fast && snapshot.sum <= FAST_PHASE_PRE_NEAR_SUM && Number.isFinite(snapshot.askBalance) && snapshot.askBalance <= DEPTH_COLLAPSE_BALANCE;
  const velocityDelta = recentVelocityDelta(snapshot.pairKey, snapshot);
  const velocityNear = fast && Number.isFinite(velocityDelta) && velocityDelta >= VELOCITY_TRIGGER_DELTA && snapshot.sum <= VELOCITY_TRIGGER_SUM && Number.isFinite(snapshot.minAskSize) && snapshot.minAskSize >= VELOCITY_MIN_ASK_SIZE && Number.isFinite(snapshot.skewMs) && snapshot.skewMs <= Math.max(QUALIFIED_MAX_SKEW_MS * 2, 40);
  const extremeSide = fast && snapshot.sum <= EXTREME_SIDE_ARM_SUM && Number.isFinite(snapshot.minAskSize) && snapshot.minAskSize >= 8 && ((Number.isFinite(snapshot.yesAsk) && (snapshot.yesAsk <= EXTREME_SIDE_LOW || snapshot.yesAsk >= EXTREME_SIDE_HIGH)) || (Number.isFinite(snapshot.noAsk) && (snapshot.noAsk <= EXTREME_SIDE_LOW || snapshot.noAsk >= EXTREME_SIDE_HIGH)));
  if (velocityNear) return 'velocity';
  if (extremeSide) return 'extreme_side';
  if (depthNear) return 'depth_near';
  if (phaseNear) return 'phase_near';
  if (sharpImprove) return 'sharp_improve';
  return null;
}

function shouldStartCapture(pair, snapshot) {
  return captureStartReason(snapshot);
}

function bestNetReportCandidate() {
  return runtime.bestStrongSignal || runtime.bestConfidentSignal || runtime.bestQualifiedSignal || runtime.lastConfidentEvent || null;
}

function bestReportCandidate() {
  return bestNetReportCandidate() || runtime.bestSignal || runtime.lastLt1Event || null;
}

function loadWatchlist() {
  const files = scanWatchlistFiles();
  if (!files.length) {
    throw new Error(`watchlist json not found under ${DATA_DIR}`);
  }

  let chosen = null;
  let raw = null;
  let parsed = null;
  let lastErr = null;
  for (const file of files) {
    try {
      raw = fs.readFileSync(file, 'utf8');
      parsed = JSON.parse(raw);
      chosen = file;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!chosen) throw lastErr || new Error('watchlist parse failed');

  const pairs = [];
  const arrays = deepCollectArrays(parsed);
  for (const arr of arrays) {
    for (let i = 0; i < arr.length; i += 1) {
      const direct = extractPairFromDirect(arr[i], i);
      if (direct) pairs.push(direct);
    }
    const grouped = extractPairsFromOutcomeRows(arr);
    for (const item of grouped) pairs.push(item);
  }

  const unique = new Map();
  for (const pair of pairs) {
    if (!pair || !pair.yesAssetId || !pair.noAssetId) continue;
    const key = normalizeKey(pair.pairKey || `${pair.yesAssetId}:${pair.noAssetId}`);
    if (unique.has(key)) continue;
    unique.set(key, {
      ...pair,
      pairKey: key,
      label: pair.label || key,
      sourceFile: chosen,
    });
  }

  const out = [...unique.values()];
  if (!out.length) {
    throw new Error(`watchlist found but parser extracted 0 yes/no pairs: ${chosen}`);
  }

  out.sort((a, b) => {
    const at = a.startMs || Number.MAX_SAFE_INTEGER;
    const bt = b.startMs || Number.MAX_SAFE_INTEGER;
    return at - bt || String(a.label).localeCompare(String(b.label));
  });

  return { file: chosen, pairs: out, parsed };
}

function phaseOfPair(pair, t) {
  const start = Number.isFinite(pair.startMs) ? pair.startMs : null;
  const end = Number.isFinite(pair.endMs) ? pair.endMs : null;
  if (!start && !end) return 'unknown';
  if (end != null && t >= end) return 'expired';
  if (start != null) {
    const toStart = start - t;
    if (toStart > 15 * 60 * 1000) return 'cold';
    if (toStart > 90 * 1000) return 'warmup';
    if (toStart > 0) return 'hot';
  }
  if (end != null) {
    const toEnd = end - t;
    if (toEnd > 10 * 60 * 1000) return 'live-early';
    if (toEnd > 3 * 60 * 1000) return 'live-mid';
    if (toEnd > 0) return 'live-late';
  }
  return 'unknown';
}

function applyWatchlist(snapshot) {
  runtime.watchlistFile = snapshot.file;
  runtime.watchlistReloadedAtMs = nowMs();
  runtime.stats.watchlistReloads += 1;
  runtime.lastWatchlistError = null;

  const pairByKey = new Map();
  const pairByAssetId = new Map();
  const assetIds = [];

  for (const pair of snapshot.pairs) {
    pairByKey.set(pair.pairKey, pair);
    pairByAssetId.set(pair.yesAssetId, { pairKey: pair.pairKey, side: 'yes' });
    pairByAssetId.set(pair.noAssetId, { pairKey: pair.pairKey, side: 'no' });
    assetIds.push(pair.yesAssetId, pair.noAssetId);
  }

  runtime.pairs = snapshot.pairs;
  runtime.pairByKey = pairByKey;
  runtime.pairByAssetId = pairByAssetId;
  runtime.assetIds = [...new Set(assetIds)];
  runtime.stats.pairCount = runtime.pairs.length;
  runtime.stats.assetCount = runtime.assetIds.length;

  resubscribeDiff();
  sweepActiveCaptures();
  flushState();
}

function resubscribeDiff() {
  if (!runtime.ws || runtime.ws.readyState !== WebSocket.OPEN) return;
  const next = new Set(runtime.assetIds);
  const add = [...next].filter((x) => !runtime.subscribedAssetIds.has(x));
  const remove = [...runtime.subscribedAssetIds].filter((x) => !next.has(x));
  const chunks = (arr, n) => {
    const out = [];
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
    return out;
  };
  let offset = 0;
  for (const group of chunks(add, 200)) {
    setTimeout(() => {
      sendWs({ assets_ids: group, operation: 'subscribe' });
      for (const assetId of group) runtime.subscribedAssetIds.add(assetId);
      runtime.stats.subscribeOps += group.length;
    }, offset);
    offset += SUBSCRIBE_STAGGER_MS;
  }
  for (const group of chunks(remove, 200)) {
    setTimeout(() => {
      sendWs({ assets_ids: group, operation: 'unsubscribe' });
      for (const assetId of group) runtime.subscribedAssetIds.delete(assetId);
      runtime.stats.unsubscribeOps += group.length;
    }, offset);
    offset += SUBSCRIBE_STAGGER_MS;
  }
}

function sendWs(payload) {
  if (!runtime.ws || runtime.ws.readyState !== WebSocket.OPEN) return;
  runtime.ws.send(JSON.stringify(payload));
}

function connectWs() {
  if (runtime.ws && (runtime.ws.readyState === WebSocket.OPEN || runtime.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const ws = new WebSocket(WS_URL);
  runtime.ws = ws;
  ws.on('open', () => {
    runtime.wsOpenedAtMs = nowMs();
    console.log(`[b48] ws open assets=${runtime.assetIds.length} file=${runtime.watchlistFile || '-'} url=${WS_URL}`);
    runtime.subscribedAssetIds = new Set();
    sendWs({
      type: 'market',
      assets_ids: runtime.assetIds,
      custom_feature_enabled: CUSTOM_FEATURE_ENABLED,
    });
    for (const assetId of runtime.assetIds) runtime.subscribedAssetIds.add(assetId);
    runtime.stats.subscribeOps += runtime.assetIds.length;
    writeHeartbeat();
  });
  ws.on('message', (buf) => {
    runtime.stats.wsMessages += 1;
    const text = String(buf);
    let payload;
    try {
      payload = JSON.parse(text);
    } catch (_) {
      return;
    }
    const events = Array.isArray(payload) ? payload : [payload];
    for (const event of events) handleWsEvent(event);
  });
  ws.on('close', (code, reason) => {
    runtime.wsClosedAtMs = nowMs();
    console.log(`[b48] ws close code=${code} reason=${String(reason || '')}`);
    scheduleReconnect();
  });
  ws.on('error', (err) => {
    console.log(`[b48] ws error ${String(err && err.message || err)}`);
  });
}

function scheduleReconnect() {
  if (runtime.reconnectTimer) return;
  runtime.reconnectTimer = setTimeout(() => {
    runtime.reconnectTimer = null;
    connectWs();
  }, 3000);
}

function handleWsEvent(event) {
  if (!event || typeof event !== 'object') return;
  const type = event.event_type;
  if (type === 'book') {
    runtime.stats.wsBook += 1;
    const bestBid = priceLevelBest(event.bids, 'bid');
    const bestAsk = priceLevelBest(event.asks, 'ask');
    updateSideState({
      assetId: normalizeToken(event.asset_id),
      marketId: event.market,
      source: 'book',
      bestBid: bestBid.price,
      bestAsk: bestAsk.price,
      bidSize: bestBid.size,
      askSize: bestAsk.size,
      exchangeTsMs: parseTs(event.timestamp),
    });
    return;
  }
  if (type === 'best_bid_ask') {
    runtime.stats.wsBestBidAsk += 1;
    updateSideState({
      assetId: normalizeToken(event.asset_id),
      marketId: event.market,
      source: 'best_bid_ask',
      bestBid: num(event.best_bid),
      bestAsk: num(event.best_ask),
      bidSize: null,
      askSize: null,
      exchangeTsMs: parseTs(event.timestamp),
    });
    return;
  }
  if (type === 'price_change' && Array.isArray(event.price_changes)) {
    runtime.stats.wsPriceChange += 1;
    const ts = parseTs(event.timestamp);
    for (const row of event.price_changes) {
      updateSideState({
        assetId: normalizeToken(row.asset_id),
        marketId: event.market,
        source: 'price_change',
        bestBid: num(row.best_bid),
        bestAsk: num(row.best_ask),
        bidSize: null,
        askSize: null,
        exchangeTsMs: ts,
      });
    }
  }
}

function updateSideState(patch) {
  const assetId = patch.assetId;
  if (!assetId) return;
  if (!runtime.pairByAssetId.has(assetId)) return;

  const current = runtime.sideStateByAsset.get(assetId) || {
    assetId,
    bestBid: null,
    bestAsk: null,
    bidSize: null,
    askSize: null,
    marketId: null,
    source: null,
    exchangeTsMs: null,
    localTsMs: null,
  };
  const next = {
    ...current,
    marketId: patch.marketId || current.marketId || null,
    source: patch.source || current.source || null,
    exchangeTsMs: patch.exchangeTsMs || current.exchangeTsMs || null,
    localTsMs: nowMs(),
  };
  if (patch.bestBid != null) next.bestBid = patch.bestBid;
  if (patch.bestAsk != null) next.bestAsk = patch.bestAsk;
  if (patch.bidSize != null) next.bidSize = patch.bidSize;
  if (patch.askSize != null) next.askSize = patch.askSize;

  runtime.sideStateByAsset.set(assetId, next);

  const ref = runtime.pairByAssetId.get(assetId);
  if (ref) buildPairSnapshot(ref.pairKey);
}

function buildPairSnapshot(pairKey) {
  const pair = runtime.pairByKey.get(pairKey);
  if (!pair) return;
  const yes = runtime.sideStateByAsset.get(pair.yesAssetId);
  const no = runtime.sideStateByAsset.get(pair.noAssetId);
  if (!yes || !no) return;
  if (!Number.isFinite(yes.bestAsk) || !Number.isFinite(no.bestAsk)) return;

  const t = nowMs();
  const ageMsYes = t - (yes.localTsMs || t);
  const ageMsNo = t - (no.localTsMs || t);
  if (ageMsYes > FRESH_MS || ageMsNo > FRESH_MS) return;

  const sum = round4(yes.bestAsk + no.bestAsk);
  const minAskSize = finiteMin(yes.askSize, no.askSize);
  const maxAskSize = finiteMax(yes.askSize, no.askSize);
  const askBalance = maxAskSize > 0 ? round4((minAskSize || 0) / maxAskSize) : null;
  const snapshot = {
    tsMs: t,
    tsIso: iso(t),
    pairKey,
    label: pair.label,
    marketId: pair.marketId,
    slug: pair.slug,
    phase: phaseOfPair(pair, t),
    yesAssetId: pair.yesAssetId,
    noAssetId: pair.noAssetId,
    yesAsk: yes.bestAsk,
    noAsk: no.bestAsk,
    yesBid: yes.bestBid,
    noBid: no.bestBid,
    yesAskSize: yes.askSize,
    noAskSize: no.askSize,
    minAskSize,
    askBalance,
    sum,
    grossPer100Shares: round4((1 - sum) * 100),
    belowOne: sum < 1,
    armed: sum <= ENTER_SUM,
    ageMsA: ageMsYes,
    ageMsB: ageMsNo,
    skewMs: Math.abs((yes.localTsMs || t) - (no.localTsMs || t)),
    sourceA: yes.source,
    sourceB: no.source,
    exchangeTsA: yes.exchangeTsMs || null,
    exchangeTsB: no.exchangeTsMs || null,
    raw: {
      yes: slimSide(yes),
      no: slimSide(no),
    },
    liquid: {
      sum,
      belowOne: sum < 1,
      minAskSize,
      askBalance,
      grossPer100Shares: round4((1 - sum) * 100),
    },
  };
  snapshot.velocityDelta = recentVelocityDelta(pairKey, snapshot);
  snapshot.extremeSide = ((Number.isFinite(snapshot.yesAsk) && (snapshot.yesAsk <= EXTREME_SIDE_LOW || snapshot.yesAsk >= EXTREME_SIDE_HIGH)) || (Number.isFinite(snapshot.noAsk) && (snapshot.noAsk <= EXTREME_SIDE_LOW || snapshot.noAsk >= EXTREME_SIDE_HIGH))) ? true : false;
  snapshot.startReason = captureStartReason(snapshot);
  snapshot.trade = tradeMetricsFromSnapshot(snapshot);

  pushRing(pairKey, snapshot);
  captureLogic(pair, snapshot);

  if (runtime.stats.bestObservedSum == null || sum < runtime.stats.bestObservedSum) {
    runtime.stats.bestObservedSum = sum;
  }
}

function slimSide(x) {
  return {
    bestBid: x.bestBid,
    bestAsk: x.bestAsk,
    bidSize: x.bidSize,
    askSize: x.askSize,
    source: x.source,
    exchangeTsMs: x.exchangeTsMs,
    localTsMs: x.localTsMs,
  };
}

function pushRing(pairKey, snapshot) {
  const ring = runtime.ringByPair.get(pairKey) || [];
  const last = ring[ring.length - 1];
  if (
    last &&
    last.sum === snapshot.sum &&
    last.yesAsk === snapshot.yesAsk &&
    last.noAsk === snapshot.noAsk &&
    last.yesAskSize === snapshot.yesAskSize &&
    last.noAskSize === snapshot.noAskSize &&
    (snapshot.tsMs - last.tsMs) < 40
  ) {
    return;
  }
  ring.push(snapshot);
  while (ring.length > PREBUFFER + MAX_CAPTURE) ring.shift();
  runtime.ringByPair.set(pairKey, ring);
}

function captureLogic(pair, snapshot) {
  const existing = runtime.activeCaptureByPair.get(pair.pairKey) || null;
  if (!existing) {
    const startReason = shouldStartCapture(pair, snapshot);
    if (startReason) startCapture(pair, snapshot, startReason);
    return;
  }

  existing.lastSeenTsMs = snapshot.tsMs;
  if (!existing.snapshots.length || existing.snapshots[existing.snapshots.length - 1].tsMs !== snapshot.tsMs) {
    existing.snapshots.push(snapshot);
    if (existing.snapshots.length > MAX_CAPTURE) existing.snapshots.shift();
  }
  if (snapshot.sum < existing.bestObservedSum) {
    existing.bestObservedSum = snapshot.sum;
    existing.captureUntilMs = snapshot.tsMs + dynamicHoldMs(snapshot);
  }
  if (snapshot.sum <= ENTER_SUM) {
    existing.captureUntilMs = snapshot.tsMs + dynamicHoldMs(snapshot);
  }
  if (snapshot.belowOne) {
    existing.belowOneCount += 1;
    if (existing.firstBelowOneTsMs == null) existing.firstBelowOneTsMs = snapshot.tsMs;
    existing.lastBelowOneTsMs = snapshot.tsMs;
    runtime.stats.belowOneEvents += 1;
    runtime.stats.lastBelowOneAt = snapshot.tsIso;
    if (Number.isFinite(snapshot.sum) && snapshot.sum <= 0.97) runtime.stats.deepLt1Events += 1;
    const snapMetrics = tradeMetricsFromSnapshot(snapshot);
    if (Number.isFinite(snapMetrics.netAfterFeesEstimate) && snapMetrics.netAfterFeesEstimate > 0) runtime.stats.netPositiveRawEvents += 1;
    if (snapMetrics.strongSignal) runtime.stats.strongSignalEvents += 1;
    if (existing.lt1Emitted) {
      updateBestSignals(pair, snapshot, 'repeat_hit', existing);
      maybeEmitConfidentEvent(pair, existing, snapshot, 'repeat_hit', tradeMetricsFromSnapshot(snapshot));
    } else {
      emitLt1Event(pair, existing, snapshot, existing.belowOneCount === 1 ? 'first_hit' : 'repeat_hit');
    }
  }
  if (existing.minObservedSum == null || snapshot.sum < existing.minObservedSum) {
    existing.minObservedSum = snapshot.sum;
  }
  if (snapshot.minAskSize != null) {
    if (existing.maxMinAskSize == null || snapshot.minAskSize > existing.maxMinAskSize) {
      existing.maxMinAskSize = snapshot.minAskSize;
    }
  }

  const shouldClose = snapshot.tsMs > existing.captureUntilMs && snapshot.sum > EXIT_SUM;
  if (shouldClose) endCapture(pair, existing, snapshot, 'exit_sum');
}

function pairLikeFromCapture(capture) {
  return {
    pairKey: capture.pairKey,
    label: capture.label,
    marketId: capture.marketId,
    slug: capture.slug,
  };
}

function emitLt1Event(pair, capture, snapshot, trigger) {
  if (capture.lt1Emitted) return;
  const metrics = tradeMetricsFromSnapshot(snapshot);
  const event = {
    type: 'microbreach_lt1',
    trigger,
    pairKey: pair.pairKey,
    label: pair.label,
    marketId: pair.marketId,
    slug: pair.slug,
    watchlistFile: capture.watchlistFile,
    startReason: capture.startReason || null,
    startedAtMs: capture.startedAtMs,
    startedAtIso: capture.startedAtIso,
    lt1AtMs: snapshot.tsMs,
    lt1AtIso: snapshot.tsIso,
    bestObservedSum: finiteMin(capture.bestObservedSum, snapshot.sum),
    sum: snapshot.sum,
    belowOneCount: capture.belowOneCount,
    minAskSize: snapshot.minAskSize,
    askBalance: snapshot.askBalance,
    phase: snapshot.phase,
    ageMsA: snapshot.ageMsA,
    ageMsB: snapshot.ageMsB,
    skewMs: snapshot.skewMs,
    bestSum: snapshot.sum,
    bestEdge: metrics.bestEdge,
    entryCostOnMinSize: metrics.entryCostOnMinSize,
    grossOnMinSize: metrics.grossOnMinSize,
    feeEstimateOnMinSize: metrics.feeEstimateOnMinSize,
    netAfterFeesEstimate: metrics.netAfterFeesEstimate,
    net: metrics.net,
    confidenceScore: metrics.confidenceScore,
    confidenceTier: metrics.confidenceTier,
    qualified: metrics.qualified,
    confident: false,
    snapshot,
  };
  capture.lt1Emitted = true;
  capture.firstLt1Event = event;
  runtime.lastLt1Event = event;
  runtime.stats.lt1Windows += 1;
  runtime.stats.lastLt1EventAt = snapshot.tsIso;
  if (metrics.qualified) {
    runtime.stats.qualifiedLt1Events += 1;
    runtime.stats.lastQualifiedAt = snapshot.tsIso;
  }
  updateBestSignals(pair, snapshot, trigger, capture);
  appendJsonLine(FILES.lt1Ledger, event);
  addRawFeed(event);
  writeAlertTexts(event, null);
  if (metrics.qualified && Number.isFinite(metrics.netAfterFeesEstimate) && metrics.netAfterFeesEstimate > 0) {
    addNetFeed({ ...event, type: 'microbreach_net', confident: false });
  }
  maybeEmitConfidentEvent(pair, capture, snapshot, trigger, metrics);
  console.log(`[b56] RAW ${pair.label} sum=${snapshot.sum.toFixed(4)} edge=${metrics.bestEdge == null ? '-' : metrics.bestEdge.toFixed(4)} gross=${metrics.grossOnMinSize == null ? '-' : metrics.grossOnMinSize.toFixed(4)} netAfterFees=${metrics.netAfterFeesEstimate == null ? '-' : metrics.netAfterFeesEstimate.toFixed(4)} tier=${metrics.confidenceTier} qualified=${metrics.qualified}`);
}

function maybeEmitConfidentEvent(pair, capture, snapshot, trigger, metrics) {
  const candidate = candidateForReport(pair, snapshot, trigger, capture);
  if (!candidate.confident) return;
  const prev = capture.confidentEvent || null;
  const best = betterCandidate(prev, candidate);
  if (prev && best === prev) return;
  const event = {
    type: 'microbreach_qualified',
    trigger,
    pairKey: pair.pairKey,
    label: pair.label,
    marketId: pair.marketId,
    slug: pair.slug,
    watchlistFile: capture.watchlistFile,
    startReason: capture.startReason || null,
    startedAtMs: capture.startedAtMs,
    startedAtIso: capture.startedAtIso,
    confirmedAtMs: snapshot.tsMs,
    confirmedAtIso: snapshot.tsIso,
    belowOneCount: capture.belowOneCount,
    bestObservedSum: finiteMin(capture.bestObservedSum, snapshot.sum),
    firstBelowOneAtIso: capture.firstBelowOneTsMs ? iso(capture.firstBelowOneTsMs) : null,
    stableMs: capture.firstBelowOneTsMs == null ? null : (snapshot.tsMs - capture.firstBelowOneTsMs),
    ...candidate,
    snapshot,
  };
  capture.confidentEvent = event;
  runtime.lastConfidentEvent = event;
  runtime.stats.confidentLt1Events += 1;
  runtime.stats.lastConfidentAt = snapshot.tsIso;
  runtime.bestConfidentSignal = betterCandidate(runtime.bestConfidentSignal, event);
  appendJsonLine(FILES.qualifiedLedger, event);
  if (Number.isFinite(candidate.netAfterFeesEstimate) && candidate.netAfterFeesEstimate > 0) {
    addNetFeed(event);
    writeAlertTexts(null, event);
  }
  console.log(`[b56] NET ${pair.label} sum=${snapshot.sum.toFixed(4)} netAfterFees=${candidate.netAfterFeesEstimate == null ? '-' : candidate.netAfterFeesEstimate.toFixed(4)} size=${candidate.minAskSize == null ? '-' : candidate.minAskSize.toFixed(2)} kind=${candidate.reportKind}`);
}

function synthSnapshotFromCapture(capture) {
  const last = capture.snapshots[capture.snapshots.length - 1] || capture.preSnapshots[capture.preSnapshots.length - 1] || null;
  if (last) return last;
  const tsMs = capture.lastSeenTsMs || capture.startedAtMs || nowMs();
  return {
    tsMs,
    tsIso: iso(tsMs),
    sum: capture.bestObservedSum == null ? ENTER_SUM : capture.bestObservedSum,
    minAskSize: capture.maxMinAskSize,
  };
}

function sweepActiveCaptures() {
  const t = nowMs();
  const staleMs = Math.max(HOLD_MS * 4, 5000);
  for (const capture of [...runtime.activeCaptureByPair.values()]) {
    const pairMissing = !runtime.pairByKey.has(capture.pairKey);
    const stale = capture.lastSeenTsMs != null && (t - capture.lastSeenTsMs) > staleMs;
    if (!pairMissing && !stale) continue;
    const pair = runtime.pairByKey.get(capture.pairKey) || pairLikeFromCapture(capture);
    const snap = synthSnapshotFromCapture(capture);
    endCapture(pair, capture, snap, pairMissing ? 'watchlist_drop' : 'stale_timeout');
  }
}

function startCapture(pair, snapshot, reason) {
  const ring = runtime.ringByPair.get(pair.pairKey) || [];
  const pre = ring.slice(Math.max(0, ring.length - PREBUFFER - 1), Math.max(0, ring.length - 1));
  const capture = {
    pairKey: pair.pairKey,
    label: pair.label,
    marketId: pair.marketId,
    slug: pair.slug,
    watchlistFile: runtime.watchlistFile,
    startedAtMs: snapshot.tsMs,
    startedAtIso: snapshot.tsIso,
    captureUntilMs: snapshot.tsMs + dynamicHoldMs(snapshot),
    lastSeenTsMs: snapshot.tsMs,
    preSnapshots: pre,
    snapshots: [snapshot],
    belowOneCount: snapshot.belowOne ? 1 : 0,
    firstBelowOneTsMs: snapshot.belowOne ? snapshot.tsMs : null,
    lastBelowOneTsMs: snapshot.belowOne ? snapshot.tsMs : null,
    bestObservedSum: snapshot.sum,
    minObservedSum: snapshot.sum,
    maxMinAskSize: snapshot.minAskSize,
    lt1Emitted: false,
    firstLt1Event: null,
    confidentEvent: null,
    startReason: reason || snapshot.startReason || 'enter_sum',
  };
  runtime.activeCaptureByPair.set(pair.pairKey, capture);
  runtime.stats.candidateStarts += 1;
  runtime.stats.lastStartAt = snapshot.tsIso;
  const startReason = capture.startReason || 'enter_sum';
  if (startReason === 'phase_near') runtime.stats.phaseArmStarts += 1;
  else if (startReason === 'depth_near') runtime.stats.depthArmStarts += 1;
  else if (startReason === 'velocity') runtime.stats.velocityArmStarts += 1;
  else if (startReason === 'extreme_side') runtime.stats.extremeArmStarts += 1;
  else if (startReason === 'sharp_improve') runtime.stats.sharpArmStarts += 1;
  if (snapshot.belowOne) {
    runtime.stats.belowOneEvents += 1;
    runtime.stats.lastBelowOneAt = snapshot.tsIso;
    emitLt1Event(pair, capture, snapshot, 'start_hit');
    console.log(`[b56] LT1-start ${pair.label} sum=${snapshot.sum.toFixed(4)} phase=${snapshot.phase} reason=${capture.startReason}`);
    return;
  }
  console.log(`[b56] start ${pair.label} sum=${snapshot.sum.toFixed(4)} phase=${snapshot.phase} reason=${capture.startReason}`);
}

function endCapture(pair, capture, snapshot, reason) {
  runtime.activeCaptureByPair.delete(pair.pairKey);
  runtime.stats.candidateEnds += 1;
  runtime.stats.lastEndAt = snapshot.tsIso;

  const allSnapshots = [...capture.preSnapshots, ...capture.snapshots];
  const best = allSnapshots.reduce((acc, x) => (!acc || x.sum < acc.sum ? x : acc), null);
  const event = {
    type: 'microbreach_window',
    reason,
    pairKey: pair.pairKey,
    label: pair.label,
    marketId: pair.marketId,
    slug: pair.slug,
    watchlistFile: capture.watchlistFile,
    startReason: capture.startReason || null,
    startedAtMs: capture.startedAtMs,
    startedAtIso: capture.startedAtIso,
    endedAtMs: snapshot.tsMs,
    endedAtIso: snapshot.tsIso,
    durationMs: snapshot.tsMs - capture.startedAtMs,
    belowOneCount: capture.belowOneCount,
    hadBelowOne: capture.belowOneCount > 0,
    lastBelowOneTsMs: capture.lastBelowOneTsMs,
    bestObservedSum: capture.bestObservedSum,
    minObservedSum: capture.minObservedSum,
    maxMinAskSize: capture.maxMinAskSize,
    bestSnapshot: best,
    preSnapshots: capture.preSnapshots,
    snapshots: capture.snapshots,
    firstLt1Event: capture.firstLt1Event || null,
    confidentEvent: capture.confidentEvent || null,
  };
  appendJsonLine(FILES.ledger, event);
  if (event.hadBelowOne) {
    console.log(`[b56] LT1 ${pair.label} best=${event.bestObservedSum.toFixed(4)} belowOneCount=${event.belowOneCount}`);
  } else {
    console.log(`[b56] end ${pair.label} best=${event.bestObservedSum.toFixed(4)} durMs=${event.durationMs}`);
  }
  flushSummary(event);
}

function finiteMin(a, b) {
  const vals = [a, b].filter((x) => Number.isFinite(x));
  if (!vals.length) return null;
  return Math.min(...vals);
}

function finiteMax(a, b) {
  const vals = [a, b].filter((x) => Number.isFinite(x));
  if (!vals.length) return null;
  return Math.max(...vals);
}

function activeLt1Count() {
  let n = 0;
  for (const capture of runtime.activeCaptureByPair.values()) {
    if ((capture.belowOneCount || 0) > 0) n += 1;
  }
  return n;
}

function round4(x) {
  return Math.round(x * 10000) / 10000;
}

function flushSummary(lastEvent) {
  const active = [...runtime.activeCaptureByPair.values()].map((x) => ({
    pairKey: x.pairKey,
    label: x.label,
    startedAtIso: x.startedAtIso,
    bestObservedSum: x.bestObservedSum,
    belowOneCount: x.belowOneCount,
    confident: !!x.confidentEvent,
    snapshots: x.snapshots.length,
  }));
  const report = bestNetReportCandidate();
  const rawReport = runtime.bestSignal || runtime.lastLt1Event || null;
  const summary = {
    bootIso: runtime.bootIso,
    nowIso: new Date().toISOString(),
    nowMs: nowMs(),
    watchlistFile: runtime.watchlistFile,
    watchlistReloadedAtMs: runtime.watchlistReloadedAtMs,
    stats: runtime.stats,
    config: {
      enterSum: ENTER_SUM,
      preArmSum: PRE_ARM_SUM,
      preNearSum: PRE_NEAR_SUM,
      fastPhasePreArmSum: FAST_PHASE_PRE_ARM_SUM,
      fastPhasePreNearSum: FAST_PHASE_PRE_NEAR_SUM,
      velocityTriggerSum: VELOCITY_TRIGGER_SUM,
      velocityTriggerDelta: VELOCITY_TRIGGER_DELTA,
      velocityMinAskSize: VELOCITY_MIN_ASK_SIZE,
      extremeSideLow: EXTREME_SIDE_LOW,
      extremeSideHigh: EXTREME_SIDE_HIGH,
      extremeSideArmSum: EXTREME_SIDE_ARM_SUM,
      strongSignalSum: STRONG_SIGNAL_SUM,
      strongSignalMinNet: STRONG_SIGNAL_MIN_NET,
      strongSignalMinAskSize: STRONG_SIGNAL_MIN_ASK_SIZE,
      depthCollapseBalance: DEPTH_COLLAPSE_BALANCE,
      sharpImproveDelta: SHARP_IMPROVE_DELTA,
      qualifiedMinAskSize: QUALIFIED_MIN_ASK_SIZE,
      qualifiedMaxSkewMs: QUALIFIED_MAX_SKEW_MS,
      qualifiedMinNet: QUALIFIED_MIN_NET,
      confidentMinHits: CONFIDENT_MIN_HITS,
      confidentMinSpanMs: CONFIDENT_MIN_SPAN_MS,
      confidentMinAskSize: CONFIDENT_MIN_ASK_SIZE,
      confidentMaxSkewMs: CONFIDENT_MAX_SKEW_MS,
      confidentMinNet: CONFIDENT_MIN_NET,
      confidentStrongSum: CONFIDENT_STRONG_SUM,
      confidentStrongMinSize: CONFIDENT_STRONG_MIN_SIZE,
      exitSum: EXIT_SUM,
      freshMs: FRESH_MS,
      holdMs: HOLD_MS,
      prebuffer: PREBUFFER,
      maxCapture: MAX_CAPTURE,
      wsUrl: WS_URL,
      customFeatureEnabled: CUSTOM_FEATURE_ENABLED,
    },
    active,
    report: report || null,
    reportKind: report ? (report.reportKind || 'qualified') : null,
    bestSum: report ? report.bestSum : null,
    bestEdge: report ? report.bestEdge : null,
    grossOnMinSize: report ? report.grossOnMinSize : null,
    netAfterFeesEstimate: report ? report.netAfterFeesEstimate : null,
    net: report ? report.net : null,
    rawReport: rawReport || null,
    rawReportKind: rawReport ? (rawReport.reportKind || 'raw') : null,
    rawBestSum: rawReport ? rawReport.bestSum : null,
    rawBestEdge: rawReport ? rawReport.bestEdge : null,
    rawGrossOnMinSize: rawReport ? rawReport.grossOnMinSize : null,
    rawNetAfterFeesEstimate: rawReport ? rawReport.netAfterFeesEstimate : null,
    lastEvent: lastEvent || runtime.lastConfidentEvent || runtime.lastLt1Event || null,
    lastLt1Event: runtime.lastLt1Event || null,
    lastConfidentEvent: runtime.lastConfidentEvent || null,
    bestSignal: runtime.bestSignal || null,
    bestPositiveRawSignal: runtime.bestPositiveRawSignal || null,
    bestStrongSignal: runtime.bestStrongSignal || null,
    bestQualifiedSignal: runtime.bestQualifiedSignal || null,
    bestConfidentSignal: runtime.bestConfidentSignal || null,
    recentRawFeed: runtime.recentRawFeed,
    recentNetFeed: runtime.recentNetFeed,
    heartbeatText: buildHeartbeatHumanText().trimEnd(),
    reportText: buildReportHumanText().trimEnd(),
    lastRawAlertText: runtime.lastLt1Event ? formatSignalLine('RAW LT1', runtime.lastLt1Event, { withPrices: true }) : null,
    lastNetAlertText: runtime.lastConfidentEvent ? formatSignalLine(runtime.lastConfidentEvent.confident ? 'CONFIDENT' : 'QUALIFIED', runtime.lastConfidentEvent, { withPrices: true }) : null,
  };
  safeWriteText(FILES.summary, `${JSON.stringify(summary, null, 2)}\n`);
  writeHeartbeat();
}

function writeHeartbeat() {
  safeWriteText(FILES.heartbeat, buildHeartbeatHumanText());
  safeWriteText(FILES.heartbeatDebug, buildHeartbeatDebugText());
  safeWriteText(FILES.report, buildReportHumanText());
  safeWriteText(FILES.reportDebug, buildHeartbeatDebugText());
}

function flushState() {
  const state = {
    bootIso: runtime.bootIso,
    nowIso: new Date().toISOString(),
    watchlistFile: runtime.watchlistFile,
    watchlistReloadedAtMs: runtime.watchlistReloadedAtMs,
    pairCount: runtime.stats.pairCount,
    assetCount: runtime.stats.assetCount,
    pairs: runtime.pairs,
  };
  safeWriteText(FILES.state, `${JSON.stringify(state, null, 2)}\n`);
}

function periodicStatus() {
  sweepActiveCaptures();
  const t = nowMs();
  if (!runtime.stats.lastStatusAt || (t - parseTs(runtime.stats.lastStatusAt)) >= STATUS_LOG_MS) {
    runtime.stats.lastStatusAt = iso(t);
    const report = bestNetReportCandidate();
    const rawReport = runtime.bestSignal || runtime.lastLt1Event || null;
    console.log(`[b56] status pairs=${runtime.stats.pairCount} assets=${runtime.stats.assetCount} bestObservedSum=${runtime.stats.bestObservedSum == null ? '-' : runtime.stats.bestObservedSum.toFixed(4)} strong=${runtime.stats.strongSignalEvents} rawNetPlus=${runtime.stats.netPositiveRawEvents} reportKind=${report && report.reportKind ? report.reportKind : '-'} bestSum=${report && Number.isFinite(report.bestSum) ? report.bestSum.toFixed(4) : '-'} bestEdge=${report && Number.isFinite(report.bestEdge) ? report.bestEdge.toFixed(4) : '-'} grossOnMinSize=${report && Number.isFinite(report.grossOnMinSize) ? report.grossOnMinSize.toFixed(4) : '-'} netAfterFeesEstimate=${report && Number.isFinite(report.netAfterFeesEstimate) ? report.netAfterFeesEstimate.toFixed(4) : '-'} net=${report && Number.isFinite(report.net) ? report.net.toFixed(4) : '-'} rawBestSum=${rawReport && Number.isFinite(rawReport.bestSum) ? rawReport.bestSum.toFixed(4) : '-'} rawNetAfterFeesEstimate=${rawReport && Number.isFinite(rawReport.netAfterFeesEstimate) ? rawReport.netAfterFeesEstimate.toFixed(4) : '-'} active=${runtime.activeCaptureByPair.size} activeLt1=${activeLt1Count()} confident=${runtime.stats.confidentLt1Events} ws=${runtime.stats.wsMessages}`);
  }
  flushSummary(null);
  const debug = {
    nowIso: new Date().toISOString(),
    watchlistFile: runtime.watchlistFile,
    sideStateSample: [...runtime.sideStateByAsset.values()].slice(0, 8),
    activeCaptures: [...runtime.activeCaptureByPair.values()].map((x) => ({
      pairKey: x.pairKey,
      label: x.label,
      startedAtIso: x.startedAtIso,
      bestObservedSum: x.bestObservedSum,
      belowOneCount: x.belowOneCount,
      confident: !!x.confidentEvent,
      snapshots: x.snapshots.length,
      lt1Emitted: !!x.lt1Emitted,
    })),
    lastLt1Event: runtime.lastLt1Event || null,
    lastConfidentEvent: runtime.lastConfidentEvent || null,
    bestSignal: runtime.bestSignal || null,
    bestPositiveRawSignal: runtime.bestPositiveRawSignal || null,
    bestStrongSignal: runtime.bestStrongSignal || null,
    bestQualifiedSignal: runtime.bestQualifiedSignal || null,
    bestConfidentSignal: runtime.bestConfidentSignal || null,
    recentRawFeed: runtime.recentRawFeed,
    recentNetFeed: runtime.recentNetFeed,
    heartbeatText: buildHeartbeatHumanText().trimEnd(),
    reportText: buildReportHumanText().trimEnd(),
    lastRawAlertText: runtime.lastLt1Event ? formatSignalLine('RAW LT1', runtime.lastLt1Event, { withPrices: true }) : null,
    lastNetAlertText: runtime.lastConfidentEvent ? formatSignalLine(runtime.lastConfidentEvent.confident ? 'CONFIDENT' : 'QUALIFIED', runtime.lastConfidentEvent, { withPrices: true }) : null,
  };
  safeWriteText(FILES.debug, `${JSON.stringify(debug, null, 2)}\n`);
}

function watchlistTick() {
  try {
    const loaded = loadWatchlist();
    const stat = fs.statSync(loaded.file);
    if (loaded.file !== runtime.watchlistFile || stat.mtimeMs !== runtime.watchlistMtimeMs) {
      runtime.watchlistMtimeMs = stat.mtimeMs;
      applyWatchlist(loaded);
      console.log(`[b48] watchlist loaded pairs=${loaded.pairs.length} file=${loaded.file}`);
    }
  } catch (err) {
    runtime.lastWatchlistError = String(err && err.message || err);
    console.log(`[b48] watchlist error ${runtime.lastWatchlistError}`);
  }
}

function cleanupAndExit(code) {
  try {
    flushSummary(null);
  } catch (_) {}
  try {
    if (runtime.ws) runtime.ws.close();
  } catch (_) {}
  process.exit(code);
}

process.on('SIGINT', () => cleanupAndExit(0));
process.on('SIGTERM', () => cleanupAndExit(0));

watchlistTick();
connectWs();
setInterval(watchlistTick, WATCHLIST_RELOAD_MS);
setInterval(periodicStatus, SUMMARY_FLUSH_MS);
flushSummary(null);
writeHeartbeat();
