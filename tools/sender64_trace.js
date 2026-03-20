#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const os = require('os');

const root = process.argv[2] || process.env.POLYYESNO_ROOT || '/root/polyyesno';
const dataDir = path.join(root, 'data');
const outFile = path.join(dataDir, 'crypto15m_sender64_trace.txt');
const targets = [
  'crypto15m_ws_heartbeat.txt',
  'crypto15m_ws_heartbeat_human.txt',
  'crypto15m_ws_microbreach_report.txt',
  'crypto15m_ws_microbreach_report_debug.txt',
  'tg_heartbeat_ms',
  'raw_breach_last_reject_reason',
  'quality_hit_count'
];

function run(cmd) {
  try { return cp.execSync(cmd, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 1024 * 1024 * 8 }); }
  catch (err) {
    const out = String(err.stdout || '') + String(err.stderr || '');
    return out || String(err.message || err);
  }
}
function safeList(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

fs.mkdirSync(dataDir, { recursive: true });
const lines = [];
lines.push(`POLYYESNO sender64 trace`);
lines.push(`host=${os.hostname()}`);
lines.push(`ts=${new Date().toISOString()}`);
lines.push(`project_root=${root}`);
lines.push('');
lines.push('[SYSTEMD polyyesno*]');
lines.push(run("systemctl list-unit-files 'polyyesno*' --no-pager --no-legend || true").trim());
lines.push('');
lines.push('[SYSTEMD status snippets]');
lines.push(run("for u in $(systemctl list-unit-files 'polyyesno*' --no-legend | awk '{print $1}'); do echo '--- ' $u; systemctl show -p Id,Description,FragmentPath,ExecStart,ActiveState,SubState $u; done || true").trim());
lines.push('');
lines.push('[SEARCH /root/polyyesno]');
for (const t of targets) {
  lines.push(`--- token: ${t}`);
  lines.push(run(`grep -RIn --exclude-dir=node_modules --exclude='*.log' --exclude='*.tgz' ${JSON.stringify(t)} ${JSON.stringify(root)} 2>/dev/null | head -n 80 || true`).trim());
}
lines.push('');
lines.push('[/etc/systemd/system references]');
for (const t of targets) {
  lines.push(`--- token: ${t}`);
  lines.push(run(`grep -RIn ${JSON.stringify(t)} /etc/systemd/system 2>/dev/null | head -n 80 || true`).trim());
}
lines.push('');
lines.push('[DATA files present]');
for (const f of safeList(dataDir).filter((x) => x.includes('crypto15m')).sort()) {
  try {
    const st = fs.statSync(path.join(dataDir, f));
    lines.push(`${f} size=${st.size} mtime=${new Date(st.mtimeMs).toISOString()}`);
  } catch {}
}
lines.push('');
fs.writeFileSync(outFile, lines.join('\n') + '\n', 'utf8');
console.log(`[b64] wrote ${outFile}`);
