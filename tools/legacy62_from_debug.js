#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const projectRoot = process.argv[2] || '/root/polyyesno';
const dataDir = path.join(projectRoot, 'data');
const debugFile = path.join(dataDir, 'crypto15m_ws_microbreach_report_debug.txt');
const qualityFile = path.join(dataDir, 'crypto15m_capture63_quality.json');
const outFiles = [
  path.join(dataDir, 'crypto15m_ws_heartbeat.txt'),
  path.join(dataDir, 'crypto15m_ws_heartbeat_human.txt'),
  path.join(dataDir, 'crypto15m_ws_microbreach_report.txt'),
  path.join(dataDir, 'crypto15m_capture62_report.txt'),
];

function parseKv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || !line.includes('=')) continue;
    const i = line.indexOf('=');
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}
function n(v, fallback = NaN) {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}
function i(v, fallback = 0) {
  const x = parseInt(String(v ?? ''), 10);
  return Number.isFinite(x) ? x : fallback;
}
function fmt4(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x.toFixed(4) : 'n/a';
}
function fmt2(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x.toFixed(2) : 'n/a';
}
function val(v, fallback='n/a') {
  return (v == null || v === '') ? fallback : String(v);
}
function safeReadJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function sampleLine(label, obj) {
  if (!obj || typeof obj !== 'object') return `${label} | none`;
  return `${label} | ${val(obj.asset, '?')} sum=${fmt4(obj.sum)} size=${fmt2(obj.minAskSize)} net=${fmt2(obj.netAfterFeesEstimate)} pr=${i(obj.persistenceRaw, 0)} | ${val(obj.label, '?')}`;
}
function overlayBottom(quality) {
  if (!quality || typeof quality !== 'object') return null;
  const counts = quality.counts || {};
  const best = quality.best || {};
  if (best.extreme && Number(best.extreme.sum) < 0.90) return `BOTTOM capture63 extreme=${fmt4(best.extreme.sum)} size=${fmt2(best.extreme.minAskSize)} — do not lose this tier`;
  if (best.deep && Number(best.deep.sum) < 0.95) return `BOTTOM capture63 deep=${fmt4(best.deep.sum)} rawNetPlus=${i(counts.rawNetPlus, 0)} strongNetPlus=${i(counts.strongNetPlus, 0)}`;
  if (best.net && Number(best.net.netAfterFeesEstimate) > 0) return `BOTTOM capture63 bestNet=${fmt2(best.net.netAfterFeesEstimate)} rawSeen=${i(counts.rawSeen, 0)} eliteSeen=${i(counts.eliteSeen, 0)}`;
  return null;
}
function buildBootstrap() {
  const now = new Date().toISOString();
  return [
    `POLYYESNO ${os.hostname()}`,
    'scan alive',
    'state=waiting_debug',
    `ts=${now}`,
    'BOTTOM waiting for crypto15m_ws_microbreach_report_debug.txt',
    ''
  ].join('\n');
}
function bottom(kv, quality) {
  const bestObs = n(kv.best_observed_sum);
  const bestQ = n(kv.bestSum);
  const q = i(kv.qualified_lt1_events, 0);
  const conf = i(kv.confident_lt1_events, 0);
  const strong = i(kv.strong_signal_events, 0);
  const deep = i(kv.deep_lt1_events, 0);
  const raw = i(kv.net_positive_raw_events, 0);
  const gross = n(kv.grossOnMinSize);
  const net = n(kv.netAfterFeesEstimate);
  const overlay = overlayBottom(quality);
  if (overlay) return overlay;
  if (Number.isFinite(bestObs) && bestObs < 0.90) return `BOTTOM extreme raw ${fmt4(bestObs)} seen; verify size and persistence`;
  if (Number.isFinite(bestObs) && bestObs < 0.97) return `BOTTOM strong raw ${fmt4(bestObs)} seen; q=${q} conf=${conf} strong=${strong} deep=${deep}`;
  if (Number.isFinite(bestQ) && bestQ < 1.0) return `BOTTOM best qualified ${fmt4(bestQ)} gross=${fmt4(gross)} net=${fmt4(net)} rawNetPlus=${raw}`;
  return `BOTTOM no live lt1 now; bestObserved=${fmt4(bestObs)} bestQualified=${fmt4(bestQ)}`;
}
function build(kv, quality) {
  const host = os.hostname();
  const bestNow = n(kv.best_now_sum);
  const bestObs = n(kv.best_observed_sum);
  const bestQ = n(kv.bestSum);
  const rawBest = n(kv.rawBestSum);
  const pairs = i(kv.pairs, 0);
  const rawBreach = i(kv.raw_breach_count, 0);
  const rawReject = i(kv.raw_breach_reject_count, 0);
  const candidatesStart = i(kv.candidate_starts, 0);
  const candidatesEnd = i(kv.candidate_ends, 0);
  const belowOne = i(kv.below_one_events, 0);
  const lt1windows = i(kv.lt1_windows, 0);
  const q = i(kv.qualified_lt1_events, 0);
  const conf = i(kv.confident_lt1_events, 0);
  const strong = i(kv.strong_signal_events, 0);
  const deep = i(kv.deep_lt1_events, 0);
  const rawNetPlus = i(kv.net_positive_raw_events, 0);
  const active = i(kv.active_captures, 0);
  const activeLt1 = i(kv.active_lt1, 0);
  const mode = val(kv.mode, 'sync');
  const ws = val(kv.ws_messages, 'n/a');
  const label = val(kv.best_now_label);
  const lastLt1 = val(kv.last_lt1_event_at);
  const lastQ = val(kv.last_qualified_at);
  const lastConf = val(kv.last_confident_at);
  const qualityCounts = quality?.counts || {};
  const qualityRejects = quality?.rejects || {};
  const qualityBest = quality?.best || {};

  const lines = [
    `POLYYESNO ${host}`,
    'scan alive',
    `pairs=${pairs} bestNow=${fmt4(bestNow)} bestObs=${fmt4(bestObs)} bestQ=${fmt4(bestQ)} rawBest=${fmt4(rawBest)}`,
    `lt1=${belowOne}/${lt1windows} q=${q} conf=${conf} strong=${strong} deep=${deep} rawNetPlus=${rawNetPlus}`,
    `legacy rawBreach=${rawBreach} rawReject=${rawReject} cand=${candidatesStart}/${candidatesEnd} active=${active}/${activeLt1} ws=${ws}`,
    `label=${label}`,
    `last lt1=${lastLt1}`,
    `last q=${lastQ} conf=${lastConf}`,
  ];

  if (quality) {
    lines.push(`disc63 rawSeen=${i(qualityCounts.rawSeen, 0)} rawNetPlus=${i(qualityCounts.rawNetPlus, 0)} strongNetPlus=${i(qualityCounts.strongNetPlus, 0)} eliteSeen=${i(qualityCounts.eliteSeen, 0)} deepSeen=${i(qualityCounts.deepSeen, 0)} extremeSeen=${i(qualityCounts.extremeSeen, 0)}`);
    lines.push(`reject63 too_small=${i(qualityRejects.too_small, 0)} fee_killed=${i(qualityRejects.fee_killed, 0)} imbalance=${i(qualityRejects.imbalance, 0)} weak_persistence=${i(qualityRejects.weak_persistence, 0)}`);
    lines.push(sampleLine('best63Net', qualityBest.net));
    lines.push(sampleLine('best63Deep', qualityBest.deep));
    lines.push(sampleLine('best63Extreme', qualityBest.extreme));
  }

  lines.push(bottom(kv, quality));
  lines.push('');
  return lines.join('\n');
}

let payload = buildBootstrap();
try {
  if (fs.existsSync(debugFile)) {
    const text = fs.readFileSync(debugFile, 'utf8');
    const kv = parseKv(text);
    const quality = safeReadJson(qualityFile);
    payload = build(kv, quality);
  }
} catch (err) {
  payload = [
    `POLYYESNO ${os.hostname()}`,
    'scan alive',
    `state=error ${String(err && err.message || err)}`,
    ''
  ].join('\n');
}
for (const file of outFiles) fs.writeFileSync(file, payload, 'utf8');
console.log('[b63] wrote legacy+human report');
