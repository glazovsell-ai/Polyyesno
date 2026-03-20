#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const root = process.argv[2] || process.env.POLYYESNO_ROOT || '/root/polyyesno';
const dataDir = path.join(root, 'data');
const LOOP_MS = Number(process.env.REPORT64_LOOP_MS || 2000);

const files = {
  legacyHeartbeat: path.join(dataDir, 'crypto15m_ws_heartbeat.txt'),
  captureReport: path.join(dataDir, 'crypto15m_capture60_report.txt'),
  captureState: path.join(dataDir, 'crypto15m_capture60_state.json'),
  qualityJson: path.join(dataDir, 'crypto15m_capture63_quality.json'),
  outHuman: path.join(dataDir, 'crypto15m_ws_heartbeat_human.txt'),
  outReport: path.join(dataDir, 'crypto15m_ws_microbreach_report.txt'),
  outPrivate: path.join(dataDir, 'crypto15m_report64_human.txt'),
  outDebug: path.join(dataDir, 'crypto15m_report64_debug.txt'),
};

function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function writeAtomic(file, text) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}
function parseKv(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}
function n(v, fb = NaN) { const x = Number(v); return Number.isFinite(x) ? x : fb; }
function i(v, fb = 0) { const x = parseInt(String(v ?? ''), 10); return Number.isFinite(x) ? x : fb; }
function fmt4(v) { const x = Number(v); return Number.isFinite(x) ? x.toFixed(4) : 'n/a'; }
function fmt2(v) { const x = Number(v); return Number.isFinite(x) ? x.toFixed(2) : 'n/a'; }
function val(v, fb = 'n/a') { return v == null || v === '' ? fb : String(v); }

function parseBestLine(text, label) {
  const line = String(text || '').split(/\r?\n/).find((x) => x.startsWith(`${label} | `));
  if (!line) return null;
  const obj = { rawLine: line };
  const m = line.match(/^.+?\s\|\s(.+?)\s\|\ssum=/);
  if (m) obj.label = m[1].trim();
  for (const pair of line.match(/\b(sum|yes|no|size|bal|net|pr|phase)=([^\s]+)/g) || []) {
    const idx = pair.indexOf('=');
    obj[pair.slice(0, idx)] = pair.slice(idx + 1);
  }
  return obj;
}
function normalize(obj, fallbackLabel = 'n/a') {
  if (!obj || typeof obj !== 'object') return null;
  return {
    label: val(obj.label, fallbackLabel),
    phase: val(obj.phase, 'n/a'),
    sum: n(obj.sum),
    yes: n(obj.yes),
    no: n(obj.no),
    size: n(obj.minAskSize ?? obj.size),
    bal: n(obj.askBalance ?? obj.bal),
    net: n(obj.netAfterFeesEstimate ?? obj.net),
    pr: i(obj.persistenceRaw ?? obj.pr, 0),
  };
}
function fromStateBest(state, key) {
  const x = state && state.best && state.best[key];
  return x && typeof x === 'object' ? x : null;
}
function fromQualityBest(quality, key) {
  const x = quality && quality.best && quality.best[key];
  return x && typeof x === 'object' ? x : null;
}
function fromReport(text, label) {
  return normalize(parseBestLine(text, label), 'n/a');
}
function choose(...items) {
  for (const x of items) if (x && (Number.isFinite(x.sum) || Number.isFinite(x.net))) return x;
  return items.find(Boolean) || null;
}

