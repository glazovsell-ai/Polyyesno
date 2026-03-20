#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { DATA_FILE } = require(path.join(ROOT, 'src', 'config'));
try {
  const state = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const markets = Array.isArray(state.markets) ? state.markets : [];
  const list = markets.filter((m) => String(m.source || '') === 'crypto15m');
  console.log(`crypto15m_watchlist=${list.length}`);
  for (const m of list.slice(0, 20)) {
    console.log(`${m.name} | YES=${m.yesTokenId} | NO=${m.noTokenId}`);
  }
} catch (e) {
  console.error(e?.stack || e?.message || String(e));
  process.exit(1);
}
