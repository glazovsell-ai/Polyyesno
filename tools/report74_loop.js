#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const root = process.argv[2] || process.env.POLYYESNO_ROOT || '/root/polyyesno';
const dataDir = path.join(root, 'data');
const LOOP_MS = Number(process.env.REPORT74_LOOP_MS || 2000);
const HEARTBEAT = path.join(dataDir, 'crypto15m_ws_heartbeat.txt');
const MICRO = path.join(dataDir, 'crypto15m_ws_microbreach_report.txt');
const OUT1 = path.join(dataDir, 'crypto15m_ws_heartbeat_human.txt');
const OUT2 = path.join(dataDir, 'crypto15m_ws_microbreach_report_human.txt');
const DEBUG = path.join(dataDir, 'crypto15m_report74_debug.txt');

function readText(f) { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } }
function writeAtomic(f, text) {
  const tmp = `${f}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, f);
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
function num(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}
function int(v) {
  const x = parseInt(String(v ?? ''), 10);
  return Number.isFinite(x) ? x : 0;
}
function fmt4(v) { return Number.isFinite(v) ? Number(v).toFixed(4) : 'n/a'; }
function fmt2(v) { return Number.isFinite(v) ? Number(v).toFixed(2) : 'n/a'; }
function safe(v, fb='n/a') { return (v == null || v === '') ? fb : String(v); }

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
  return out;
}
function detailLine(prefix, d) {
  if (!d) return null;
  const p = parseDetail(d);
  if (!p) return null;
  if (prefix === 'NET') {
    return `NET best=${safe(p.net)} yes/no=${safe(p.yes)} / ${safe(p.no)} sum=${safe(p.sum)} size=${safe(p.size)} market=${safe(p.market)}`;
  }
  if (prefix === 'RAW') {
    return `YES/NO raw=${safe(p.yes)} / ${safe(p.no)} sum=${safe(p.sum)} size=${safe(p.size)} market=${safe(p.market)}`;
  }
  return `${prefix}=${safe(p.sum)} yes/no=${safe(p.yes)} / ${safe(p.no)} net=${safe(p.net)} size=${safe(p.size)} market=${safe(p.market)}`;
}

function build() {
  const kv = parseKv(readText(HEARTBEAT));
  const microText = readText(MICRO);
  const bestNet = pickLine('BEST NET', microText);
  const bestRaw = pickLine('BEST RAW+', microText) || pickLine('BEST RAW', microText);
  const bestDeep = pickLine('BEST DEEP', microText);
  const bestExtreme = pickLine('BEST EXTREME', microText);

  const current = num(kv.best_current_sum);
  const breach = num(kv.best_breach_sum);
  const ever = num(kv.best_ever_sum);
  const market = safe(kv.best_current_label);
  const q = int(kv.quality_hit_count);
  const rejects = int(kv.raw_breach_reject_count);
  const reject = safe(kv.raw_breach_last_reject_reason, 'none');
  const active = int(kv.active_pairs);
  const hits = int(kv.hit_count);

  const lines = [
    `POLYYESNO ${os.hostname()}`,
    'scan useful',
    detailLine('RAW', bestRaw) || `YES/NO best=${fmt4(breach)} current=${fmt4(current)} ever=${fmt4(ever)} market=${market}`,
    detailLine('NET', bestNet) || `NET q=${q} active=${active} hits=${hits} reject=${reject}`,
  ];
  const deepLine = detailLine('DEEP', bestDeep);
  const extremeLine = detailLine('EXTREME', bestExtreme);
  if (deepLine) lines.push(deepLine);
  if (extremeLine) lines.push(extremeLine);
  lines.push(`legacy best=${fmt4(breach)} current=${fmt4(current)} ever=${fmt4(ever)} rejects=${rejects}:${reject}`);
  lines.push('');

  const debug = [
    `ts=${new Date().toISOString()}`,
    `report74=1`,
    `best_current_sum=${fmt4(current)}`,
    `best_breach_sum=${fmt4(breach)}`,
    `best_ever_sum=${fmt4(ever)}`,
    `has_best_net=${bestNet ? 1 : 0}`,
    `has_best_raw=${bestRaw ? 1 : 0}`,
    ''
  ].join('\n');

  return { text: lines.join('\n'), debug };
}

async function loop() {
  fs.mkdirSync(dataDir, { recursive: true });
  while (true) {
    try {
      const { text, debug } = build();
      writeAtomic(OUT1, text);
      writeAtomic(OUT2, text);
      writeAtomic(DEBUG, debug);
    } catch (err) {
      const msg = `POLYYESNO ${os.hostname()}\nscan useful\nYES/NO build_error\nNET ${String(err && err.message || err)}\n`;
      try {
        writeAtomic(OUT1, msg);
        writeAtomic(OUT2, msg);
      } catch {}
    }
    await new Promise(r => setTimeout(r, LOOP_MS));
  }
}

loop().catch((err) => {
  console.error('[b74] fatal', err && err.stack || err);
  process.exit(1);
});
