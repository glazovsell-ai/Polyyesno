#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const root = process.argv[2] || process.env.POLYYESNO_ROOT || '/root/polyyesno';
const dataDir = path.join(root, 'data');
const LOOP_MS = Number(process.env.REPORT76_LOOP_MS || 2000);
const HEARTBEAT = path.join(dataDir, 'crypto15m_ws_heartbeat.txt');
const MICRO = path.join(dataDir, 'crypto15m_ws_microbreach_report.txt');
const OUT1 = path.join(dataDir, 'crypto15m_ws_heartbeat_human.txt');
const OUT2 = path.join(dataDir, 'crypto15m_ws_microbreach_report_human.txt');
const STATE = path.join(dataDir, 'crypto15m_report76_state.json');
const DEBUG = path.join(dataDir, 'crypto15m_report76_debug.txt');

function readText(f) { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } }
function writeAtomic(f, text) {
  const tmp = `${f}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, f);
}
function writeJsonAtomic(f, obj) { writeAtomic(f, JSON.stringify(obj, null, 2) + '\n'); }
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
function num(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}
function int(v) {
  const x = parseInt(String(v ?? ''), 10);
  return Number.isFinite(x) ? x : 0;
}
function fmt4(v) { return Number.isFinite(v) ? Number(v).toFixed(4) : 'n/a'; }
function safe(v, fb='n/a') { return (v == null || v === '') ? fb : String(v); }
function minFinite(...vals) {
  const xs = vals.flat().map(num).filter((x) => Number.isFinite(x));
  return xs.length ? Math.min(...xs) : null;
}
function betterDetail(a, b) {
  const sa = num(a && a.sum);
  const sb = num(b && b.sum);
  if (sa == null) return b || null;
  if (sb == null) return a || null;
  return sb < sa ? b : a;
}
function pickLine(label, text) {
  const rx = new RegExp(`^${label.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')} \\| (.+)$`, 'm');
  const m = String(text || '').match(rx);
  return m ? m[1].trim() : null;
}
function parseDetail(detail) {
  if (!detail) return null;
  const out = { detail };
  const labelMatch = detail.match(/^(.*?)\s+\|\s+/);
  if (labelMatch) out.market = labelMatch[1].trim();
  for (const part of detail.match(/\b(sum|yes|no|size|net|bal|phase)=([^\s]+)/g) || []) {
    const idx = part.indexOf('=');
    out[part.slice(0, idx)] = part.slice(idx + 1);
  }
  if (out.net && out.net.startsWith('$')) out.net = out.net.slice(1);
  return out;
}
function mergeState(prev, kv, microText) {
  const next = { ...(prev || {}) };
  const current = num(kv.best_current_sum);
  const breach = num(kv.best_breach_sum);
  const ever = num(kv.best_ever_sum);
  const label = kv.best_breach_label || kv.best_current_label || kv.best_ever_label || null;

  const bestNet = parseDetail(pickLine('BEST NET', microText));
  const bestRaw = parseDetail(pickLine('BEST RAW+', microText) || pickLine('BEST RAW', microText));
  const bestStrong = parseDetail(pickLine('BEST STRONG', microText));
  const bestDeep = parseDetail(pickLine('BEST DEEP', microText));
  const bestExtreme = parseDetail(pickLine('BEST EXTREME', microText));

  next.updated_at = new Date().toISOString();
  next.current = current != null ? current : num(next.current);
  next.best = minFinite(next.best, breach, ever, bestNet && bestNet.sum, bestRaw && bestRaw.sum, bestStrong && bestStrong.sum, bestDeep && bestDeep.sum, bestExtreme && bestExtreme.sum);
  next.ever = minFinite(next.ever, ever, next.best);
  next.market = label || next.market || (bestNet && bestNet.market) || (bestRaw && bestRaw.market) || null;
  next.active = int(kv.active_pairs || next.active);
  next.hits = int(kv.hit_count || next.hits);
  next.q = int(kv.quality_hit_count || next.q);
  next.reject = kv.raw_breach_last_reject_reason || next.reject || 'none';
  next.rejects = int(kv.raw_breach_reject_count || next.rejects);

  next.bestNet = betterDetail(next.bestNet, bestNet);
  next.bestRaw = betterDetail(next.bestRaw, bestRaw);
  next.bestStrong = betterDetail(next.bestStrong, bestStrong);
  next.bestDeep = betterDetail(next.bestDeep, bestDeep);
  next.bestExtreme = betterDetail(next.bestExtreme, bestExtreme);

  if (!next.market) {
    next.market = (next.bestNet && next.bestNet.market) || (next.bestRaw && next.bestRaw.market) || null;
  }
  return next;
}
function lineNet(state) {
  const d = state.bestNet;
  if (d && d.sum) {
    return `NET best=${safe(d.net)} yes/no=${safe(d.yes)} / ${safe(d.no)} sum=${safe(d.sum)} market=${safe(d.market)}`;
  }
  return `NET q=${int(state.q)} active=${int(state.active)} hits=${int(state.hits)} reject=${safe(state.reject, 'none')}`;
}
function lineRaw(state) {
  const d = state.bestRaw;
  if (d && d.sum) {
    return `RAW best=${safe(d.sum)} yes/no=${safe(d.yes)} / ${safe(d.no)} market=${safe(d.market)}`;
  }
  return null;
}
function build(state) {
  const lines = [
    `POLYYESNO ${os.hostname()}`,
    'scan useful',
    `YES/NO best=${fmt4(num(state.best))} current=${fmt4(num(state.current))} ever=${fmt4(num(state.ever))} market=${safe(state.market)}`,
    lineNet(state),
  ];
  const rawLine = lineRaw(state);
  if (rawLine) lines.push(rawLine);
  if (state.bestStrong && state.bestStrong.sum) {
    lines.push(`STRONG best=${safe(state.bestStrong.sum)} yes/no=${safe(state.bestStrong.yes)} / ${safe(state.bestStrong.no)} net=${safe(state.bestStrong.net)}`);
  }
  lines.push(`legacy q=${int(state.q)} hits=${int(state.hits)} rejects=${int(state.rejects)}:${safe(state.reject, 'none')}`);
  lines.push('');
  return lines.join('\n');
}

async function loop() {
  fs.mkdirSync(dataDir, { recursive: true });
  let state = readJson(STATE);
  while (true) {
    try {
      const kv = parseKv(readText(HEARTBEAT));
      const microText = readText(MICRO);
      state = mergeState(state, kv, microText);
      const text = build(state);
      const debug = [
        `ts=${state.updated_at || new Date().toISOString()}`,
        `report76=1`,
        `best=${fmt4(num(state.best))}`,
        `current=${fmt4(num(state.current))}`,
        `ever=${fmt4(num(state.ever))}`,
        `has_best_net=${state.bestNet && state.bestNet.sum ? 1 : 0}`,
        `has_best_raw=${state.bestRaw && state.bestRaw.sum ? 1 : 0}`,
        ''
      ].join('\n');
      writeAtomic(OUT1, text);
      writeAtomic(OUT2, text);
      writeAtomic(DEBUG, debug);
      writeJsonAtomic(STATE, state);
    } catch (err) {
      const msg = `POLYYESNO ${os.hostname()}\nscan useful\nYES/NO build_error\nNET ${String(err && err.message || err)}\n`;
      try {
        writeAtomic(OUT1, msg);
        writeAtomic(OUT2, msg);
      } catch {}
    }
    await new Promise((r) => setTimeout(r, LOOP_MS));
  }
}

loop().catch((err) => {
  console.error('[b76] fatal', err && err.stack || err);
  process.exit(1);
});