function build() {
  const legacyText = readText(files.legacyHeartbeat);
  const captureReport = readText(files.captureReport);
  const state = readJson(files.captureState);
  const quality = readJson(files.qualityJson);
  const legacy = parseKv(legacyText);
  const q = quality && quality.counts ? quality.counts : {};
  const rej = quality && quality.rejects ? quality.rejects : {};

  const bestRaw = choose(normalize(fromStateBest(state, 'raw')), normalize(fromQualityBest(quality, 'raw')), fromReport(captureReport, 'BEST RAW'), fromReport(captureReport, 'BEST RAW+'));
  const bestNet = choose(normalize(fromStateBest(state, 'net')), normalize(fromQualityBest(quality, 'net')), fromReport(captureReport, 'BEST NET'));
  const bestStrong = choose(normalize(fromStateBest(state, 'strong')), normalize(fromQualityBest(quality, 'strong')), fromReport(captureReport, 'BEST STRONG'));
  const bestDeep = choose(normalize(fromStateBest(state, 'deep')), normalize(fromQualityBest(quality, 'deep')), fromReport(captureReport, 'BEST DEEP'));
  const bestExtreme = choose(normalize(fromStateBest(state, 'extreme')), normalize(fromQualityBest(quality, 'extreme')), fromReport(captureReport, 'BEST EXTREME'));

  const currentSum = n(legacy.best_current_sum);
  const breachSum = n(legacy.best_breach_sum);
  const everSum = n(legacy.best_ever_sum);
  const qualityHits = i(legacy.quality_hit_count, 0);
  const rawRejects = i(legacy.raw_breach_reject_count, 0);
  const hitCount = i(legacy.hit_count, 0);
  const bestLabel = val(legacy.best_current_label, 'n/a');
  const rejectReason = val(legacy.raw_breach_last_reject_reason, 'none');

  const yesNoLine = bestRaw && Number.isFinite(bestRaw.yes) && Number.isFinite(bestRaw.no)
    ? `YES/NO raw=${fmt4(bestRaw.yes)} / ${fmt4(bestRaw.no)} sum=${fmt4(bestRaw.sum)} size=${fmt2(bestRaw.size)} market=${bestRaw.label}`
    : `YES/NO sum best=${fmt4(breachSum)} current=${fmt4(currentSum)} ever=${fmt4(everSum)} market=${bestLabel}`;

  const netLine = bestNet && Number.isFinite(bestNet.sum)
    ? `NET best=${fmt2(bestNet.net)} yes/no=${fmt4(bestNet.yes)} / ${fmt4(bestNet.no)} sum=${fmt4(bestNet.sum)} size=${fmt2(bestNet.size)} market=${bestNet.label}`
    : `NET q=${qualityHits} rawReject=${rawRejects} hit=${hitCount} reject=${rejectReason}`;

  const extra = [];
  if (bestStrong && Number.isFinite(bestStrong.sum)) extra.push(`STRONG=${fmt4(bestStrong.sum)}`);
  if (bestDeep && Number.isFinite(bestDeep.sum)) extra.push(`DEEP=${fmt4(bestDeep.sum)}`);
  if (bestExtreme && Number.isFinite(bestExtreme.sum)) extra.push(`EXTREME=${fmt4(bestExtreme.sum)}`);
  if (!extra.length) extra.push(`WINDOWS raw=${i(q.rawSeen, 0)} deep=${i(q.deepSeen, 0)} extreme=${i(q.extremeSeen, 0)}`);

  const tail = `reject=${rejectReason} legacyRejects=${rawRejects} small=${i(rej.too_small,0)} fee=${i(rej.fee_killed,0)} imb=${i(rej.imbalance,0)} prs=${i(rej.weak_persistence,0)}`;

  const payload = [
    `POLYYESNO ${os.hostname()}`,
    'scan useful',
    yesNoLine,
    netLine,
    extra.join(' '),
    tail,
    ''
  ].join('\n');

  const debug = [
    `ts=${new Date().toISOString()}`,
    `report71=1`,
    `legacy_detector=${val(legacy.detector_version, 'n/a')}`,
    `best_current_sum=${fmt4(currentSum)}`,
    `best_breach_sum=${fmt4(breachSum)}`,
    `best_ever_sum=${fmt4(everSum)}`,
    `picked_raw=${bestRaw ? 1 : 0}`,
    `picked_net=${bestNet ? 1 : 0}`,
    ''
  ].join('\n');

  return { payload, debug };
}

async function loop() {
  fs.mkdirSync(dataDir, { recursive: true });
  while (true) {
    try {
      const { payload, debug } = build();
      writeAtomic(files.outHuman, payload);
      writeAtomic(files.outReport, payload);
      writeAtomic(files.outPrivate, payload);
      writeAtomic(files.outDebug, debug);
    } catch (err) {
      const payload = `POLYYESNO ${os.hostname()}\nscan useful\nstate=report71_error ${String(err && err.message || err)}\n`;
      try {
        writeAtomic(files.outHuman, payload);
        writeAtomic(files.outReport, payload);
        writeAtomic(files.outPrivate, payload);
      } catch {}
    }
    await new Promise((r) => setTimeout(r, LOOP_MS));
  }
}

loop().catch((err) => {
  console.error('[b71] fatal', err && err.stack || err);
  process.exit(1);
});
