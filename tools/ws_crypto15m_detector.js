#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const tls = require('tls');
const crypto = require('crypto');
const https = require('https');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const WATCHLIST_PATH = path.join(DATA_DIR, 'crypto15m_watchlist.json');
const HITS_NDJSON_PATH = path.join(DATA_DIR, 'crypto15m_ws_hits.ndjson');
const LATEST_HIT_PATH = path.join(DATA_DIR, 'crypto15m_ws_last_hit.json');
const QUALITY_HITS_NDJSON_PATH = path.join(DATA_DIR, 'crypto15m_ws_quality_hits.ndjson');
const QUALITY_LATEST_HIT_PATH = path.join(DATA_DIR, 'crypto15m_ws_quality_last_hit.json');
const HEARTBEAT_PATH = path.join(DATA_DIR, 'crypto15m_ws_heartbeat.txt');
const STATE_PATH = path.join(DATA_DIR, 'crypto15m_ws_state.json');
const WINDOWS_PATH = path.join(DATA_DIR, 'crypto15m_ws_windows.json');
const BEST_PATH = path.join(DATA_DIR, 'crypto15m_ws_best.json');
const TRANSITIONS_NDJSON_PATH = path.join(DATA_DIR, 'crypto15m_ws_state_transitions.ndjson');
const PRESIGNALS_NDJSON_PATH = path.join(DATA_DIR, 'crypto15m_ws_presignals.ndjson');
const EXEC_CANDIDATES_NDJSON_PATH = path.join(DATA_DIR, 'crypto15m_ws_exec_candidates.ndjson');
const EXEC_LATEST_CANDIDATE_PATH = path.join(DATA_DIR, 'crypto15m_ws_exec_candidate_last.json');
const ALMOST_STATS_PATH = path.join(DATA_DIR, 'crypto15m_ws_almost_stats.json');
const OPPORTUNITY_SUMMARY_PATH = path.join(DATA_DIR, 'crypto15m_ws_opportunity_summary.json');
const OPPORTUNITY_LEDGER_PATH = path.join(DATA_DIR, 'crypto15m_ws_opportunity_ledger.ndjson');
const BREACH_LEDGER_PATH = path.join(DATA_DIR, 'crypto15m_ws_breach_ledger.ndjson');
const BREACH_SUMMARY_PATH = path.join(DATA_DIR, 'crypto15m_ws_breach_summary.json');
const BREACH_LATEST_PATH = path.join(DATA_DIR, 'crypto15m_ws_breach_latest.json');
const NEAR_FOCUS_LEDGER_PATH = path.join(DATA_DIR, 'crypto15m_ws_near_focus_ledger.ndjson');
const NEAR_FOCUS_SUMMARY_PATH = path.join(DATA_DIR, 'crypto15m_ws_near_focus_summary.json');
const BREACH_REJECT_LEDGER_PATH = path.join(DATA_DIR, 'crypto15m_ws_breach_reject_ledger.ndjson');
const REJECT_BREAKDOWN_PATH = path.join(DATA_DIR, 'crypto15m_ws_reject_breakdown.json');
const ENV_PATH = path.join(ROOT, '.env');
const DETECTOR_VERSION = 'b47';

function nowIso() {
  return new Date().toISOString();
}

function log(level, msg, meta) {
  const suffix = meta ? ` ${JSON.stringify(meta)}` : '';
  console.log(`[${nowIso()}] [${level}] ${msg}${suffix}`);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readTextSafe(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (_) {
    return null;
  }
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return null;
  }
}

function writeFileAtomic(file, content) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

function appendFileSafe(file, content) {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, content);
}

function parseEnvFile(file) {
  const out = {};
  const txt = readTextSafe(file);
  if (!txt) return out;
  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const envFile = parseEnvFile(ENV_PATH);
const ENV = { ...envFile, ...process.env };

function envNumber(keys, fallback) {
  for (const key of keys) {
    const raw = ENV[key];
    if (raw == null || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function envString(keys, fallback = '') {
  for (const key of keys) {
    const raw = ENV[key];
    if (raw != null && String(raw).trim() !== '') return String(raw).trim();
  }
  return fallback;
}

const CFG = {
  wsHost: 'ws-subscriptions-clob.polymarket.com',
  wsPath: '/ws/market',
  signalSumLt: envNumber(['POLYYESNO_WS_SIGNAL_SUM_LT', 'WS_SIGNAL_SUM_LT'], 1.0),
  qualityMinEdge: envNumber(['POLYYESNO_WS_QUALITY_MIN_EDGE', 'WS_QUALITY_MIN_EDGE'], 0.01),
  qualityMinAsk: envNumber(['POLYYESNO_WS_QUALITY_MIN_ASK', 'WS_QUALITY_MIN_ASK'], 0.01),
  qualityLegFreshMs: envNumber(['POLYYESNO_WS_QUALITY_LEG_FRESH_MS', 'WS_QUALITY_LEG_FRESH_MS'], 4000),
  qualityMaxSkewMs: envNumber(['POLYYESNO_WS_QUALITY_MAX_SKEW_MS', 'WS_QUALITY_MAX_SKEW_MS'], 2500),
  qualityConfirmCount: envNumber(['POLYYESNO_WS_QUALITY_CONFIRM_COUNT', 'WS_QUALITY_CONFIRM_COUNT'], 2),
  qualityConfirmWindowMs: envNumber(['POLYYESNO_WS_QUALITY_CONFIRM_WINDOW_MS', 'WS_QUALITY_CONFIRM_WINDOW_MS'], 15000),
  nearSumLe: envNumber(['POLYYESNO_WS_NEAR_SUM_LE', 'WS_NEAR_SUM_LE'], 1.02),
  depthImbalanceLt: envNumber(['POLYYESNO_WS_DEPTH_IMBALANCE_LT', 'WS_DEPTH_IMBALANCE_LT'], 0.35),
  depthMinAskSize: envNumber(['POLYYESNO_WS_DEPTH_MIN_ASK_SIZE', 'WS_DEPTH_MIN_ASK_SIZE'], 50),
  presignalCooldownMs: envNumber(['POLYYESNO_WS_PRESIGNAL_COOLDOWN_MS', 'WS_PRESIGNAL_COOLDOWN_MS'], 20000),
  reconnectMs: envNumber(['POLYYESNO_WS_RECONNECT_MS', 'WS_RECONNECT_MS'], 5000),
  pingMs: envNumber(['POLYYESNO_WS_PING_MS', 'WS_PING_MS'], 10000),
  heartbeatMs: envNumber(['POLYYESNO_WS_HEARTBEAT_MS', 'WS_HEARTBEAT_MS'], 600000),
  watchlistReloadMs: envNumber(['POLYYESNO_WS_RELOAD_MS', 'WS_RELOAD_MS'], 30000),
  hitCooldownMs: envNumber(['POLYYESNO_WS_HIT_COOLDOWN_MS', 'WS_HIT_COOLDOWN_MS'], 12000),
  qualityCooldownMs: envNumber(['POLYYESNO_WS_QUALITY_COOLDOWN_MS', 'WS_QUALITY_COOLDOWN_MS'], 30000),
  telegramToken: envString(['TG_TOKEN', 'TG_BOT_TOKEN', 'TELEGRAM_BOT_TOKEN', 'BOT_TOKEN', 'TELEGRAM_TOKEN'], ''),
  telegramChatId: envString(['TG_CHAT_ID', 'TELEGRAM_CHAT_ID', 'CHAT_ID', 'ADMIN_CHAT_ID'], ''),
  telegramTag: envString(['POLYYESNO_TG_TAG', 'TG_TAG'], ''),
  telegramHeartbeatMs: envNumber(['POLYYESNO_TG_HEARTBEAT_MS', 'TG_HEARTBEAT_MS'], 300000),
  pollEnabled: envString(['POLYYESNO_WS_POLL_ENABLED', 'WS_POLL_ENABLED'], '1') !== '0',
  hotSetTtlMs: envNumber(['POLYYESNO_WS_HOTSET_TTL_MS', 'WS_HOTSET_TTL_MS'], 90000),
  pollSlowMs: envNumber(['POLYYESNO_WS_POLL_SLOW_MS', 'WS_POLL_SLOW_MS'], 2000),
  pollMediumMs: envNumber(['POLYYESNO_WS_POLL_MEDIUM_MS', 'WS_POLL_MEDIUM_MS'], 700),
  pollBurstMs: envNumber(['POLYYESNO_WS_POLL_BURST_MS', 'WS_POLL_BURST_MS'], 180),
  pollBatchAssetLimit: envNumber(['POLYYESNO_WS_POLL_BATCH_ASSET_LIMIT', 'WS_POLL_BATCH_ASSET_LIMIT'], 16),
  pollTickMs: envNumber(['POLYYESNO_WS_POLL_TICK_MS', 'WS_POLL_TICK_MS'], 100),
  candidateMinGrossUsd: envNumber(['POLYYESNO_WS_CANDIDATE_MIN_GROSS_USD', 'WS_CANDIDATE_MIN_GROSS_USD'], 1.0),
  candidateFreshMs: envNumber(['POLYYESNO_WS_CANDIDATE_FRESH_MS', 'WS_CANDIDATE_FRESH_MS'], 4000),
  candidateCooldownMs: envNumber(['POLYYESNO_WS_CANDIDATE_COOLDOWN_MS', 'WS_CANDIDATE_COOLDOWN_MS'], 30000),
  stateDebounceMs: envNumber(['POLYYESNO_WS_STATE_DEBOUNCE_MS', 'WS_STATE_DEBOUNCE_MS'], 2500),
  stateConfirmCount: envNumber(['POLYYESNO_WS_STATE_CONFIRM_COUNT', 'WS_STATE_CONFIRM_COUNT'], 4),
  presignalConfirmCount: envNumber(['POLYYESNO_WS_PRESIGNAL_CONFIRM_COUNT', 'WS_PRESIGNAL_CONFIRM_COUNT'], 2),
  presignalMinAskSize: envNumber(['POLYYESNO_WS_PRESIGNAL_MIN_ASK_SIZE', 'WS_PRESIGNAL_MIN_ASK_SIZE'], 200),
  stateTransitionCooldownMs: envNumber(['POLYYESNO_WS_STATE_TRANSITION_COOLDOWN_MS', 'WS_STATE_TRANSITION_COOLDOWN_MS'], 4000),
  pairFreshMs: envNumber(['POLYYESNO_WS_PAIR_FRESH_MS', 'WS_PAIR_FRESH_MS'], 2500),
  pairMaxSkewMs: envNumber(['POLYYESNO_WS_PAIR_MAX_SKEW_MS', 'WS_PAIR_MAX_SKEW_MS'], 1500),
  relevantSumLe: envNumber(['POLYYESNO_WS_RELEVANT_SUM_LE', 'WS_RELEVANT_SUM_LE'], 1.05),
  candidateZoneSumLe: envNumber(['POLYYESNO_WS_CANDIDATE_ZONE_SUM_LE', 'WS_CANDIDATE_ZONE_SUM_LE'], 1.02),
  candidateZoneMinAskSize: envNumber(['POLYYESNO_WS_CANDIDATE_ZONE_MIN_ASK_SIZE', 'WS_CANDIDATE_ZONE_MIN_ASK_SIZE'], 200),
  stickyBestMs: envNumber(['POLYYESNO_WS_STICKY_BEST_MS', 'WS_STICKY_BEST_MS'], 4000),
  almostSumLe: envNumber(['POLYYESNO_WS_ALMOST_SUM_LE', 'WS_ALMOST_SUM_LE'], 1.02),
  almostBurstMs: envNumber(['POLYYESNO_WS_ALMOST_BURST_MS', 'WS_ALMOST_BURST_MS'], 12000),
  almostMinCompletedDwellMs: envNumber(['POLYYESNO_WS_ALMOST_MIN_COMPLETED_DWELL_MS', 'WS_ALMOST_MIN_COMPLETED_DWELL_MS'], 750),
  almostEntryDebounceMs: envNumber(['POLYYESNO_WS_ALMOST_ENTRY_DEBOUNCE_MS', 'WS_ALMOST_ENTRY_DEBOUNCE_MS'], 500),
  almostExitDebounceMs: envNumber(['POLYYESNO_WS_ALMOST_EXIT_DEBOUNCE_MS', 'WS_ALMOST_EXIT_DEBOUNCE_MS'], 750),
  almostDecisionConfirmCount: envNumber(['POLYYESNO_WS_ALMOST_DECISION_CONFIRM_COUNT', 'WS_ALMOST_DECISION_CONFIRM_COUNT'], 2),
  almostSessionGapMs: envNumber(['POLYYESNO_WS_ALMOST_SESSION_GAP_MS', 'WS_ALMOST_SESSION_GAP_MS'], 2500),
  rawBreachMinAskSize: envNumber(['POLYYESNO_WS_RAW_BREACH_MIN_ASK_SIZE', 'WS_RAW_BREACH_MIN_ASK_SIZE'], 200),
  rawBreachConfirmCount: envNumber(['POLYYESNO_WS_RAW_BREACH_CONFIRM_COUNT', 'WS_RAW_BREACH_CONFIRM_COUNT'], 1),
  rawBreachWindowMs: envNumber(['POLYYESNO_WS_RAW_BREACH_WINDOW_MS', 'WS_RAW_BREACH_WINDOW_MS'], 1500),
  rawBreachCooldownMs: envNumber(['POLYYESNO_WS_RAW_BREACH_COOLDOWN_MS', 'WS_RAW_BREACH_COOLDOWN_MS'], 15000),
  rawBreachGross100Min: envNumber(['POLYYESNO_WS_RAW_BREACH_GROSS100_MIN', 'WS_RAW_BREACH_GROSS100_MIN'], 0.25),
  rawBreachTelegram: envString(['POLYYESNO_WS_RAW_BREACH_TELEGRAM', 'WS_RAW_BREACH_TELEGRAM'], '1') !== '0',
  nearFocusSumLe: envNumber(['POLYYESNO_WS_NEAR_FOCUS_SUM_LE', 'WS_NEAR_FOCUS_SUM_LE'], 1.01),
  nearFocusMinAskSize: envNumber(['POLYYESNO_WS_NEAR_FOCUS_MIN_ASK_SIZE', 'WS_NEAR_FOCUS_MIN_ASK_SIZE'], 200),
  nearFocusExitGapMs: envNumber(['POLYYESNO_WS_NEAR_FOCUS_EXIT_GAP_MS', 'WS_NEAR_FOCUS_EXIT_GAP_MS'], 1500),
  rawBreachRejectCooldownMs: envNumber(['POLYYESNO_WS_RAW_BREACH_REJECT_COOLDOWN_MS', 'WS_RAW_BREACH_REJECT_COOLDOWN_MS'], 5000),
};

function isNumericId(v) {
  return typeof v === 'string' && /^\d{20,}$/.test(v);
}

function uniq(arr) {
  return [...new Set(arr)];
}

function roundMaybe(n, digits = 6) {
  return Number.isFinite(n) ? Number(n.toFixed(digits)) : null;
}

function arrayDiff(nextArr, prevArr) {
  const prev = new Set(prevArr);
  const next = new Set(nextArr);
  return {
    added: nextArr.filter((id) => !prev.has(id)),
    removed: prevArr.filter((id) => !next.has(id)),
  };
}

function extractIdsDeep(value, out) {
  if (value == null) return;
  if (typeof value === 'string') {
    const s = value.trim();
    if (isNumericId(s)) {
      out.push(s);
      return;
    }
    if ((s.startsWith('[') && s.endsWith(']')) || (s.startsWith('{') && s.endsWith('}'))) {
      try {
        extractIdsDeep(JSON.parse(s), out);
      } catch (_) {}
    }
    const matches = s.match(/\d{20,}/g);
    if (matches) out.push(...matches);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) extractIdsDeep(item, out);
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (/(asset|token|clob).*(id|ids)|^(id|ids)$/i.test(k)) {
        extractIdsDeep(v, out);
      }
    }
    for (const v of Object.values(value)) {
      extractIdsDeep(v, out);
    }
  }
}

function pickLabel(entry) {
  const candidates = [
    entry.question,
    entry.title,
    entry.name,
    entry.slug,
    entry.market_slug,
    entry.marketSlug,
    entry.conditionId,
    entry.condition_id,
    entry.market,
    entry.marketId,
    entry.market_id,
  ];
  for (const c of candidates) {
    if (c != null && String(c).trim()) return String(c).trim();
  }
  return 'unknown-market';
}

function pickMarketId(entry) {
  const candidates = [
    entry.market,
    entry.marketId,
    entry.market_id,
    entry.conditionId,
    entry.condition_id,
    entry.id,
    entry.slug,
  ];
  for (const c of candidates) {
    if (c != null && String(c).trim()) return String(c).trim();
  }
  return null;
}

function findEntries(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const arrayKeys = ['watchlist', 'markets', 'items', 'data', 'results'];
  for (const key of arrayKeys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  for (const val of Object.values(payload)) {
    if (Array.isArray(val)) return val;
  }
  return [];
}

function buildStableWatchlistSignature(markets) {
  const stableRows = markets.map((m) => {
    const ids = [...m.ids].sort();
    return `${m.marketId}|${ids.join('|')}`;
  }).sort();
  return crypto.createHash('sha1').update(stableRows.join('\n')).digest('hex');
}

function loadWatchlist() {
  const payload = readJsonSafe(WATCHLIST_PATH);
  const entries = findEntries(payload);
  const markets = [];
  for (const entry of entries) {
    const ids = uniq((() => {
      const tmp = [];
      extractIdsDeep(entry, tmp);
      return tmp;
    })()).slice(0, 2);
    if (ids.length < 2) continue;
    const marketId = pickMarketId(entry) || ids.join(':');
    const label = pickLabel(entry);
    markets.push({
      marketId,
      label,
      ids,
      raw: entry,
    });
  }
  const dedup = new Map();
  for (const m of markets) {
    const key = `${m.marketId}|${[...m.ids].sort().join('|')}`;
    if (!dedup.has(key)) dedup.set(key, m);
  }
  const finalMarkets = [...dedup.values()];
  const assetIds = uniq(finalMarkets.flatMap((m) => m.ids)).sort();
  const signature = buildStableWatchlistSignature(finalMarkets);
  return { payload, markets: finalMarkets, assetIds, signature };
}

async function sendTelegram(text) {
  if (!CFG.telegramToken || !CFG.telegramChatId) {
    return { ok: false, skipped: true, reason: 'missing_token_or_chat_id' };
  }
  const body = JSON.stringify({
    chat_id: CFG.telegramChatId,
    text,
    disable_web_page_preview: true,
  });
  return new Promise((resolve) => {
    const req = https.request({
      hostname: 'api.telegram.org',
      port: 443,
      path: `/bot${CFG.telegramToken}/sendMessage`,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += String(chunk || ''); });
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode, body: raw.slice(0, 400) }));
    });
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.write(body);
    req.end();
  });
}

