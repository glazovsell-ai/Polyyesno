#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const projectRoot = process.argv[2] || '/root/polyyesno';
const dataDir = path.join(projectRoot, 'data');
const debugFile = path.join(dataDir, 'crypto15m_ws_microbreach_report_debug.txt');
const outFiles = [
  path.join(dataDir, 'crypto15m_capture61_human.txt'),
  path.join(dataDir, 'crypto15m_ws_heartbeat_human.txt'),
  path.join(dataDir, 'crypto15m_ws_microbreach_report.txt'),
];

function parseKv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    out[key] = value;
  }
  return out;
}

function n(v, fallback = 0) {
  const x = Number(v);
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

function buildBootstrap() {
  const now = new Date().toISOString();
  return [
    'POLYYESNO CAPTURE61 HUMAN',
    `ts=${now}`,
    'mode=sync-from-debug',
    'state=no-debug-yet',
    'BOTTOM | waiting for crypto15m_ws_microbreach_report_debug.txt',
    '',
  ].join('\n');
}

function bottomLine(kv) {
  const bestNow = n(kv.best_now_sum, NaN);
  const bestObserved = n(kv.best_observed_sum, NaN);
  const bestStrong = n(kv.bestSum, NaN);
  const qualified = n(kv.qualified_lt1_events, 0);
  const confident = n(kv.confident_lt1_events, 0);
  const deep = n(kv.deep_lt1_events, 0);
  const netPos = n(kv.net_positive_raw_events, 0);

  if (Number.isFinite(bestObserved) && bestObserved < 0.90) {
    return `BOTTOM | extreme window seen ${fmt4(bestObserved)}; verify fillability and persistence`;
  }
  if (Number.isFinite(bestObserved) && bestObserved < 0.97) {
    return `BOTTOM | strong raw window seen ${fmt4(bestObserved)}; qualified=${qualified} confident=${confident} deep=${deep}`;
  }
  if (Number.isFinite(bestStrong) && bestStrong < 1.0) {
    return `BOTTOM | best qualified ${fmt4(bestStrong)} net+ raw=${netPos}; current=${fmt4(bestNow)}`;
  }
  if (Number.isFinite(bestNow)) {
    return `BOTTOM | no live lt1 now; best current ${fmt4(bestNow)}, best observed ${fmt4(bestObserved)}`;
  }
  return 'BOTTOM | debug file present, but canonical values are incomplete';
}

function buildHuman(kv) {
  const now = new Date().toISOString();
  const bestObserved = n(kv.best_observed_sum, NaN);
  const bestNow = n(kv.best_now_sum, NaN);
  const bestStrong = n(kv.bestSum, NaN);
  const rawBest = n(kv.rawBestSum, NaN);
  const out = [
    'POLYYESNO CAPTURE61 HUMAN',
    `ts=${now}`,
    'mode=sync-from-debug',
    `watchlist=${kv.pairs ?? 'n/a'} assets=${kv.assets ?? 'n/a'} ws_messages=${kv.ws_messages ?? 'n/a'}`,
    `flow candidates=${kv.candidate_starts ?? '0'}/${kv.candidate_ends ?? '0'} belowOne=${kv.below_one_events ?? '0'} lt1windows=${kv.lt1_windows ?? '0'} active=${kv.active_captures ?? '0'} activeLt1=${kv.active_lt1 ?? '0'}`,
    `tiers qualified=${kv.qualified_lt1_events ?? '0'} confident=${kv.confident_lt1_events ?? '0'} strong=${kv.strong_signal_events ?? '0'} deep=${kv.deep_lt1_events ?? '0'} rawNetPlus=${kv.net_positive_raw_events ?? '0'}`,
    `arms phase=${kv.phase_arm_starts ?? '0'} depth=${kv.depth_arm_starts ?? '0'} velocity=${kv.velocity_arm_starts ?? '0'} extreme=${kv.extreme_arm_starts ?? '0'} sharp=${kv.sharp_arm_starts ?? '0'}`,
    `bestNow sum=${fmt4(bestNow)} market=${kv.best_now_label ?? 'n/a'}`,
    `bestObserved sum=${fmt4(bestObserved)}`,
    `bestQualified sum=${fmt4(bestStrong)} edge=${fmt4(kv.bestEdge)} gross=${fmt2(kv.grossOnMinSize)} netAfterFees=${fmt2(kv.netAfterFeesEstimate)} kind=${kv.report_kind ?? 'n/a'}`,
    `bestRaw sum=${fmt4(rawBest)} netAfterFees=${fmt2(kv.rawNetAfterFeesEstimate)} kind=${kv.raw_report_kind ?? 'n/a'}`,
    `last qualified=${kv.last_qualified_at ?? 'n/a'} confident=${kv.last_confident_at ?? 'n/a'} lt1=${kv.last_lt1_event_at ?? 'n/a'}`,
    bottomLine(kv),
    '',
  ];
  return out.join('\n');
}

let payload = buildBootstrap();
try {
  if (fs.existsSync(debugFile)) {
    const text = fs.readFileSync(debugFile, 'utf8');
    const kv = parseKv(text);
    payload = buildHuman(kv);
  }
} catch (err) {
  payload = [
    'POLYYESNO CAPTURE61 HUMAN',
    `ts=${new Date().toISOString()}`,
    'mode=sync-from-debug',
    `state=error ${String(err && err.message || err)}`,
    '',
  ].join('\n');
}

for (const file of outFiles) {
  fs.writeFileSync(file, payload, 'utf8');
}
console.log('[b61] wrote human report');