async function fetchBooks(assetIds) {
  const ids = uniq((assetIds || []).map((x) => String(x || '').trim()).filter(Boolean));
  if (!ids.length) return [];
  const body = JSON.stringify(ids.map((id) => ({ token_id: id })));
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'clob.polymarket.com',
      port: 443,
      path: '/books',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += String(chunk || ''); });
      res.on('end', () => {
        if (!(res.statusCode >= 200 && res.statusCode < 300)) {
          return reject(new Error(`books http ${res.statusCode}: ${raw.slice(0, 240)}`));
        }
        try {
          const parsed = JSON.parse(raw);
          resolve(Array.isArray(parsed) ? parsed : []);
        } catch (err) {
          reject(new Error(`books bad json: ${err.message}`));
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}


function detectSymbol(label) {
  const s = String(label || '').toLowerCase();
  if (s.includes('bitcoin')) return 'BTC';
  if (s.includes('ethereum')) return 'ETH';
  return 'MKT';
}

function compactLabel(label, marketId) {
  const symbol = detectSymbol(label);
  const rangeMatch = String(label || '').match(/(\d{1,2}:\d{2}(?:AM|PM)-\d{1,2}:\d{2}(?:AM|PM) ET)/i);
  if (rangeMatch) return `${symbol} ${rangeMatch[1]}`;
  if (marketId) return `${symbol} ${marketId}`;
  return String(label || symbol).trim();
}

function telegramSourceTag() {
  const raw = CFG.telegramTag || process.env.HOSTNAME || os.hostname() || 'polyyesno';
  return String(raw).trim().replace(/\..*$/, '');
}

function finiteOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function ratioOrNull(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
  return Math.min(a, b) / Math.max(a, b);
}

function pickAskSizeFromLevel(level) {
  if (level == null) return null;
  if (Array.isArray(level)) {
    if (level.length >= 2) return finiteOrNull(level[1]);
    return null;
  }
  if (typeof level === 'object') {
    return finiteOrNull(level.size ?? level.amount ?? level.qty ?? level.quantity);
  }
  return null;
}

function pickBestAskSizeFromBook(asks) {
  if (!Array.isArray(asks) || asks.length === 0) return null;
  return pickAskSizeFromLevel(asks[0]);
}

function pickAskSize(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const candidates = [
    msg.best_ask_size,
    msg.ask_size,
    msg.bestAskSize,
    msg.askSize,
    msg.size,
    msg.ask_amount,
    msg.best_ask_amount,
  ];
  for (const c of candidates) {
    const n = finiteOrNull(c);
    if (n != null) return n;
  }
  return null;
}

function pollIntervalMs(mode) {
  if (mode === 'burst') return CFG.pollBurstMs;
  if (mode === 'medium') return CFG.pollMediumMs;
  return CFG.pollSlowMs;
}

class RawWebSocketClient {
  constructor({ host, path: wsPath }) {
    this.host = host;
    this.path = wsPath;
    this.socket = null;
    this.connected = false;
    this.handshakeDone = false;
    this.buffer = Buffer.alloc(0);
    this.pingTimer = null;
    this.onText = () => {};
    this.onClose = () => {};
    this.onError = () => {};
    this.heartbeatModes = ['PING', '{}', 'DISABLED'];
    this.heartbeatModeIndex = 0;
    this.lastHeartbeatSentAt = 0;
    this.lastHeartbeatPayload = null;
    this.lastHeartbeatInvalidAt = 0;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const socket = tls.connect({
        host: this.host,
        port: 443,
        servername: this.host,
      });
      this.socket = socket;

      const cleanupReject = (err) => {
        try { socket.destroy(); } catch (_) {}
        reject(err);
      };

      socket.once('secureConnect', () => {
        const req = [
          `GET ${this.path} HTTP/1.1`,
          `Host: ${this.host}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '\r\n',
        ].join('\r\n');
        socket.write(req);
      });

      socket.on('data', (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        if (!this.handshakeDone) {
          const idx = this.buffer.indexOf('\r\n\r\n');
          if (idx === -1) return;
          const head = this.buffer.slice(0, idx).toString('utf8');
          this.buffer = this.buffer.slice(idx + 4);
          if (!/^HTTP\/1\.1 101 /m.test(head)) {
            return cleanupReject(new Error(`ws handshake failed: ${head.split('\n')[0] || 'unknown'}`));
          }
          this.handshakeDone = true;
          this.connected = true;
          this.startPing();
          resolve();
        }
        if (this.handshakeDone) this.flushFrames();
      });

      socket.on('error', (err) => {
        if (!this.handshakeDone) return cleanupReject(err);
        this.onError(err);
      });

      socket.on('close', () => {
        this.stopPing();
        const wasConnected = this.connected;
        this.connected = false;
        if (wasConnected) this.onClose();
      });

      socket.on('end', () => {
        this.stopPing();
        const wasConnected = this.connected;
        this.connected = false;
        if (wasConnected) this.onClose();
      });
    });
  }

  startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (!this.connected) return;
      this.sendHeartbeat();
    }, CFG.pingMs);
    if (this.pingTimer && typeof this.pingTimer.unref === 'function') this.pingTimer.unref();
  }

  stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  sendText(text) {
    if (!this.socket || !this.connected) return;
    const payload = Buffer.from(text);
    const frame = this.makeFrame(0x1, payload);
    this.socket.write(frame);
  }

  sendJson(obj) {
    this.sendText(JSON.stringify(obj));
  }

  sendHeartbeat() {
    const mode = this.heartbeatModes[this.heartbeatModeIndex] || 'DISABLED';
    if (mode === 'DISABLED') return;
    const payload = mode === '{}' ? '{}' : 'PING';
    this.lastHeartbeatPayload = payload;
    this.lastHeartbeatSentAt = Date.now();
    this.sendText(payload);
  }

  handleInvalidOperation() {
    const now = Date.now();
    const sinceHeartbeatMs = this.lastHeartbeatSentAt ? (now - this.lastHeartbeatSentAt) : null;
    const mode = this.heartbeatModes[this.heartbeatModeIndex] || 'DISABLED';
    const nearHeartbeat = sinceHeartbeatMs != null && sinceHeartbeatMs >= 0 && sinceHeartbeatMs <= 3000;
    log('WARN', 'ws server invalid operation', { mode, sinceHeartbeatMs });
    this.lastHeartbeatInvalidAt = now;
    if (!nearHeartbeat) return;

    const prevMode = mode;
    if (this.heartbeatModeIndex < this.heartbeatModes.length - 1) {
      this.heartbeatModeIndex += 1;
      const nextMode = this.heartbeatModes[this.heartbeatModeIndex];
      log('WARN', 'ws heartbeat mode fallback', { from: prevMode, to: nextMode, reason: 'invalid_operation' });
    }
  }

  updateSubscription(added, removed) {
    if (!this.connected) return;
    if (Array.isArray(added) && added.length) {
      this.sendJson({ operation: 'subscribe', assets_ids: added });
    }
    if (Array.isArray(removed) && removed.length) {
      this.sendJson({ operation: 'unsubscribe', assets_ids: removed });
    }
  }

  close() {
    try {
      if (this.socket && !this.socket.destroyed) {
        this.socket.end();
        this.socket.destroy();
      }
    } catch (_) {}
    this.stopPing();
    this.connected = false;
  }

  makeFrame(opcode, payload) {
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    header[0] = 0x80 | opcode;
    const mask = crypto.randomBytes(4);
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i += 1) masked[i] = payload[i] ^ mask[i % 4];
    return Buffer.concat([header, mask, masked]);
  }

  flushFrames() {
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        const big = this.buffer.readBigUInt64BE(2);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
          this.onError(new Error('ws frame too large'));
          this.close();
          return;
        }
        len = Number(big);
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      const frameLen = offset + maskLen + len;
      if (this.buffer.length < frameLen) return;
      const mask = masked ? this.buffer.slice(offset, offset + 4) : null;
      let payload = this.buffer.slice(offset + maskLen, frameLen);
      this.buffer = this.buffer.slice(frameLen);
      if (masked && mask) {
        const unmasked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i += 1) unmasked[i] = payload[i] ^ mask[i % 4];
        payload = unmasked;
      }
      if (opcode === 0x1) {
        this.onText(payload.toString('utf8'));
      } else if (opcode === 0x8) {
        this.close();
        return;
      } else if (opcode === 0x9) {
        const pong = this.makeFrame(0xA, payload);
        this.socket.write(pong);
      }
    }
  }
}

class Detector {
  constructor() {
    this.client = null;
    this.watchlist = loadWatchlist();
    this.assetState = new Map();
    this.marketByAsset = new Map();
    this.marketMap = new Map();
    this.lastWatchlistSignature = '';
    this.lastWatchlistLoadAt = 0;
    this.hitCount = 0;
    this.qualityHitCount = 0;
    this.lastHitByMarket = new Map();
    this.lastQualityByMarket = new Map();
    this.qualityWindowByMarket = new Map();
    this.marketStateById = new Map();
    this.bestByMarket = new Map();
    this.almostStatsByMarket = new Map();
    this.almostGlobal = { entries: 0, exits: 0, completed: 0, totalDwellMs: 0, bestMinSum: null, belowOneCount: 0, lastBelowOneAt: null, sessionSeq: 0, lastEntryAt: null, lastExitAt: null };
    this.lastClosedOpportunity = null;
    this.rawBreachCount = 0;
    this.rawBreachByMarket = new Map();
    this.rawBreachWindowByMarket = new Map();
    this.bestRawBreach = null;
    this.lastRawBreach = null;
    this.rawBreachRejectCount = 0;
    this.rawBreachRejectByKey = new Map();
    this.rawBreachRejectReasonCounts = Object.create(null);
    this.lastRawBreachReject = null;
    this.rejectBreakdown = { cooldown_duplicate: 0, fee_killed: 0, too_small: 0, stale_book: 0, weak_persistence: 0, insufficient_depth: 0 };
    this.rejectBreakdownTimer = null;
    this.nearFocusByMarket = new Map();
    this.nearFocusGlobal = { entries: 0, exits: 0, belowOneCount: 0, bestObservedSum: null, sessionSeq: 0, lastEntryAt: null, lastExitAt: null };
    this.lastNearFocus = null;
    this.lastPresignalByMarket = new Map();
    this.transitionCount = 0;
    this.presignalCount = 0;
    this.reloadTimer = null;
    this.heartbeatTimer = null;
    this.tgHeartbeatTimer = null;
    this.pollTimer = null;
    this.lastPollAt = 0;
    this.pollInFlight = false;
    this.lastPollMode = 'idle';
    this.pollStats = { ok: 0, err: 0, lastError: null, lastAt: null, lastAssets: 0, lastMode: 'idle' };
    this.hotUntilByMarket = new Map();
    this.hotAssetIds = [];
    this.lastNearAt = 0;
    this.lastFactAt = 0;
    this.lastAlmostAt = 0;
    this.stickyBestCurrent = null;
    this.stickyBestCurrentLiquid = null;
    this.execCandidateCount = 0;
    this.lastExecCandidateByMarket = new Map();
    this.connecting = false;
    this.stopped = false;
    this.indexWatchlist(this.watchlist);
  }

  indexWatchlist(w) {
    this.watchlist = w;
    this.marketByAsset.clear();
    this.marketMap.clear();
    for (const market of w.markets) {
      this.marketMap.set(market.marketId, market);
      market.ids.forEach((assetId, idx) => {
        this.marketByAsset.set(assetId, { marketId: market.marketId, slot: idx });
      });
    }
    this.lastWatchlistSignature = w.signature;
    this.lastWatchlistLoadAt = Date.now();
    log('INFO', 'watchlist loaded', { markets: w.markets.length, assets: w.assetIds.length });
    writeFileAtomic(STATE_PATH, JSON.stringify({
      updatedAt: nowIso(),
      markets: w.markets.length,
      assets: w.assetIds.length,
      signature: w.signature,
      detectorVersion: DETECTOR_VERSION,
      config: {
        signalSumLt: CFG.signalSumLt,
        qualityMinEdge: CFG.qualityMinEdge,
        qualityConfirmCount: CFG.qualityConfirmCount,
        qualityConfirmWindowMs: CFG.qualityConfirmWindowMs,
        stateConfirmCount: CFG.stateConfirmCount,
        stateDebounceMs: CFG.stateDebounceMs,
      },
    }, null, 2));
  }

  computeTrackedBests() {
    let rawBest = null;
    let liquidBest = null;
    for (const market of this.watchlist.markets) {
      const best = this.bestByMarket.get(market.marketId) || {};
      const bestRaw = best.bestRawEver || best.bestEver || null;
      const bestLiquid = best.bestLiquidEver || null;
      if (bestRaw && (!rawBest || bestRaw.sum < rawBest.sum || (bestRaw.sum === rawBest.sum && (bestRaw.minAskSize || 0) > (rawBest.minAskSize || 0)))) {
        rawBest = {
          marketId: market.marketId,
          label: market.label,
          compactLabel: compactLabel(market.label, market.marketId),
          ...bestRaw,
        };
      }
      if (bestLiquid && (!liquidBest || bestLiquid.sum < liquidBest.sum || (bestLiquid.sum === liquidBest.sum && (bestLiquid.minAskSize || 0) > (liquidBest.minAskSize || 0)))) {
        liquidBest = {
          marketId: market.marketId,
          label: market.label,
          compactLabel: compactLabel(market.label, market.marketId),
          ...bestLiquid,
        };
      }
    }
    return { rawBest, liquidBest };
  }

  _computeHeartbeatSnapshotBase() {
    let bestCurrentSum = Infinity;
    let bestCurrentLabel = null;
    let bestCurrentLiquidSum = Infinity;
    let bestCurrentLiquidLabel = null;
    let activePairs = 0;
    let nearPairs = 0;
    let factPairs = 0;
    let almostPairs = 0;
    let depthCollapsedPairs = 0;
    const now = Date.now();
    for (const market of this.watchlist.markets) {
      const a = this.assetState.get(market.ids[0]);
      const b = this.assetState.get(market.ids[1]);
      if (!a || !b) continue;
      activePairs += 1;
      const sample = this.buildSample(market, a, b, now);
      if (!sample.isComparable) continue;
      if (sample.usableCandidate && sample.sum <= CFG.almostSumLe) almostPairs += 1;
      if (sample.usableCandidate && sample.sum < bestCurrentSum) {
        bestCurrentSum = sample.sum;
        bestCurrentLabel = compactLabel(sample.label, sample.marketId);
        this.stickyBestCurrent = { tsMs: now, sum: sample.sum, label: bestCurrentLabel };
      }
      if (sample.usableCandidate && sample.hasDepth && sample.sum < bestCurrentLiquidSum) {
        bestCurrentLiquidSum = sample.sum;
        bestCurrentLiquidLabel = compactLabel(sample.label, sample.marketId);
        this.stickyBestCurrentLiquid = { tsMs: now, sum: sample.sum, label: bestCurrentLiquidLabel };
      }
      const stable = this.marketStateById.get(market.marketId) || null;
      const stableState = stable && stable.state ? stable.state : null;
      if (stableState === 'NEAR') nearPairs += 1;
      if (stableState === 'FACT_LT1') factPairs += 1;
      if ((stable && stable.stableSample && stable.stableSample.depthCollapse) || sample.depthCollapse) depthCollapsedPairs += 1;
    }
    if (!Number.isFinite(bestCurrentSum) && this.stickyBestCurrent && (now - this.stickyBestCurrent.tsMs) <= CFG.stickyBestMs) {
      bestCurrentSum = this.stickyBestCurrent.sum;
      bestCurrentLabel = this.stickyBestCurrent.label;
    }
    if (!Number.isFinite(bestCurrentLiquidSum) && this.stickyBestCurrentLiquid && (now - this.stickyBestCurrentLiquid.tsMs) <= CFG.stickyBestMs) {
      bestCurrentLiquidSum = this.stickyBestCurrentLiquid.sum;
      bestCurrentLiquidLabel = this.stickyBestCurrentLiquid.label;
    }
    this.refreshHotSet(now);
    const tracked = this.computeTrackedBests();
    return {
      activePairs,
      nearPairs,
      factPairs,
      almostPairs,
      depthCollapsedPairs,
      hotMarkets: this.hotAssetIds.length ? Math.ceil(this.hotAssetIds.length / 2) : 0,
      hotAssets: this.hotAssetIds.length,
      bestCurrentLabel,
      bestCurrentSum: Number.isFinite(bestCurrentSum) ? bestCurrentSum : null,
      bestCurrentLiquidLabel,
      bestCurrentLiquidSum: Number.isFinite(bestCurrentLiquidSum) ? bestCurrentLiquidSum : null,
      bestEverSum: tracked.rawBest ? tracked.rawBest.sum : null,
      bestLiquidEverSum: tracked.liquidBest ? tracked.liquidBest.sum : null,
      bestLiquidEverLabel: tracked.liquidBest ? tracked.liquidBest.compactLabel : null,
      candidateZoneSumLe: CFG.candidateZoneSumLe,
      candidateZoneMinAskSize: CFG.candidateZoneMinAskSize,
      stickyBestMs: CFG.stickyBestMs,
      almostSumLe: CFG.almostSumLe,
      almostEntries: this.almostGlobal.entries,
      almostExits: this.almostGlobal.exits,
      almostBestObservedSum: this.almostGlobal.bestMinSum,
      almostBelowOneCount: this.almostGlobal.belowOneCount,
      rawBreachCount: this.rawBreachCount,
      bestBreachSum: this.bestRawBreach ? this.bestRawBreach.sum : null,
      bestBreachLabel: this.bestRawBreach ? this.bestRawBreach.compactLabel : null,
      rawBreachRejectCount: this.rawBreachRejectCount,
      rawBreachLastRejectReason: this.lastRawBreachReject ? this.lastRawBreachReject.reason : null,
      nearFocusEntries: this.nearFocusGlobal.entries,
      nearFocusExits: this.nearFocusGlobal.exits,
      nearFocusBelowOneCount: this.nearFocusGlobal.belowOneCount,
      nearFocusBestObservedSum: this.nearFocusGlobal.bestObservedSum,
      nearFocusLabel: this.lastNearFocus ? this.lastNearFocus.compactLabel : null,
    };
  }

  _b85RollingStatePath() {
    return path.join(DATA_DIR, 'telegram_best5m_state.json');
  }

  _b85LoadRollingState(forceReload = false) {
    if (!forceReload && this.__b85RollingState) return this.__b85RollingState;
    try {
      const raw = fs.readFileSync(this._b85RollingStatePath(), 'utf8');
      this.__b85RollingState = JSON.parse(raw);
    } catch (_) {
      this.__b85RollingState = {};
    }
    return this.__b85RollingState || {};
  }

  _b85SaveRollingState(state) {
    this.__b85RollingState = state || {};
    try {
      writeFileAtomic(this._b85RollingStatePath(), JSON.stringify(this.__b85RollingState, null, 2));
    } catch (_) {}
  }

  _b85PruneRollingState(state, nowMs = Date.now()) {
    const s = (state && typeof state === 'object') ? { ...state } : {};
    const ttlMs = 5 * 60 * 1000;
    if (!Number.isFinite(Number(s.best_ts)) || (nowMs - Number(s.best_ts)) > ttlMs) {
      delete s.best_sum;
      delete s.best_label;
      delete s.best_ts;
      delete s.best_hits;
      delete s.best_q;
      delete s.best_source;
    }
    return s;
  }

  _b85CaptureSnapshotForBest5m(snap, nowMs = Date.now()) {
    if (!snap || typeof snap !== 'object') return this._b85PruneRollingState(this._b85LoadRollingState(), nowMs);
    const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const s = (v) => (v === undefined || v === null ? null : String(v));
    let state = this._b85PruneRollingState(this._b85LoadRollingState(), nowMs);

    const bestBreach = n(snap.bestBreachSum);
    const bestEver = n(snap.bestEverSum);
    const bestCurrent = n(snap.bestCurrentSum);
    const hits = n(snap.hitCount) || 0;
    const q = n(snap.qualityHitCount) || 0;

    const candidates = [];
    if (bestBreach !== null && bestBreach > 0 && bestBreach < 1.0) {
      candidates.push({ sum: bestBreach, label: s(snap.bestBreachLabel) || s(snap.bestCurrentLabel), source: 'breach' });
    }
    if (bestEver !== null && bestEver > 0 && bestEver < 1.0 && (hits > 0 || q > 0 || candidates.length > 0)) {
      candidates.push({ sum: bestEver, label: s(snap.bestBreachLabel) || s(snap.bestCurrentLabel), source: 'ever' });
    }
    if (bestCurrent !== null && bestCurrent > 0 && bestCurrent < 1.0) {
      candidates.push({ sum: bestCurrent, label: s(snap.bestCurrentLabel), source: 'current_lt1' });
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.sum - b.sum);
      const cand = candidates[0];
      const prev = n(state.best_sum);
      if (prev === null || cand.sum < prev || !Number.isFinite(Number(state.best_ts))) {
        state.best_sum = cand.sum;
        state.best_label = cand.label || state.best_label || null;
        state.best_ts = nowMs;
        state.best_hits = hits;
        state.best_q = q;
        state.best_source = cand.source;
      }
    }

    this._b85SaveRollingState(state);
    return state;
  }

  computeHeartbeatSnapshot() {
    const snap = this._computeHeartbeatSnapshotBase();
    try {
      this._b85CaptureSnapshotForBest5m(snap);
    } catch (_) {}
    return snap;
  }
  buildHeartbeatSnapshot() {
    if (typeof this.computeHeartbeatSnapshot === 'function') {
      try {
        const snap = this.computeHeartbeatSnapshot();
        if (snap && typeof snap === 'object') return snap;
      } catch (_) {}
    }
    const hb = this.lastHeartbeat || {};
    const pick = (...keys) => {
      for (const k of keys) {
        if (hb[k] !== undefined && hb[k] !== null) return hb[k];
      }
      return null;
    };
    const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const s = (v) => (v === undefined || v === null ? null : String(v));
    return {
      activePairs: n(pick('activePairs', 'active_pairs')) || 0,
      bestCurrentSum: n(pick('bestCurrentSum', 'best_current_sum')),
      bestBreachSum: n(pick('bestBreachSum', 'best_breach_sum')),
      bestEverSum: n(pick('bestEverSum', 'best_ever_sum')),
      bestCurrentLabel: s(pick('bestCurrentLabel', 'best_current_label')),
      bestBreachLabel: s(pick('bestBreachLabel', 'best_breach_label')),
      rawBreachLastRejectReason: s(pick('rawBreachLastRejectReason', 'raw_breach_last_reject_reason')),
      rawBreachCount: n(pick('rawBreachCount', 'raw_breach_count')) || 0,
      qualityHitCount: n(pick('qualityHitCount', 'quality_hit_count')) || 0,
      hitCount: n(pick('hitCount', 'hit_count')) || 0,
    };
  }

  heartbeatRollingStatePath() {
    return path.join(DATA_DIR, 'telegram_heartbeat_state.json');
  }
  heartbeatRollingWindowMs() {
    return 5 * 60 * 1000;
  }
  heartbeatDuplicateWindowMs() {
    return 14 * 60 * 1000;
  }
  heartbeatFmtSum(v) {
    return Number.isFinite(v) && v > 0 ? Number(v).toFixed(4) : 'n/a';
  }
  heartbeatReadState() {
    try {
      const raw = fs.readFileSync(this.heartbeatRollingStatePath(), 'utf8');
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }
  heartbeatWriteState(state) {
    try {
      writeFileAtomic(this.heartbeatRollingStatePath(), JSON.stringify(state || {}, null, 2));
    } catch (_) {}
  }
  heartbeatUpdateRollingState(snap) {
    const now = Date.now();
    const state = this.heartbeatReadState();
    state.updatedAt = now;

    const candidates = [];
    if (Number.isFinite(snap.bestBreachSum) && snap.bestBreachSum > 0 && snap.bestBreachSum < 1) {
      candidates.push({ sum: snap.bestBreachSum, label: snap.bestBreachLabel || snap.bestCurrentLabel || null, src: 'breach', ts: now });
    }
    if (Number.isFinite(snap.bestCurrentSum) && snap.bestCurrentSum > 0 && snap.bestCurrentSum < 1) {
      candidates.push({ sum: snap.bestCurrentSum, label: snap.bestCurrentLabel || null, src: 'current', ts: now });
    }
    if (Number.isFinite(snap.bestEverSum) && snap.bestEverSum > 0 && snap.bestEverSum < 1) {
      candidates.push({ sum: snap.bestEverSum, label: snap.bestEverLabel || snap.bestCurrentLabel || null, src: 'ever', ts: now });
    }

    let bestLive = null;
    for (const c of candidates) {
      if (!bestLive || c.sum < bestLive.sum) bestLive = c;
    }

    const ttl = this.heartbeatRollingWindowMs();
    if (state.best5m && (!Number.isFinite(state.best5m.sum) || state.best5m.sum <= 0 || (now - (state.best5m.ts || 0)) > ttl)) {
      state.best5m = null;
    }
    if (bestLive && Number(snap.activePairs || 0) > 0) {
      if (!state.best5m || !Number.isFinite(state.best5m.sum) || bestLive.sum <= state.best5m.sum || (now - (state.best5m.ts || 0)) > ttl) {
        state.best5m = bestLive;
      }
    }

    if (Number.isFinite(snap.bestEverSum) && snap.bestEverSum > 0) {
      state.ever = { sum: snap.bestEverSum, label: snap.bestEverLabel || snap.bestCurrentLabel || null, ts: now };
    } else if (state.ever && (!Number.isFinite(state.ever.sum) || state.ever.sum <= 0)) {
      state.ever = null;
    }

    return state;
  }

  async emitTelegramHeartbeat(reason = 'alive') {
    const snap = this.computeHeartbeatSnapshot();
    const nowMs = Date.now();

    const noLiveSnapshot = Number(snap.activePairs || 0) <= 0 || !Number.isFinite(snap.bestCurrentSum);
    if (reason === 'started' && noLiveSnapshot) {
      log('INFO', 'telegram heartbeat skipped startup pending live snapshot', {
        reason,
        active_pairs: snap.activePairs || 0,
        best_current_sum: snap.bestCurrentSum != null ? Number(snap.bestCurrentSum) : null,
      });
      return;
    }

    const state = this.heartbeatUpdateRollingState(snap);
    const best5m = state.best5m && Number.isFinite(state.best5m.sum) && state.best5m.sum > 0 ? state.best5m : null;
    const ever = Number.isFinite(snap.bestEverSum) && snap.bestEverSum > 0
      ? { sum: snap.bestEverSum, label: snap.bestEverLabel || snap.bestCurrentLabel || null }
      : (state.ever && Number.isFinite(state.ever.sum) && state.ever.sum > 0 ? state.ever : null);

    const lines = [
      'POLYYESNO',
      'scan alive',
      `YES/NO best5m=${this.heartbeatFmtSum(best5m ? best5m.sum : null)} now=${this.heartbeatFmtSum(snap.bestCurrentSum)} ever=${this.heartbeatFmtSum(ever ? ever.sum : null)} market=${best5m?.label || snap.bestCurrentLabel || ever?.label || 'n/a'}`,
      `NET q=${this.qualityHitCount} active=${snap.activePairs || 0} hits=${this.hitCount} reject=${snap.rawBreachLastRejectReason || 'n/a'}`,
    ];
    const textOut = lines.join('\n');

    if (state.lastText === textOut && (nowMs - Number(state.lastTextTs || 0)) < this.heartbeatDuplicateWindowMs()) {
      log('INFO', 'telegram heartbeat duplicate skipped', {
        reason,
        active_pairs: snap.activePairs || 0,
        best_5m_sum: best5m ? Number(best5m.sum.toFixed(6)) : null,
        best_current_sum: Number.isFinite(snap.bestCurrentSum) ? Number(snap.bestCurrentSum.toFixed(6)) : null,
      });
      return;
    }

    const res = await sendTelegram(textOut);
    if (res.ok) {
      state.lastText = textOut;
      state.lastTextTs = nowMs;
      this.heartbeatWriteState(state);
      log('INFO', 'telegram heartbeat sent', {
        reason,
        active_pairs: snap.activePairs || 0,
        best_5m_sum: best5m ? Number(best5m.sum.toFixed(6)) : null,
        best_current_sum: Number.isFinite(snap.bestCurrentSum) ? Number(snap.bestCurrentSum.toFixed(6)) : null,
        best_ever_sum: ever ? Number(ever.sum.toFixed(6)) : null,
        hit_count: this.hitCount,
        quality_hit_count: this.qualityHitCount,
      });
    } else if (res.skipped) {
      log('WARN', 'telegram heartbeat skipped', { reason, missing: 'TG_TOKEN/TG_CHAT_ID' });
    } else {
      log('ERROR', 'telegram heartbeat failed', { reason, statusCode: res.statusCode || null, error: res.error || null, body: res.body || null });
    }
  }


  async start() {
    ensureDir(DATA_DIR);
    if (!fs.existsSync(QUALITY_HITS_NDJSON_PATH)) writeFileAtomic(QUALITY_HITS_NDJSON_PATH, '');
    if (!fs.existsSync(TRANSITIONS_NDJSON_PATH)) writeFileAtomic(TRANSITIONS_NDJSON_PATH, '');
    if (!fs.existsSync(PRESIGNALS_NDJSON_PATH)) writeFileAtomic(PRESIGNALS_NDJSON_PATH, '');
    if (!fs.existsSync(EXEC_CANDIDATES_NDJSON_PATH)) writeFileAtomic(EXEC_CANDIDATES_NDJSON_PATH, '');
    if (!fs.existsSync(BREACH_LEDGER_PATH)) writeFileAtomic(BREACH_LEDGER_PATH, '');
    if (!fs.existsSync(BREACH_REJECT_LEDGER_PATH)) writeFileAtomic(BREACH_REJECT_LEDGER_PATH, '');
    if (!fs.existsSync(NEAR_FOCUS_LEDGER_PATH)) writeFileAtomic(NEAR_FOCUS_LEDGER_PATH, '');
    writeFileAtomic(BREACH_SUMMARY_PATH, JSON.stringify({ updatedAt: nowIso(), detectorVersion: DETECTOR_VERSION, status: 'starting', totalRejects: 0, rejectReasons: {} }, null, 2));
    writeFileAtomic(NEAR_FOCUS_SUMMARY_PATH, JSON.stringify({ updatedAt: nowIso(), detectorVersion: DETECTOR_VERSION, status: 'starting' }, null, 2));
    this.reloadTimer = setInterval(() => this.checkWatchlistReload(), CFG.watchlistReloadMs);
    if (this.reloadTimer && typeof this.reloadTimer.unref === 'function') this.reloadTimer.unref();
    this.rejectBreakdownTimer = setInterval(() => this.writeRejectBreakdown(), 60000);
    if (this.rejectBreakdownTimer && typeof this.rejectBreakdownTimer.unref === 'function') this.rejectBreakdownTimer.unref();
    this.heartbeatTimer = setInterval(() => this.writeHeartbeat(), CFG.heartbeatMs);
    if (this.heartbeatTimer && typeof this.heartbeatTimer.unref === 'function') this.heartbeatTimer.unref();
    if (CFG.telegramHeartbeatMs > 0) {
      this.tgHeartbeatTimer = setInterval(() => { this.emitTelegramHeartbeat('alive').catch(() => {}); }, CFG.telegramHeartbeatMs);
      if (this.tgHeartbeatTimer && typeof this.tgHeartbeatTimer.unref === 'function') this.tgHeartbeatTimer.unref();
    }
    if (CFG.pollEnabled) {
      this.pollTimer = setInterval(() => { this.pollTick().catch(() => {}); }, CFG.pollTickMs);
      if (this.pollTimer && typeof this.pollTimer.unref === 'function') this.pollTimer.unref();
    }
    log('INFO', 'detector starting', { version: DETECTOR_VERSION, node: process.version, ws_mode: 'dynamic-subscribe', ping_mode: 'adaptive', tg_heartbeat_ms: CFG.telegramHeartbeatMs, poll_enabled: CFG.pollEnabled, pair_fresh_ms: CFG.pairFreshMs, pair_max_skew_ms: CFG.pairMaxSkewMs, relevant_sum_le: CFG.relevantSumLe, sticky_best_ms: CFG.stickyBestMs, almost_sum_le: CFG.almostSumLe, almost_burst_ms: CFG.almostBurstMs, almost_min_completed_dwell_ms: CFG.almostMinCompletedDwellMs, almost_entry_debounce_ms: CFG.almostEntryDebounceMs, almost_exit_debounce_ms: CFG.almostExitDebounceMs, almost_decision_confirm_count: CFG.almostDecisionConfirmCount, almost_session_gap_ms: CFG.almostSessionGapMs, raw_breach_min_ask_size: CFG.rawBreachMinAskSize, raw_breach_confirm_count: CFG.rawBreachConfirmCount, raw_breach_window_ms: CFG.rawBreachWindowMs, raw_breach_cooldown_ms: CFG.rawBreachCooldownMs, raw_breach_gross100_min: CFG.rawBreachGross100Min, raw_breach_reject_cooldown_ms: CFG.rawBreachRejectCooldownMs, near_focus_sum_le: CFG.nearFocusSumLe, near_focus_min_ask_size: CFG.nearFocusMinAskSize, near_focus_exit_gap_ms: CFG.nearFocusExitGapMs, almost_stats: true });
    writeFileAtomic(OPPORTUNITY_SUMMARY_PATH, JSON.stringify({ updatedAt: nowIso(), detectorVersion: DETECTOR_VERSION, status: 'starting' }, null, 2));
    if (!fs.existsSync(OPPORTUNITY_LEDGER_PATH)) writeFileAtomic(OPPORTUNITY_LEDGER_PATH, '');
    this.writeHeartbeat();
    await this.emitTelegramHeartbeat('started');
    await this.connectLoop();
  }

  refreshHotSet(now = Date.now()) {
    const nextHotAssets = [];
    for (const market of this.watchlist.markets) {
      const until = this.hotUntilByMarket.get(market.marketId) || 0;
      if (until > now) nextHotAssets.push(...market.ids);
    }
    this.hotAssetIds = uniq(nextHotAssets).slice(0, CFG.pollBatchAssetLimit);
    return { hotAssets: this.hotAssetIds.length, hotMarkets: this.hotAssetIds.length ? Math.ceil(this.hotAssetIds.length / 2) : 0 };
  }

  touchHotSet(sample, now) {
    if (sample.isComparable && (sample.isNear || sample.isFactLt1 || sample.depthCollapse || (sample.usableCandidate && sample.sum <= CFG.almostSumLe))) {
      const until = now + CFG.hotSetTtlMs;
      const prev = this.hotUntilByMarket.get(sample.marketId) || 0;
      if (until > prev) this.hotUntilByMarket.set(sample.marketId, until);
      if (sample.isNear || sample.depthCollapse) this.lastNearAt = now;
      if (sample.usableCandidate && sample.sum <= CFG.almostSumLe) this.lastAlmostAt = now;
      if (sample.isFactLt1) this.lastFactAt = now;
    } else {
      const prev = this.hotUntilByMarket.get(sample.marketId) || 0;
      if (prev && prev <= now) this.hotUntilByMarket.delete(sample.marketId);
    }
    this.refreshHotSet(now);
  }

  choosePollMode(now = Date.now()) {
    this.refreshHotSet(now);
    if (!CFG.pollEnabled || !this.hotAssetIds.length) return null;
    if (this.lastFactAt && (now - this.lastFactAt) <= 20000) return 'burst';
    if (this.lastAlmostAt && (now - this.lastAlmostAt) <= CFG.almostBurstMs) return 'burst';
    if (this.lastNearAt && (now - this.lastNearAt) <= CFG.hotSetTtlMs) return 'medium';
    return 'slow';
  }

  async pollTick() {
    const now = Date.now();
    const mode = this.choosePollMode(now);
    this.lastPollMode = mode || 'idle';
    if (!mode) return;
    const interval = pollIntervalMs(mode);
    if ((now - this.lastPollAt) < interval) return;
    if (this.pollInFlight) return;
    const assetIds = this.hotAssetIds.slice(0, CFG.pollBatchAssetLimit);
    if (!assetIds.length) return;
    this.pollInFlight = true;
    this.lastPollAt = now;
    this.pollStats.lastMode = mode;
    this.pollStats.lastAssets = assetIds.length;
    try {
      const books = await fetchBooks(assetIds);
      this.pollStats.ok += 1;
      this.pollStats.lastAt = nowIso();
      for (const book of books) {
        const bestAsk = Array.isArray(book.asks) && book.asks.length ? finiteOrNull(book.asks[0].price ?? book.asks[0][0]) : null;
        const askSize = Array.isArray(book.asks) && book.asks.length ? finiteOrNull(book.asks[0].size ?? book.asks[0][1]) : null;
        const ts = normalizeEventTs(book.timestamp);
        this.updateBestAsk(book.asset_id || book.assetId, bestAsk, askSize, ts, `poll_book_${mode}`);
      }
    } catch (err) {
      this.pollStats.err += 1;
      this.pollStats.lastError = err && err.message ? err.message : String(err);
      log('WARN', 'poll books failed', { mode, assets: assetIds.length, message: this.pollStats.lastError });
    } finally {
      this.pollInFlight = false;
    }
  }

  async connectLoop() {
    while (!this.stopped) {
      try {
        if (!this.watchlist.assetIds.length) {
          log('WARN', 'watchlist empty, waiting', { file: WATCHLIST_PATH });
          await sleep(CFG.reconnectMs);
          this.checkWatchlistReload(true);
          continue;
        }
        await this.connectOnce();
      } catch (err) {
        log('ERROR', 'connect loop error', { message: err.message });
      }
      if (!this.stopped) await sleep(CFG.reconnectMs);
    }
  }

  async connectOnce() {
    if (this.connecting) return;
    this.connecting = true;
    const client = new RawWebSocketClient({ host: CFG.wsHost, path: CFG.wsPath });
    this.client = client;
    client.onText = (text) => this.handleText(text);
    client.onClose = () => {
      log('WARN', 'ws closed, reconnect scheduled');
      this.connecting = false;
    };
    client.onError = (err) => log('ERROR', 'ws error', { message: err.message });
    try {
      log('INFO', 'ws connecting', { host: CFG.wsHost, assets: this.watchlist.assetIds.length });
      await client.connect();
      client.sendJson({
        type: 'market',
        assets_ids: this.watchlist.assetIds,
        custom_feature_enabled: true,
      });
      log('INFO', 'ws subscribed', { assets: this.watchlist.assetIds.length, markets: this.watchlist.markets.length });
      this.connecting = false;
      while (!this.stopped && client.connected) {
        await sleep(1000);
      }
    } finally {
      this.connecting = false;
      client.close();
      if (this.client === client) this.client = null;
    }
  }

  checkWatchlistReload(force = false) {
    const prev = this.watchlist;
    const next = loadWatchlist();
    if (!force && next.signature === this.lastWatchlistSignature) return;

    const diff = arrayDiff(next.assetIds, prev.assetIds);
    const meta = {
      prev_markets: prev.markets.length,
      next_markets: next.markets.length,
      prev_assets: prev.assetIds.length,
      next_assets: next.assetIds.length,
      added_assets: diff.added.length,
      removed_assets: diff.removed.length,
      forced: force,
    };

    this.indexWatchlist(next);
    this.pruneState(next);

    if (!this.client || !this.client.connected) {
      log('INFO', 'watchlist changed while ws offline', meta);
      return;
    }

    if (!diff.added.length && !diff.removed.length) {
      log('INFO', 'watchlist metadata changed, keeping ws session', meta);
      return;
    }

    this.client.updateSubscription(diff.added, diff.removed);
    log('INFO', 'watchlist subscription updated', meta);
  }

  pruneState(nextWatchlist) {
    const keepAssets = new Set(nextWatchlist.assetIds);
    for (const assetId of Array.from(this.assetState.keys())) {
      if (!keepAssets.has(assetId)) this.assetState.delete(assetId);
    }

    const keepMarkets = new Set(nextWatchlist.markets.map((m) => m.marketId));
    for (const marketId of Array.from(this.lastHitByMarket.keys())) {
      if (!keepMarkets.has(marketId)) this.lastHitByMarket.delete(marketId);
    }
    for (const marketId of Array.from(this.lastQualityByMarket.keys())) {
      if (!keepMarkets.has(marketId)) this.lastQualityByMarket.delete(marketId);
    }
    for (const marketId of Array.from(this.qualityWindowByMarket.keys())) {
      if (!keepMarkets.has(marketId)) this.qualityWindowByMarket.delete(marketId);
    }
    for (const marketId of Array.from(this.marketStateById.keys())) {
      if (!keepMarkets.has(marketId)) this.marketStateById.delete(marketId);
    }
    for (const marketId of Array.from(this.almostStatsByMarket.keys())) {
      if (!keepMarkets.has(marketId)) this.almostStatsByMarket.delete(marketId);
    }
    for (const marketId of Array.from(this.bestByMarket.keys())) {
      if (!keepMarkets.has(marketId)) this.bestByMarket.delete(marketId);
    }
    for (const marketId of Array.from(this.lastPresignalByMarket.keys())) {
      if (!keepMarkets.has(marketId)) this.lastPresignalByMarket.delete(marketId);
    }
    for (const marketId of Array.from(this.lastExecCandidateByMarket.keys())) {
      if (!keepMarkets.has(marketId)) this.lastExecCandidateByMarket.delete(marketId);
    }
    for (const marketId of Array.from(this.hotUntilByMarket.keys())) {
      if (!keepMarkets.has(marketId)) this.hotUntilByMarket.delete(marketId);
    }
    this.refreshHotSet(Date.now());
  }

  handleText(text) {
    const trimmed = text.trim();
    if (!trimmed || trimmed === '{}' || trimmed === 'PONG') return;
    let payload;
    try {
      payload = JSON.parse(trimmed);
    } catch (_) {
      if (trimmed === 'INVALID OPERATION') {
        this.client && this.client.handleInvalidOperation ? this.client.handleInvalidOperation() : log('WARN', 'ws server invalid operation');
      } else {
        log('WARN', 'bad ws json', { sample: trimmed.slice(0, 200) });
      }
      return;
    }
    if (Array.isArray(payload)) {
      for (const item of payload) this.handleMessage(item);
      return;
    }
    this.handleMessage(payload);
  }

  handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.event_type === 'best_bid_ask') {
      this.updateBestAsk(msg.asset_id, msg.best_ask, pickAskSize(msg), msg.timestamp, 'best_bid_ask');
    } else if (msg.event_type === 'price_change' && Array.isArray(msg.price_changes)) {
      for (const pc of msg.price_changes) {
        this.updateBestAsk(pc.asset_id, pc.best_ask, pickAskSize(pc), pc.timestamp || msg.timestamp, 'price_change');
      }
    } else if (msg.event_type === 'book') {
      const bestAsk = Array.isArray(msg.asks) && msg.asks.length ? (msg.asks[0].price ?? msg.asks[0][0]) : null;
      this.updateBestAsk(msg.asset_id, bestAsk, pickBestAskSizeFromBook(msg.asks), msg.timestamp, 'book');
    }
  }

  updateBestAsk(assetId, rawBestAsk, rawAskSize, timestamp, source) {
    if (!assetId) return;
    const bestAsk = Number(rawBestAsk);
    if (!Number.isFinite(bestAsk) || bestAsk <= 0) return;
    const askSize = finiteOrNull(rawAskSize);
    const eventTs = normalizeEventTs(timestamp);
    const prev = this.assetState.get(assetId) || {};
    this.assetState.set(assetId, {
      bestAsk,
      askSize,
      source,
      eventTs,
      updatedAt: Date.now(),
    });
    if (prev.bestAsk !== bestAsk || prev.askSize !== askSize || prev.eventTs !== eventTs || prev.source !== source) {
      this.evaluateAsset(assetId);
    }
  }

  evaluateAsset(assetId) {
    const ref = this.marketByAsset.get(assetId);
    if (!ref) return;
    const market = this.marketMap.get(ref.marketId);
    if (!market || market.ids.length < 2) return;
    const a = this.assetState.get(market.ids[0]);
    const b = this.assetState.get(market.ids[1]);
    if (!a || !b) return;
    const now = Date.now();
    const sample = this.buildSample(market, a, b, now);

    const trackingChanged = this.updateMarketTracking(market, a, b, now);

    if (!sample.isComparable || !sample.stateDepthOk) {
      if (trackingChanged) this.writeHeartbeat();
      return;
    }

    const sum = sample.sum;

    if (sum >= CFG.signalSumLt) {
      if (trackingChanged) this.writeHeartbeat();
      return;
    }

    const rounded = Math.round(sum * 10000) / 10000;
    const last = this.lastHitByMarket.get(market.marketId);
    if (!(last && (now - last.ts) < CFG.hitCooldownMs && last.sum === rounded)) {
      this.lastHitByMarket.set(market.marketId, { ts: now, sum: rounded });
      this.hitCount += 1;
      const hit = {
        ts: nowIso(),
        marketId: market.marketId,
        label: market.label,
        assetA: market.ids[0],
        assetB: market.ids[1],
        askA: a.bestAsk,
        askB: b.bestAsk,
        askSizeA: a.askSize ?? null,
        askSizeB: b.askSize ?? null,
        sum,
        edge: 1 - sum,
        sourceA: a.source,
        sourceB: b.source,
        eventTsA: a.eventTs,
        eventTsB: b.eventTs,
        ageMsA: now - a.eventTs,
        ageMsB: now - b.eventTs,
        skewMs: Math.abs(a.eventTs - b.eventTs),
      };
      appendFileSafe(HITS_NDJSON_PATH, `${JSON.stringify(hit)}\n`);
      writeFileAtomic(LATEST_HIT_PATH, JSON.stringify(hit, null, 2));
      log('INFO', 'FACT_LT_1', {
        label: hit.label,
        sum: Number(hit.sum.toFixed(6)),
        askA: hit.askA,
        askB: hit.askB,
        edge: Number(hit.edge.toFixed(6)),
        skewMs: hit.skewMs,
        sourceA: hit.sourceA,
        sourceB: hit.sourceB,
      });
    }

    this.maybeEmitRawBreach(sample, now);
    this.maybeEmitQualityHit(market, a, b, sum, now);
    this.maybeEmitExecCandidate(market, a, b, now);
    this.writeHeartbeat();
  }

  buildSample(market, a, b, now) {
    const sum = a.bestAsk + b.bestAsk;
    const edge = 1 - sum;
    const askSizeA = finiteOrNull(a.askSize);
    const askSizeB = finiteOrNull(b.askSize);
    const minAskSize = Number.isFinite(askSizeA) && Number.isFinite(askSizeB) ? Math.min(askSizeA, askSizeB) : null;
    const hasDepth = minAskSize != null && minAskSize > 0;
    const askBalance = ratioOrNull(askSizeA, askSizeB);
    const rail = a.bestAsk >= 0.95 && b.bestAsk >= 0.95;
    const ageMsA = now - a.eventTs;
    const ageMsB = now - b.eventTs;
    const skewMs = Math.abs(a.eventTs - b.eventTs);
    const isFreshPair = ageMsA <= CFG.pairFreshMs && ageMsB <= CFG.pairFreshMs && skewMs <= CFG.pairMaxSkewMs;
    const isRelevant = sum <= CFG.relevantSumLe || sum < CFG.signalSumLt;
    const isComparable = isFreshPair && isRelevant;
    const stateDepthOk = hasDepth && minAskSize >= CFG.depthMinAskSize;
    const presignalDepthOk = hasDepth && minAskSize >= CFG.presignalMinAskSize;
    const candidateDepthOk = hasDepth && minAskSize >= CFG.candidateZoneMinAskSize;
    const inCandidateZone = isComparable && sum <= CFG.candidateZoneSumLe;
    const depthCollapse = isComparable && stateDepthOk && ((askBalance != null && askBalance < CFG.depthImbalanceLt) || minAskSize < CFG.depthMinAskSize);
    const usableCandidate = inCandidateZone && candidateDepthOk && !depthCollapse;
    const sharesNeededFor1UsdGross = edge > 0 ? (1 / edge) : null;
    const grossUsdAt25 = edge > 0 && usableCandidate ? Number((edge * Math.min(minAskSize, 25)).toFixed(4)) : null;
    const grossUsdAt50 = edge > 0 && usableCandidate ? Number((edge * Math.min(minAskSize, 50)).toFixed(4)) : null;
    const grossUsdAt100 = edge > 0 && usableCandidate ? Number((edge * Math.min(minAskSize, 100)).toFixed(4)) : null;
    const grossUsdAtTop = edge > 0 && usableCandidate ? Number((edge * minAskSize).toFixed(4)) : null;
    const execCandidate = edge > 0 && usableCandidate && stateDepthOk && sum < CFG.signalSumLt && grossUsdAtTop != null && grossUsdAtTop >= CFG.candidateMinGrossUsd;
    return {
      ts: nowIso(),
      marketId: market.marketId,
      label: market.label,
      assetA: market.ids[0],
      assetB: market.ids[1],
      askA: a.bestAsk,
      askB: b.bestAsk,
      askSizeA,
      askSizeB,
      minAskSize,
      hasDepth,
      askBalance,
      sum,
      edge,
      rail: isComparable && stateDepthOk && rail,
      isFreshPair,
      isRelevant,
      isComparable,
      stateDepthOk,
      presignalDepthOk,
      candidateDepthOk,
      inCandidateZone,
      usableCandidate,
      isNear: usableCandidate && sum <= CFG.nearSumLe && sum >= CFG.signalSumLt,
      isFactLt1: isComparable && stateDepthOk && sum < CFG.signalSumLt,
      isDerail: usableCandidate && (!rail || depthCollapse),
      depthCollapse,
      sharesNeededFor1UsdGross: sharesNeededFor1UsdGross != null ? Number((sharesNeededFor1UsdGross).toFixed(4)) : null,
      grossUsdAt25,
      grossUsdAt50,
      grossUsdAt100,
      grossUsdAtTop,
      execCandidate,
      sourceA: a.source,
      sourceB: b.source,
      eventTsA: a.eventTs,
      eventTsB: b.eventTs,
      ageMsA,
      ageMsB,
      skewMs,
      phase: 'unknown',
    };
  }

  stateFromSample(sample) {
    if (!sample.isComparable) return 'OUT';
    if (sample.isFactLt1) return 'FACT_LT1';
    if (!sample.inCandidateZone) return 'OUT';
    if (!sample.candidateDepthOk) return 'OUT';
    if (sample.depthCollapse) return 'OUT';
    if (sample.isNear) return 'NEAR';
    if (sample.isDerail) return 'DERAIL';
    return 'RAIL';
  }

  updateBestTracking(sample) {
    const prev = this.bestByMarket.get(sample.marketId) || {};
    const sampleState = this.stateFromSample(sample);
    const snapshot = {
      ts: sample.ts,
      sum: Number(sample.sum.toFixed(6)),
      edge: Number(sample.edge.toFixed(6)),
      askA: sample.askA,
      askB: sample.askB,
      askSizeA: sample.askSizeA,
      askSizeB: sample.askSizeB,
      askBalance: sample.askBalance != null ? Number(sample.askBalance.toFixed(6)) : null,
      minAskSize: sample.minAskSize,
      grossUsdAt25: sample.grossUsdAt25,
      grossUsdAt50: sample.grossUsdAt50,
      grossUsdAt100: sample.grossUsdAt100,
      grossUsdAtTop: sample.grossUsdAtTop,
      execCandidate: sample.execCandidate,
      hasDepth: sample.hasDepth,
      phase: sample.phase,
      state: sampleState,
    };
    const next = { ...prev, lastSample: snapshot };
    let changed = false;
    const bestRaw = prev.bestRawEver || prev.bestEver || null;
    if ((sample.isFactLt1 || sample.usableCandidate) && sample.sum < CFG.signalSumLt) {
      if (!bestRaw || sample.sum < bestRaw.sum || (sample.sum === bestRaw.sum && (sample.minAskSize || 0) > (bestRaw.minAskSize || 0))) {
        next.bestRawEver = snapshot;
        next.bestEver = snapshot;
        changed = true;
      }
    }
    const bestLiquid = prev.bestLiquidEver || null;
    if ((sample.isFactLt1 || sample.usableCandidate) && sample.hasDepth && sample.sum < CFG.signalSumLt) {
      if (!bestLiquid || sample.sum < bestLiquid.sum || (sample.sum === bestLiquid.sum && (sample.minAskSize || 0) > (bestLiquid.minAskSize || 0))) {
        next.bestLiquidEver = snapshot;
        changed = true;
      }
    }
    this.bestByMarket.set(sample.marketId, next);
    return changed;
  }

  recordTransition(sample, prevState, nextState) {
    this.transitionCount += 1;
    const row = {
      ts: sample.ts,
      marketId: sample.marketId,
      label: sample.label,
      from: prevState,
      to: nextState,
      sum: Number(sample.sum.toFixed(6)),
      edge: Number(sample.edge.toFixed(6)),
      askBalance: sample.askBalance != null ? Number(sample.askBalance.toFixed(6)) : null,
      minAskSize: sample.minAskSize,
      rail: sample.rail,
      depthCollapse: sample.depthCollapse,
      phase: sample.phase,
    };
    appendFileSafe(TRANSITIONS_NDJSON_PATH, `${JSON.stringify(row)}\n`);
    log('INFO', 'STATE_CHANGE', {
      label: row.label,
      from: row.from,
      to: row.to,
      sum: row.sum,
      askBalance: row.askBalance,
      minAskSize: row.minAskSize,
      depthCollapse: row.depthCollapse,
    });
  }

  maybeEmitPresignal(sample, prevState, nextState, now, committed) {
    if (!committed) return false;
    const isPresignal = nextState === 'NEAR' || nextState === 'DERAIL' || (prevState === 'RAIL' && nextState === 'FACT_LT1');
    if (!isPresignal) return false;
    if (!sample.usableCandidate) return false;
    if (!sample.presignalDepthOk) return false;
    if (nextState === 'NEAR') {
      if (sample.sum > CFG.nearSumLe) return false;
    }
    if (nextState === 'DERAIL' && !sample.depthCollapse) return false;
    const last = this.lastPresignalByMarket.get(sample.marketId) || 0;
    if ((now - last) < CFG.presignalCooldownMs) return false;
    this.lastPresignalByMarket.set(sample.marketId, now);
    this.presignalCount += 1;
    const kinds = [];
    if (nextState === 'NEAR') kinds.push('near');
    if (sample.depthCollapse || nextState === 'DERAIL') kinds.push('depthCollapse');
    if (prevState === 'RAIL' && nextState === 'DERAIL') kinds.push('derail');
    if (prevState === 'RAIL' && nextState === 'FACT_LT1') kinds.push('factConfirm');
    const row = {
      ts: sample.ts,
      marketId: sample.marketId,
      label: sample.label,
      kinds,
      sum: Number(sample.sum.toFixed(6)),
      edge: Number(sample.edge.toFixed(6)),
      askBalance: sample.askBalance != null ? Number(sample.askBalance.toFixed(6)) : null,
      minAskSize: sample.minAskSize,
      phase: sample.phase,
      state: nextState,
    };
    appendFileSafe(PRESIGNALS_NDJSON_PATH, `${JSON.stringify(row)}\n`);
    log('INFO', 'PRESIGNAL', {
      label: row.label,
      kinds: row.kinds,
      sum: row.sum,
      askBalance: row.askBalance,
      minAskSize: row.minAskSize,
    });
    return true;
  }


  recordOpportunityLedger(kind, row) {
    const ledgerRow = {
      ts: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      kind,
      ...row,
    };
    appendFileSafe(OPPORTUNITY_LEDGER_PATH, `${JSON.stringify(ledgerRow)}\n`);
  }

  makeOpportunitySnapshot(row, now, override = {}) {
    const active = override.active != null ? !!override.active : !!row.active;
    const enteredAtMs = override.enteredAtMs != null ? override.enteredAtMs : row.enteredAtMs;
    const dwellMs = active && enteredAtMs ? Math.max(0, now - enteredAtMs) : (override.dwellMs != null ? override.dwellMs : (row.dwellMs || 0));
    return {
      sessionId: row.sessionId || null,
      marketId: row.marketId,
      label: row.label,
      compactLabel: row.compactLabel,
      active,
      entries: row.entries || 0,
      exits: row.exits || 0,
      bestMinSum: row.bestMinSum ?? null,
      lastSum: row.lastSum ?? null,
      minAskSize: row.minAskSize ?? null,
      stableState: row.stableState || null,
      enteredAt: row.enteredAt || null,
      exitedAt: override.exitedAt != null ? override.exitedAt : (row.exitedAt || null),
      lastSeenAt: row.lastSeenAt || null,
      dwellMs,
      belowOneSeen: !!row.belowOneSeen,
      belowOneHits: row.belowOneHits || 0,
    };
  }



  recordNearFocus(kind, row) {
    const ledgerRow = { ts: nowIso(), detectorVersion: DETECTOR_VERSION, kind, ...row };
    appendFileSafe(NEAR_FOCUS_LEDGER_PATH, `${JSON.stringify(ledgerRow)}\n`);
  }

  makeNearFocusSnapshot(row, now, override = {}) {
    const active = override.active != null ? !!override.active : !!row.active;
    const enteredAtMs = override.enteredAtMs != null ? override.enteredAtMs : row.enteredAtMs;
    const dwellMs = active && enteredAtMs ? Math.max(0, now - enteredAtMs) : (override.dwellMs != null ? override.dwellMs : (row.dwellMs || 0));
    return {
      sessionId: row.sessionId || null,
      marketId: row.marketId,
      label: row.label,
      compactLabel: row.compactLabel,
      active,
      enteredAt: row.enteredAt || null,
      exitedAt: override.exitedAt != null ? override.exitedAt : (row.exitedAt || null),
      dwellMs,
      bestMinSum: row.bestMinSum ?? null,
      lastSum: row.lastSum ?? null,
      minAskSize: row.minAskSize ?? null,
      stableState: row.stableState || null,
      belowOneSeen: !!row.belowOneSeen,
      belowOneHits: row.belowOneHits || 0,
    };
  }

  updateNearFocus(sample, stableState, now) {
    const prev = this.nearFocusByMarket.get(sample.marketId) || {
      marketId: sample.marketId,
      label: sample.label,
      compactLabel: compactLabel(sample.label, sample.marketId),
      active: false,
      sessionId: null,
      enteredAtMs: null,
      enteredAt: null,
      exitedAt: null,
      lastSeenAtMs: null,
      lastSeenAt: null,
      dwellMs: 0,
      bestMinSum: null,
      lastSum: null,
      minAskSize: null,
      stableState: null,
      belowOneSeen: false,
      belowOneHits: 0,
      sessionBelowOneCounted: false,
      pendingExitSinceMs: 0,
    };
    const next = { ...prev };
    const eligible = !!(sample.usableCandidate && sample.sum <= CFG.nearFocusSumLe && Number.isFinite(sample.minAskSize) && sample.minAskSize >= CFG.nearFocusMinAskSize && (stableState === 'NEAR' || stableState === 'FACT_LT1'));
    next.lastSum = roundMaybe(sample.sum, 6);
    next.minAskSize = sample.minAskSize;
    next.stableState = stableState || next.stableState || null;
    next.lastSeenAtMs = now;
    next.lastSeenAt = sample.ts;
    let changed = false;

    if (!prev.active) {
      if (eligible) {
        next.active = true;
        next.sessionId = `${sample.marketId}:nf:${++this.nearFocusGlobal.sessionSeq}`;
        next.enteredAtMs = now;
        next.enteredAt = sample.ts;
        next.exitedAt = null;
        next.bestMinSum = roundMaybe(sample.sum, 6);
        next.belowOneSeen = false;
        next.belowOneHits = 0;
        next.sessionBelowOneCounted = false;
        next.pendingExitSinceMs = 0;
        this.nearFocusGlobal.entries += 1;
        this.nearFocusGlobal.lastEntryAt = sample.ts;
        this.recordNearFocus('entry', this.makeNearFocusSnapshot(next, now));
        changed = true;
      }
    } else {
      next.dwellMs = next.enteredAtMs ? (now - next.enteredAtMs) : 0;
      if (next.bestMinSum == null || sample.sum < next.bestMinSum) {
        next.bestMinSum = roundMaybe(sample.sum, 6);
        changed = true;
      }
      if (this.nearFocusGlobal.bestObservedSum == null || sample.sum < this.nearFocusGlobal.bestObservedSum) {
        this.nearFocusGlobal.bestObservedSum = roundMaybe(sample.sum, 6);
        changed = true;
      }
      this.lastNearFocus = { compactLabel: next.compactLabel, sum: next.bestMinSum, ts: now };
      if (sample.sum < CFG.signalSumLt && !next.sessionBelowOneCounted) {
        next.belowOneSeen = true;
        next.belowOneHits = (next.belowOneHits || 0) + 1;
        next.sessionBelowOneCounted = true;
        this.nearFocusGlobal.belowOneCount += 1;
        this.recordNearFocus('below_one', this.makeNearFocusSnapshot(next, now));
        this.maybeEmitRawBreach(sample, now, { source: 'near_focus', allowNonFact: true });
        changed = true;
      }
      if (eligible) {
        next.pendingExitSinceMs = 0;
      } else {
        if (!next.pendingExitSinceMs) next.pendingExitSinceMs = now;
        if ((now - next.pendingExitSinceMs) >= CFG.nearFocusExitGapMs) {
          const closed = this.makeNearFocusSnapshot({ ...next, exitedAt: sample.ts }, now, { active: false, dwellMs: next.dwellMs || 0, exitedAt: sample.ts });
          next.active = false;
          next.exitedAt = sample.ts;
          next.enteredAtMs = null;
          next.enteredAt = null;
          next.pendingExitSinceMs = 0;
          next.sessionId = null;
          next.sessionBelowOneCounted = false;
          this.nearFocusGlobal.exits += 1;
          this.nearFocusGlobal.lastExitAt = sample.ts;
          this.recordNearFocus('exit', closed);
          changed = true;
        }
      }
    }
    this.nearFocusByMarket.set(sample.marketId, next);
    return changed;
  }

  computeNearFocusSummary(now = Date.now()) {
    let activeMarkets = 0;
    let bestActive = null;
    const markets = [];
    for (const market of this.watchlist.markets) {
      const row = this.nearFocusByMarket.get(market.marketId);
      if (!row) continue;
      const dwellMs = row.active && row.enteredAtMs ? (now - row.enteredAtMs) : (row.dwellMs || 0);
      const summary = {
        marketId: market.marketId,
        label: market.label,
        compactLabel: compactLabel(market.label, market.marketId),
        active: !!row.active,
        bestMinSum: row.bestMinSum ?? null,
        lastSum: row.lastSum ?? null,
        minAskSize: row.minAskSize ?? null,
        stableState: row.stableState || null,
        belowOneSeen: !!row.belowOneSeen,
        belowOneHits: row.belowOneHits || 0,
        enteredAt: row.enteredAt || null,
        exitedAt: row.exitedAt || null,
        dwellMs,
      };
      markets.push(summary);
      if (summary.active) {
        activeMarkets += 1;
        if (!bestActive || ((summary.bestMinSum ?? 999) < (bestActive.bestMinSum ?? 999))) bestActive = summary;
      }
    }
    markets.sort((a,b)=> ((a.bestMinSum ?? 999) - (b.bestMinSum ?? 999)));
    return {
      updatedAt: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      activeMarkets,
      totalEntries: this.nearFocusGlobal.entries,
      totalExits: this.nearFocusGlobal.exits,
      belowOneCount: this.nearFocusGlobal.belowOneCount,
      bestObservedSum: this.nearFocusGlobal.bestObservedSum,
      lastEntryAt: this.nearFocusGlobal.lastEntryAt || null,
      lastExitAt: this.nearFocusGlobal.lastExitAt || null,
      bestActive: bestActive ? { compactLabel: bestActive.compactLabel, bestMinSum: bestActive.bestMinSum, dwellMs: bestActive.dwellMs, minAskSize: bestActive.minAskSize, stableState: bestActive.stableState } : null,
      markets: markets.slice(0, 20),
    };
  }


  updateAlmostStats(sample, stableState, now) {
    const prev = this.almostStatsByMarket.get(sample.marketId) || {
      marketId: sample.marketId,
      label: sample.label,
      compactLabel: compactLabel(sample.label, sample.marketId),
      active: false,
      sessionId: null,
      enteredAtMs: null,
      enteredAt: null,
      exitedAt: null,
      lastSeenAtMs: null,
      lastSeenAt: null,
      dwellMs: 0,
      completedDwellMs: 0,
      entries: 0,
      exits: 0,
      bestMinSum: null,
      lastSum: null,
      minAskSize: null,
      state: 'OUT',
      stableState: null,
      belowOneSeen: false,
      belowOneHits: 0,
      sessionBelowOneCounted: false,
      pendingEntrySinceMs: 0,
      pendingEntryCount: 0,
      pendingExitSinceMs: 0,
      pendingExitCount: 0,
      lastDecisionKey: null,
      countedEntry: false,
      pendingClose: false,
      pendingCloseSinceMs: 0,
      pendingCloseCount: 0,
      entryEvidenceActive: false,
      exitEvidenceActive: false,
    };
    const next = { ...prev };
    const stableAlmost = !!(stableState && (stableState === 'NEAR' || stableState === 'RAIL' || stableState === 'FACT_LT1'));
    const almostEligible = !!(sample.usableCandidate && sample.sum <= CFG.almostSumLe && stableAlmost);
    const decisionKey = `${sample.eventTsA}|${sample.eventTsB}|${stableState || 'null'}|${almostEligible ? 1 : 0}|${Number(sample.sum.toFixed(4))}`;
    const isNewDecision = decisionKey !== prev.lastDecisionKey;

    next.lastSum = roundMaybe(sample.sum, 6);
    next.minAskSize = sample.minAskSize;
    next.state = this.stateFromSample(sample);
    next.stableState = stableState || next.stableState || null;
    next.lastSeenAtMs = now;
    next.lastSeenAt = sample.ts;
    next.lastDecisionKey = decisionKey;

    if (!prev.active) {
      if (almostEligible) {
        if (isNewDecision) {
          next.pendingEntrySinceMs = prev.pendingEntrySinceMs || now;
          next.pendingEntryCount = (prev.pendingEntryCount || 0) + 1;
        }
        const heldMs = next.pendingEntrySinceMs ? (now - next.pendingEntrySinceMs) : 0;
        const entryReady = next.pendingEntryCount >= CFG.almostDecisionConfirmCount && heldMs >= CFG.almostEntryDebounceMs;
        if (entryReady) {
          next.active = true;
          next.sessionId = `${sample.marketId}:${++this.almostGlobal.sessionSeq}`;
          next.enteredAtMs = now;
          next.enteredAt = sample.ts;
          next.exitedAt = null;
          next.dwellMs = 0;
          next.countedEntry = false;
          next.pendingClose = false;
          next.pendingCloseSinceMs = 0;
          next.pendingCloseCount = 0;
          next.pendingEntrySinceMs = 0;
          next.pendingEntryCount = 0;
          next.pendingExitSinceMs = 0;
          next.pendingExitCount = 0;
          next.sessionBelowOneCounted = false;
          next.bestMinSum = roundMaybe(sample.sum, 6);
          next.belowOneSeen = false;
          next.belowOneHits = 0;
        }
      } else {
        next.pendingEntrySinceMs = 0;
        next.pendingEntryCount = 0;
        next.pendingExitSinceMs = 0;
        next.pendingExitCount = 0;
        next.pendingClose = false;
        next.pendingCloseSinceMs = 0;
        next.pendingCloseCount = 0;
      }
    } else {
      next.dwellMs = next.enteredAtMs ? (now - next.enteredAtMs) : 0;
      if (next.bestMinSum == null || sample.sum < next.bestMinSum) next.bestMinSum = roundMaybe(sample.sum, 6);
      if (this.almostGlobal.bestMinSum == null || sample.sum < this.almostGlobal.bestMinSum) this.almostGlobal.bestMinSum = roundMaybe(sample.sum, 6);

      if (!next.countedEntry && next.dwellMs >= CFG.almostMinCompletedDwellMs) {
        next.countedEntry = true;
        next.entries = (prev.entries || 0) + 1;
        this.almostGlobal.entries += 1;
        this.almostGlobal.lastEntryAt = next.enteredAt || sample.ts;
        this.recordOpportunityLedger('entry', this.makeOpportunitySnapshot(next, now));
      }

      if (sample.sum < CFG.signalSumLt && !next.sessionBelowOneCounted) {
        this.almostGlobal.belowOneCount += 1;
        this.almostGlobal.lastBelowOneAt = sample.ts;
        next.belowOneSeen = true;
        next.belowOneHits = (next.belowOneHits || 0) + 1;
        next.sessionBelowOneCounted = true;
        if (next.countedEntry) this.recordOpportunityLedger('below_one', this.makeOpportunitySnapshot(next, now));
      }

      if (almostEligible) {
        next.pendingEntrySinceMs = 0;
        next.pendingEntryCount = 0;
        next.pendingExitSinceMs = 0;
        next.pendingExitCount = 0;
        next.pendingClose = false;
        next.pendingCloseSinceMs = 0;
        next.pendingCloseCount = 0;
      } else {
        if (isNewDecision) {
          next.pendingExitSinceMs = prev.pendingExitSinceMs || now;
          next.pendingExitCount = (prev.pendingExitCount || 0) + 1;
          next.pendingCloseSinceMs = prev.pendingCloseSinceMs || now;
          next.pendingCloseCount = (prev.pendingCloseCount || 0) + 1;
          next.pendingClose = true;
        }
        const heldMs = next.pendingExitSinceMs ? (now - next.pendingExitSinceMs) : 0;
        const gapMs = next.pendingCloseSinceMs ? (now - next.pendingCloseSinceMs) : 0;
        const exitReady = next.pendingExitCount >= CFG.almostDecisionConfirmCount && heldMs >= CFG.almostExitDebounceMs && gapMs >= CFG.almostSessionGapMs;
        if (exitReady) {
          const dwell = next.enteredAtMs ? Math.max(0, now - next.enteredAtMs) : (next.dwellMs || 0);
          const counted = !!next.countedEntry;
          const closed = this.makeOpportunitySnapshot({ ...next, exitedAt: sample.ts, dwellMs: dwell }, now, { active: false, dwellMs: dwell, exitedAt: sample.ts });
          next.active = false;
          next.exitedAt = sample.ts;
          next.dwellMs = 0;
          next.enteredAtMs = null;
          next.enteredAt = null;
          next.pendingEntrySinceMs = 0;
          next.pendingEntryCount = 0;
          next.pendingExitSinceMs = 0;
          next.pendingExitCount = 0;
          next.pendingClose = false;
          next.pendingCloseSinceMs = 0;
          next.pendingCloseCount = 0;
          next.sessionBelowOneCounted = false;
          next.sessionId = null;
          next.countedEntry = false;
          if (counted) {
            next.exits = (prev.exits || 0) + 1;
            next.completedDwellMs = (prev.completedDwellMs || 0) + dwell;
            this.almostGlobal.exits += 1;
            this.almostGlobal.completed += 1;
            this.almostGlobal.totalDwellMs += dwell;
            this.almostGlobal.lastExitAt = sample.ts;
            this.lastClosedOpportunity = closed;
            this.recordOpportunityLedger('exit', closed);
          }
        }
      }
    }

    this.almostStatsByMarket.set(sample.marketId, next);
  }

  computeAlmostSummary(now = Date.now()) {
    let activeMarkets = 0;
    let bestActive = null;
    let longestDwellMs = 0;
    let longestLabel = null;
    const perMarket = [];
    for (const market of this.watchlist.markets) {
      const row = this.almostStatsByMarket.get(market.marketId);
      if (!row) continue;
      const dwellMs = row.active && row.enteredAtMs ? (now - row.enteredAtMs) : 0;
      const summary = {
        marketId: market.marketId,
        label: market.label,
        compactLabel: compactLabel(market.label, market.marketId),
        active: !!row.active,
        entries: row.entries || 0,
        exits: row.exits || 0,
        currentDwellMs: dwellMs,
        completedDwellMs: row.completedDwellMs || 0,
        bestMinSum: row.bestMinSum,
        lastSum: row.lastSum,
        minAskSize: row.minAskSize,
        stableState: row.stableState || null,
        belowOneSeen: !!row.belowOneSeen,
        belowOneHits: row.belowOneHits || 0,
        enteredAt: row.enteredAt || null,
        exitedAt: row.exitedAt || null,
        lastSeenAt: row.lastSeenAt || null,
      };
      perMarket.push(summary);
      if (summary.active) {
        activeMarkets += 1;
        if (!bestActive || ((summary.bestMinSum ?? 999) < (bestActive.bestMinSum ?? 999)) || (((summary.bestMinSum ?? 999) === (bestActive.bestMinSum ?? 999)) && summary.currentDwellMs > bestActive.currentDwellMs)) bestActive = summary;
        if (summary.currentDwellMs > longestDwellMs) {
          longestDwellMs = summary.currentDwellMs;
          longestLabel = summary.compactLabel;
        }
      }
    }
    perMarket.sort((a, b) => {
      const av = a.active ? 1 : 0;
      const bv = b.active ? 1 : 0;
      if (bv !== av) return bv - av;
      return (a.bestMinSum ?? 999) - (b.bestMinSum ?? 999);
    });
    return {
      updatedAt: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      activeMarkets,
      totalEntries: this.almostGlobal.entries,
      totalExits: this.almostGlobal.exits,
      completed: this.almostGlobal.completed,
      totalDwellMs: this.almostGlobal.totalDwellMs,
      avgCompletedDwellMs: this.almostGlobal.completed ? Math.round(this.almostGlobal.totalDwellMs / this.almostGlobal.completed) : 0,
      bestObservedAlmostSum: this.almostGlobal.bestMinSum,
      belowOneCount: this.almostGlobal.belowOneCount,
      lastBelowOneAt: this.almostGlobal.lastBelowOneAt,
      lastEntryAt: this.almostGlobal.lastEntryAt || null,
      lastExitAt: this.almostGlobal.lastExitAt || null,
      longestActiveDwellMs: longestDwellMs,
      longestActiveLabel: longestLabel,
      bestActive: bestActive ? {
        compactLabel: bestActive.compactLabel,
        bestMinSum: bestActive.bestMinSum,
        currentDwellMs: bestActive.currentDwellMs,
        minAskSize: bestActive.minAskSize,
        stableState: bestActive.stableState,
      } : null,
      lastClosedOpportunity: this.lastClosedOpportunity || null,
      markets: perMarket.slice(0, 20),
    };
  }

  writeTrackingArtifacts() {
    const windows = [];
    for (const market of this.watchlist.markets) {
      const state = this.marketStateById.get(market.marketId) || { state: 'INIT', updatedAt: null, prevState: null };
      const best = this.bestByMarket.get(market.marketId) || {};
      const row = {
        marketId: market.marketId,
        label: market.label,
        compactLabel: compactLabel(market.label, market.marketId),
        state: state.state || 'INIT',
        prevState: state.prevState || null,
        updatedAt: state.updatedAt || null,
        lastTransitionAt: state.lastTransitionAt || null,
        lastPresignalAt: state.lastPresignalAt || null,
        lastSample: best.lastSample || null,
        bestEver: best.bestRawEver || best.bestEver || null,
        bestRawEver: best.bestRawEver || best.bestEver || null,
        bestLiquidEver: best.bestLiquidEver || null,
      };
      windows.push(row);
    }
    writeFileAtomic(WINDOWS_PATH, JSON.stringify({
      updatedAt: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      windows,
    }, null, 2));
    const snap = this.computeHeartbeatSnapshot();
    const tracked = this.computeTrackedBests();
    writeFileAtomic(BEST_PATH, JSON.stringify({
      updatedAt: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      currentBest: snap.bestCurrentSum != null ? {
        compactLabel: snap.bestCurrentLabel,
        sum: Number(snap.bestCurrentSum.toFixed(6)),
      } : null,
      currentBestLiquid: snap.bestCurrentLiquidSum != null ? {
        compactLabel: snap.bestCurrentLiquidLabel,
        sum: Number(snap.bestCurrentLiquidSum.toFixed(6)),
      } : null,
      globalBestEver: tracked.rawBest,
      globalBestLiquidEver: tracked.liquidBest,
    }, null, 2));
    const almostSummary = this.computeAlmostSummary(Date.now());
    writeFileAtomic(ALMOST_STATS_PATH, JSON.stringify(almostSummary, null, 2));
    writeFileAtomic(OPPORTUNITY_SUMMARY_PATH, JSON.stringify({
      updatedAt: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      totals: {
        entries: almostSummary.totalEntries,
        exits: almostSummary.totalExits,
        completed: almostSummary.completed,
        belowOneCount: almostSummary.belowOneCount,
        avgCompletedDwellMs: almostSummary.avgCompletedDwellMs,
      },
      bestObservedAlmostSum: almostSummary.bestObservedAlmostSum,
      activeMarkets: almostSummary.activeMarkets,
      longestActiveDwellMs: almostSummary.longestActiveDwellMs,
      longestActiveLabel: almostSummary.longestActiveLabel,
      bestActive: almostSummary.bestActive,
      lastClosedOpportunity: almostSummary.lastClosedOpportunity || null,
      currentBest: snap.bestCurrentSum != null ? { compactLabel: snap.bestCurrentLabel, sum: Number(snap.bestCurrentSum.toFixed(6)) } : null,
      currentBestLiquid: snap.bestCurrentLiquidSum != null ? { compactLabel: snap.bestCurrentLiquidLabel, sum: Number(snap.bestCurrentLiquidSum.toFixed(6)) } : null,
    }, null, 2));
    writeFileAtomic(BREACH_SUMMARY_PATH, JSON.stringify({
      updatedAt: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      totalBreaches: this.rawBreachCount,
      totalRejects: this.rawBreachRejectCount,
      rejectReasons: this.rawBreachRejectReasonCounts,
      bestBreach: this.bestRawBreach || null,
      lastBreach: this.lastRawBreach || null,
      lastReject: this.lastRawBreachReject || null,
      currentBest: snap.bestCurrentSum != null ? { compactLabel: snap.bestCurrentLabel, sum: Number(snap.bestCurrentSum.toFixed(6)) } : null,
      currentBestLiquid: snap.bestCurrentLiquidSum != null ? { compactLabel: snap.bestCurrentLiquidLabel, sum: Number(snap.bestCurrentLiquidSum.toFixed(6)) } : null,
    }, null, 2));
    const nearFocusSummary = this.computeNearFocusSummary(Date.now());
    writeFileAtomic(NEAR_FOCUS_SUMMARY_PATH, JSON.stringify(nearFocusSummary, null, 2));
  }

  updateMarketTracking(market, a, b, now) {
    const sample = this.buildSample(market, a, b, now);
    const prev = this.marketStateById.get(market.marketId) || {
      state: 'INIT',
      prevState: null,
      updatedAt: null,
      lastTransitionAt: null,
      lastPresignalAt: null,
      pendingState: null,
      pendingCount: 0,
      pendingSinceMs: 0,
      stableSample: null,
    };
    const candidateState = this.stateFromSample(sample);
    let changed = false;
    let committed = false;
    let committedFrom = prev.state;
    let committedTo = prev.state;

    const nextMeta = {
      state: prev.state,
      prevState: prev.prevState || prev.state,
      updatedAt: sample.ts,
      lastTransitionAt: prev.lastTransitionAt || null,
      lastPresignalAt: prev.lastPresignalAt || null,
      pendingState: prev.pendingState || null,
      pendingCount: prev.pendingCount || 0,
      pendingSinceMs: prev.pendingSinceMs || 0,
      stableSample: prev.stableSample || null,
    };

    if (prev.state === candidateState) {
      nextMeta.pendingState = null;
      nextMeta.pendingCount = 0;
      nextMeta.pendingSinceMs = 0;
      nextMeta.stableSample = sample;
    } else if (prev.pendingState === candidateState) {
      nextMeta.pendingCount = (prev.pendingCount || 0) + 1;
      nextMeta.pendingSinceMs = prev.pendingSinceMs || now;
      const heldMs = now - nextMeta.pendingSinceMs;
      const enoughEvidence = nextMeta.pendingCount >= CFG.stateConfirmCount || heldMs >= CFG.stateDebounceMs;
      const lastTransitionMs = prev.lastTransitionAt ? Date.parse(prev.lastTransitionAt) : 0;
      const cooldownActive = lastTransitionMs > 0 && (now - lastTransitionMs) < CFG.stateTransitionCooldownMs;
      const importantTransition = candidateState === 'FACT_LT1' || prev.state === 'FACT_LT1';
      if (enoughEvidence && (!cooldownActive || importantTransition)) {
        const silentInitOut = prev.state === 'INIT' && candidateState === 'OUT';
        const silentOut = candidateState === 'OUT' && (!sample.inCandidateZone || !sample.candidateDepthOk);
        if (!silentInitOut && !silentOut) this.recordTransition(sample, prev.state, candidateState);
        nextMeta.prevState = prev.state;
        nextMeta.state = candidateState;
        nextMeta.lastTransitionAt = sample.ts;
        nextMeta.pendingState = null;
        nextMeta.pendingCount = 0;
        nextMeta.pendingSinceMs = 0;
        nextMeta.stableSample = sample;
        changed = true;
        if (!(prev.state === 'INIT' && candidateState === 'OUT') && !(candidateState === 'OUT' && (!sample.inCandidateZone || !sample.candidateDepthOk))) {
          committed = true;
          committedFrom = prev.state;
          committedTo = candidateState;
        }
      }
    } else {
      nextMeta.pendingState = candidateState;
      nextMeta.pendingCount = 1;
      nextMeta.pendingSinceMs = now;
    }

    this.marketStateById.set(market.marketId, nextMeta);

    if (this.updateNearFocus(sample, nextMeta.state, now)) changed = true;
    this.updateAlmostStats(sample, nextMeta.state, now);
    this.touchHotSet(sample, now);

    if (this.updateBestTracking(sample)) changed = true;

    if (this.maybeEmitPresignal(sample, committedFrom, committedTo, now, committed)) {
      const cur = this.marketStateById.get(market.marketId) || {};
      this.marketStateById.set(market.marketId, { ...cur, lastPresignalAt: sample.ts });
      changed = true;
    }

    if (changed) this.writeTrackingArtifacts();
    return changed;
  }


  recordRawBreachReject(sample, now, reason, source = 'raw') {
    if (!sample || !sample.marketId) return { ok: false, reason };
    const rounded = Number.isFinite(sample.sum) ? Math.round(sample.sum * 10000) / 10000 : null;
    const key = `${sample.marketId}:${reason}:${rounded != null ? rounded : 'na'}:${source}`;
    const lastTs = this.rawBreachRejectByKey.get(key) || 0;
    if ((now - lastTs) < CFG.rawBreachRejectCooldownMs) return { ok: false, reason };
    this.rawBreachRejectByKey.set(key, now);
    this.rawBreachRejectCount += 1;
    this.rawBreachRejectReasonCounts[reason] = (this.rawBreachRejectReasonCounts[reason] || 0) + 1;
    if (reason === 'cooldown_duplicate') this.rejectBreakdown.cooldown_duplicate += 1;
    else if (reason === 'gross100_too_small') this.rejectBreakdown.fee_killed += 1;
    else if (reason === 'depth_too_small') this.rejectBreakdown.too_small += 1;
    else if (reason === 'confirm_not_met') this.rejectBreakdown.weak_persistence += 1;
    else if (reason === 'depth_invalid') this.rejectBreakdown.insufficient_depth += 1;
    else if (reason === 'gate_fail_usable_candidate') {
      if (sample && !sample.isFreshPair) this.rejectBreakdown.stale_book += 1;
      else this.rejectBreakdown.insufficient_depth += 1;
    }
    const row = {
      ts: nowIso(),
      source,
      reason,
      marketId: sample.marketId,
      label: sample.label,
      compactLabel: compactLabel(sample.label, sample.marketId),
      sum: Number.isFinite(sample.sum) ? Number(sample.sum.toFixed(6)) : null,
      edge: Number.isFinite(sample.edge) ? Number(sample.edge.toFixed(6)) : null,
      minAskSize: sample.minAskSize ?? null,
      grossUsdAt100: sample.grossUsdAt100 ?? null,
      grossUsdAtTop: sample.grossUsdAtTop ?? null,
      skewMs: sample.skewMs ?? null,
      ageMsA: sample.ageMsA ?? null,
      ageMsB: sample.ageMsB ?? null,
      stateDepthOk: !!sample.stateDepthOk,
      usableCandidate: !!sample.usableCandidate,
      isFactLt1: !!sample.isFactLt1,
      stableState: this.marketStateById.get(sample.marketId)?.state || null,
    };
    this.lastRawBreachReject = row;
    appendFileSafe(BREACH_REJECT_LEDGER_PATH, `${JSON.stringify(row)}\n`);
    log('INFO', 'BREACH_REJECT', { label: row.compactLabel, reason: row.reason, sum: row.sum, minAskSize: row.minAskSize, source });
    return { ok: false, reason };
  }

  maybeEmitRawBreach(sample, now, opts = {}) {
    const source = opts.source || 'raw';
    const allowNonFact = !!opts.allowNonFact;
    if (!sample) return { ok: false, reason: 'no_sample' };
    if (!allowNonFact && !sample.isFactLt1) return this.recordRawBreachReject(sample, now, 'not_fact_lt1', source);
    if (!sample.usableCandidate) return this.recordRawBreachReject(sample, now, 'gate_fail_usable_candidate', source);
    if (!sample.hasDepth) return this.recordRawBreachReject(sample, now, 'depth_invalid', source);
    if (!Number.isFinite(sample.minAskSize) || sample.minAskSize < CFG.rawBreachMinAskSize) return this.recordRawBreachReject(sample, now, 'depth_too_small', source);
    if (sample.grossUsdAt100 != null && sample.grossUsdAt100 < CFG.rawBreachGross100Min) return this.recordRawBreachReject(sample, now, 'gross100_too_small', source);
    const window = this.rawBreachWindowByMarket.get(sample.marketId) || [];
    const trimmed = window.filter((ts) => (now - ts) <= CFG.rawBreachWindowMs);
    trimmed.push(now);
    this.rawBreachWindowByMarket.set(sample.marketId, trimmed);
    if (trimmed.length < CFG.rawBreachConfirmCount) return this.recordRawBreachReject(sample, now, 'confirm_not_met', source);
    const rounded = Math.round(sample.sum * 10000) / 10000;
    const last = this.rawBreachByMarket.get(sample.marketId);
    if (last && (now - last.ts) < CFG.rawBreachCooldownMs && last.sum === rounded) return this.recordRawBreachReject(sample, now, 'cooldown_duplicate', source);
    const row = {
      ts: nowIso(),
      marketId: sample.marketId,
      label: sample.label,
      compactLabel: compactLabel(sample.label, sample.marketId),
      sum: Number(sample.sum.toFixed(6)),
      edge: Number(sample.edge.toFixed(6)),
      askA: sample.askA,
      askB: sample.askB,
      askSizeA: sample.askSizeA,
      askSizeB: sample.askSizeB,
      minAskSize: sample.minAskSize,
      grossUsdAt25: sample.grossUsdAt25,
      grossUsdAt50: sample.grossUsdAt50,
      grossUsdAt100: sample.grossUsdAt100,
      grossUsdAtTop: sample.grossUsdAtTop,
      sharesNeededFor1UsdGross: sample.sharesNeededFor1UsdGross,
      skewMs: sample.skewMs,
      ageMsA: sample.ageMsA,
      ageMsB: sample.ageMsB,
      sourceA: sample.sourceA,
      sourceB: sample.sourceB,
    };
    this.rawBreachByMarket.set(sample.marketId, { ts: now, sum: rounded });
    this.rawBreachCount += 1;
    this.lastRawBreach = row;
    if (!this.bestRawBreach || row.sum < this.bestRawBreach.sum || (row.sum === this.bestRawBreach.sum && (row.minAskSize || 0) > (this.bestRawBreach.minAskSize || 0))) {
      this.bestRawBreach = row;
    }
    appendFileSafe(BREACH_LEDGER_PATH, `${JSON.stringify(row)}\n`);
    writeFileAtomic(BREACH_LATEST_PATH, JSON.stringify(row, null, 2));
    writeFileAtomic(BREACH_SUMMARY_PATH, JSON.stringify({
      updatedAt: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      totalBreaches: this.rawBreachCount,
      totalRejects: this.rawBreachRejectCount,
      rejectReasons: this.rawBreachRejectReasonCounts,
      bestBreach: this.bestRawBreach || null,
      lastBreach: this.lastRawBreach || null,
      lastReject: this.lastRawBreachReject || null,
    }, null, 2));
    log('INFO', 'BREACH_LT1', { label: row.compactLabel, sum: row.sum, minAskSize: row.minAskSize, grossUsdAt100: row.grossUsdAt100, grossUsdAtTop: row.grossUsdAtTop, skewMs: row.skewMs });
    if (CFG.rawBreachTelegram) {
      const lines = [
        `POLYYESNO ${telegramSourceTag()}`,
        `ENTRY LT1`,
        `${row.compactLabel}`,
        `sum=${row.sum.toFixed(4)} edge=${row.edge.toFixed(4)}`,
        `gross100=$${row.grossUsdAt100 != null ? row.grossUsdAt100.toFixed(2) : 'n/a'} minAsk=${row.minAskSize != null ? row.minAskSize : 'n/a'}`,
      ];
      sendTelegram(lines.join('\n')).then((res) => {
        if (res && res.ok) log('INFO', 'telegram breach sent', { label: row.compactLabel, sum: row.sum });
        else if (res && !res.skipped) log('ERROR', 'telegram breach failed', { label: row.compactLabel, statusCode: res.statusCode || null, error: res.error || null, body: res.body || null });
      }).catch(() => {});
    }
    return { ok: true, reason: null, source };
  }

  maybeEmitQualityHit(market, a, b, sum, now) {
    const stable = this.marketStateById.get(market.marketId) || null;
    if (!stable || stable.state !== 'FACT_LT1') return;
    const sample = this.buildSample(market, a, b, now);
    if (!sample.isComparable || !sample.stateDepthOk) return;
    const edge = 1 - sum;
    const ageMsA = now - a.eventTs;
    const ageMsB = now - b.eventTs;
    const skewMs = Math.abs(a.eventTs - b.eventTs);

    if (edge < CFG.qualityMinEdge) return;
    if (a.bestAsk < CFG.qualityMinAsk || b.bestAsk < CFG.qualityMinAsk) return;
    if (ageMsA > CFG.qualityLegFreshMs || ageMsB > CFG.qualityLegFreshMs) return;
    if (skewMs > CFG.qualityMaxSkewMs) return;

    const bucketSum = Math.round(sum * 1000) / 1000;
    const window = (this.qualityWindowByMarket.get(market.marketId) || []).filter((row) => (now - row.ts) <= CFG.qualityConfirmWindowMs);
    window.push({ ts: now, bucketSum, edge: Math.round(edge * 1000) / 1000 });
    this.qualityWindowByMarket.set(market.marketId, window);

    const confirmations = countRecentConfirmations(window, bucketSum, now);
    if (confirmations < CFG.qualityConfirmCount) return;

    const last = this.lastQualityByMarket.get(market.marketId);
    if (last && (now - last.ts) < CFG.qualityCooldownMs && last.bucketSum === bucketSum) return;
    this.lastQualityByMarket.set(market.marketId, { ts: now, bucketSum });
    this.qualityHitCount += 1;

    const qualityHit = {
      ts: nowIso(),
      marketId: market.marketId,
      label: market.label,
      askA: a.bestAsk,
      askB: b.bestAsk,
      sum,
      edge,
      sourceA: a.source,
      sourceB: b.source,
      ageMsA,
      ageMsB,
      skewMs,
      confirmations,
      confirmWindowMs: CFG.qualityConfirmWindowMs,
      grossUsdPer100Shares: Number((edge * 100).toFixed(4)),
      sharesNeededFor1UsdGross: edge > 0 ? Math.ceil(1 / edge) : null,
    };

    appendFileSafe(QUALITY_HITS_NDJSON_PATH, `${JSON.stringify(qualityHit)}\n`);
    writeFileAtomic(QUALITY_LATEST_HIT_PATH, JSON.stringify(qualityHit, null, 2));
    log('INFO', 'QUALITY_LT_1', {
      label: qualityHit.label,
      sum: Number(qualityHit.sum.toFixed(6)),
      edge: Number(qualityHit.edge.toFixed(6)),
      confirmations: qualityHit.confirmations,
      grossUsdPer100Shares: qualityHit.grossUsdPer100Shares,
    });

    const tgText = [
      `POLYYESNO ${telegramSourceTag()}`,
      compactLabel(qualityHit.label, qualityHit.marketId),
      `sum=${qualityHit.sum.toFixed(4)} edge=${qualityHit.edge.toFixed(4)}`,
      `gross100=$${qualityHit.grossUsdPer100Shares.toFixed(2)} conf=${qualityHit.confirmations}`,
    ].join('\n');
    sendTelegram(tgText).then((res) => {
      if (res.ok) {
        log('INFO', 'telegram quality sent', { marketId: qualityHit.marketId });
      } else if (res.skipped) {
        log('WARN', 'telegram quality skipped', { marketId: qualityHit.marketId, missing: 'TG_TOKEN/TG_CHAT_ID' });
      } else {
        log('ERROR', 'telegram quality failed', { marketId: qualityHit.marketId, statusCode: res.statusCode || null, error: res.error || null, body: res.body || null });
      }
    }).catch((err) => {
      log('ERROR', 'telegram quality exception', { marketId: qualityHit.marketId, message: err && err.message ? err.message : String(err) });
    });
  }

  maybeEmitExecCandidate(market, a, b, now) {
    const sample = this.buildSample(market, a, b, now);
    const stable = this.marketStateById.get(market.marketId) || null;
    if (!sample.isComparable || !sample.stateDepthOk) return;
    if (!sample.isFactLt1 || !sample.execCandidate) return;
    if (!stable || stable.state !== 'FACT_LT1') return;
    if (sample.ageMsA > CFG.candidateFreshMs || sample.ageMsB > CFG.candidateFreshMs) return;
    if (sample.skewMs > CFG.qualityMaxSkewMs) return;
    const bucket = Math.round(sample.sum * 1000) / 1000;
    const last = this.lastExecCandidateByMarket.get(market.marketId);
    if (last && (now - last.ts) < CFG.candidateCooldownMs && last.bucket === bucket) return;
    this.lastExecCandidateByMarket.set(market.marketId, { ts: now, bucket });
    this.execCandidateCount += 1;
    const row = {
      ts: sample.ts,
      marketId: sample.marketId,
      label: sample.label,
      sum: Number(sample.sum.toFixed(6)),
      edge: Number(sample.edge.toFixed(6)),
      askA: sample.askA,
      askB: sample.askB,
      askSizeA: sample.askSizeA,
      askSizeB: sample.askSizeB,
      minAskSize: sample.minAskSize,
      askBalance: sample.askBalance != null ? Number(sample.askBalance.toFixed(6)) : null,
      grossUsdAt25: sample.grossUsdAt25,
      grossUsdAt50: sample.grossUsdAt50,
      grossUsdAt100: sample.grossUsdAt100,
      grossUsdAtTop: sample.grossUsdAtTop,
      sharesNeededFor1UsdGross: sample.sharesNeededFor1UsdGross,
      sourceA: sample.sourceA,
      sourceB: sample.sourceB,
      skewMs: sample.skewMs,
      ageMsA: sample.ageMsA,
      ageMsB: sample.ageMsB,
    };
    appendFileSafe(EXEC_CANDIDATES_NDJSON_PATH, `${JSON.stringify(row)}\n`);
    writeFileAtomic(EXEC_LATEST_CANDIDATE_PATH, JSON.stringify(row, null, 2));
    log('INFO', 'EXEC_CANDIDATE', {
      label: row.label,
      sum: row.sum,
      edge: row.edge,
      minAskSize: row.minAskSize,
      grossUsdAt100: row.grossUsdAt100,
      grossUsdAtTop: row.grossUsdAtTop,
      sourceA: row.sourceA,
      sourceB: row.sourceB,
    });
  }

  writeHeartbeat() {
    const snap = this.computeHeartbeatSnapshot();
    this.writeTrackingArtifacts();
    const lines = [
      `ts=${nowIso()}`,
      `watchlist_markets=${this.watchlist.markets.length}`,
      `watchlist_assets=${this.watchlist.assetIds.length}`,
      `active_pairs=${snap.activePairs}`,
      `near_pairs=${snap.nearPairs}`,
      `fact_pairs=${snap.factPairs}`,
      `depth_collapsed_pairs=${snap.depthCollapsedPairs}`,
      `almost_pairs=${snap.almostPairs}`,
      `almost_entries=${snap.almostEntries}`,
      `almost_exits=${snap.almostExits}`,
      `almost_best_observed_sum=${snap.almostBestObservedSum != null ? snap.almostBestObservedSum.toFixed(6) : 'n/a'}`,
      `almost_below_one_count=${snap.almostBelowOneCount}`,
      `raw_breach_count=${snap.rawBreachCount}`,
      `raw_breach_reject_count=${snap.rawBreachRejectCount}`,
      `raw_breach_last_reject_reason=${snap.rawBreachLastRejectReason || ''}`,
      `best_breach_label=${snap.bestBreachLabel || 'n/a'}`,
      `best_breach_sum=${snap.bestBreachSum != null ? snap.bestBreachSum.toFixed(6) : 'n/a'}`,
      `hot_markets=${snap.hotMarkets}`,
      `hot_assets=${snap.hotAssets}`,
      `best_current_label=${snap.bestCurrentLabel || 'n/a'}`,
      `best_current_sum=${snap.bestCurrentSum != null ? snap.bestCurrentSum.toFixed(6) : 'n/a'}`,
      `best_current_liquid_sum=${snap.bestCurrentLiquidSum != null ? snap.bestCurrentLiquidSum.toFixed(6) : 'n/a'}`,
      `best_ever_sum=${snap.bestEverSum != null ? snap.bestEverSum.toFixed(6) : 'n/a'}`,
      `best_liquid_ever_sum=${snap.bestLiquidEverSum != null ? snap.bestLiquidEverSum.toFixed(6) : 'n/a'}`,
      `hit_count=${this.hitCount}`,
      `quality_hit_count=${this.qualityHitCount}`,
      `exec_candidate_count=${this.execCandidateCount}`,
      `transition_count=${this.transitionCount}`,
      `presignal_count=${this.presignalCount}`,
      `state_confirm_count=${CFG.stateConfirmCount}`,
      `state_debounce_ms=${CFG.stateDebounceMs}`,
      `state_transition_cooldown_ms=${CFG.stateTransitionCooldownMs}`,
      `presignal_min_ask_size=${CFG.presignalMinAskSize}`,
      `signal_threshold_lt=${CFG.signalSumLt.toFixed(6)}`,
      `pair_fresh_ms=${CFG.pairFreshMs}`,
      `pair_max_skew_ms=${CFG.pairMaxSkewMs}`,
      `relevant_sum_le=${CFG.relevantSumLe.toFixed(6)}`,
      `near_sum_le=${CFG.nearSumLe.toFixed(6)}`,
      `quality_min_edge=${CFG.qualityMinEdge.toFixed(6)}`,
      `quality_confirm_count=${CFG.qualityConfirmCount}`,
      `detector_version=${DETECTOR_VERSION}`,
      `source_tag=${telegramSourceTag()}`,
      `tg_heartbeat_ms=${CFG.telegramHeartbeatMs}`,
      `sticky_best_ms=${snap.stickyBestMs}`,
      `almost_sum_le=${snap.almostSumLe.toFixed(6)}`,
      `poll_enabled=${CFG.pollEnabled ? 1 : 0}`,
      `poll_mode=${this.lastPollMode}`,
      `poll_books_ok=${this.pollStats.ok}`,
      `poll_books_err=${this.pollStats.err}`,
      `poll_last_assets=${this.pollStats.lastAssets}`,
    ];
    writeFileAtomic(HEARTBEAT_PATH, `${lines.join('\n')}\n`);
    log('INFO', 'heartbeat', {
      watchlist_markets: this.watchlist.markets.length,
      active_pairs: snap.activePairs,
      near_pairs: snap.nearPairs,
      fact_pairs: snap.factPairs,
      depth_collapsed_pairs: snap.depthCollapsedPairs,
      almost_pairs: snap.almostPairs,
      almost_entries: snap.almostEntries,
      almost_exits: snap.almostExits,
      almost_best_observed_sum: snap.almostBestObservedSum != null ? Number(snap.almostBestObservedSum.toFixed(6)) : null,
      almost_below_one_count: snap.almostBelowOneCount,
      raw_breach_count: snap.rawBreachCount,
      raw_breach_reject_count: snap.rawBreachRejectCount,
      raw_breach_last_reject_reason: snap.rawBreachLastRejectReason || null,
      best_breach_sum: snap.bestBreachSum != null ? Number(snap.bestBreachSum.toFixed(6)) : null,
      hot_markets: snap.hotMarkets,
      hot_assets: snap.hotAssets,
      best_current_label: snap.bestCurrentLabel,
      best_current_sum: snap.bestCurrentSum != null ? Number(snap.bestCurrentSum.toFixed(6)) : null,
      best_current_liquid_sum: snap.bestCurrentLiquidSum != null ? Number(snap.bestCurrentLiquidSum.toFixed(6)) : null,
      best_ever_sum: snap.bestEverSum != null ? Number(snap.bestEverSum.toFixed(6)) : null,
      best_liquid_ever_sum: snap.bestLiquidEverSum != null ? Number(snap.bestLiquidEverSum.toFixed(6)) : null,
      hit_count: this.hitCount,
      quality_hit_count: this.qualityHitCount,
      exec_candidate_count: this.execCandidateCount,
      transition_count: this.transitionCount,
      presignal_count: this.presignalCount,
      state_confirm_count: CFG.stateConfirmCount,
      state_debounce_ms: CFG.stateDebounceMs,
      state_transition_cooldown_ms: CFG.stateTransitionCooldownMs,
      presignal_min_ask_size: CFG.presignalMinAskSize,
      detector_version: DETECTOR_VERSION,
      sticky_best_ms: snap.stickyBestMs,
      almost_sum_le: Number(snap.almostSumLe.toFixed(6)),
      poll_mode: this.lastPollMode,
      poll_books_ok: this.pollStats.ok,
      poll_books_err: this.pollStats.err,
    });
  }

  writeRejectBreakdown() {
    writeFileAtomic(REJECT_BREAKDOWN_PATH, JSON.stringify({
      updatedAt: nowIso(),
      detectorVersion: DETECTOR_VERSION,
      totalRejects: this.rawBreachRejectCount,
      breakdown: { ...this.rejectBreakdown },
    }, null, 2));
  }

  stop() {
    this.stopped = true;
    if (this.reloadTimer) clearInterval(this.reloadTimer);
    if (this.rejectBreakdownTimer) clearInterval(this.rejectBreakdownTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.tgHeartbeatTimer) clearInterval(this.tgHeartbeatTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.client) this.client.close();
  }
}

function normalizeEventTs(timestamp) {
  if (typeof timestamp === 'number' && Number.isFinite(timestamp)) {
    if (timestamp > 1e15) return Math.floor(timestamp / 1000000);
    if (timestamp > 1e12) return Math.floor(timestamp);
    if (timestamp > 1e9) return Math.floor(timestamp * 1000);
  }
  const parsed = Date.parse(timestamp);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function countRecentConfirmations(window, bucketSum, now) {
  let count = 0;
  for (let i = window.length - 1; i >= 0; i -= 1) {
    const row = window[i];
    if ((now - row.ts) > CFG.qualityConfirmWindowMs) break;
    if (row.bucketSum === bucketSum) count += 1;
  }
  return count;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const detector = new Detector();
process.on('SIGINT', () => detector.stop());
process.on('SIGTERM', () => detector.stop());
process.on('uncaughtException', (err) => {
  log('ERROR', 'uncaughtException', { message: err.message, stack: err.stack });
});
process.on('unhandledRejection', (err) => {
  log('ERROR', 'unhandledRejection', { message: err && err.message ? err.message : String(err) });
});

detector.start().catch((err) => {
  log('ERROR', 'fatal', { message: err.message, stack: err.stack });
  process.exitCode = 1;
});
