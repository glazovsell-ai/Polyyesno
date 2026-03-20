#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { DATA_FILE } = require(path.join(ROOT, 'src', 'config'));
const { scoreCrypto15mSignals } = require(path.join(ROOT, 'src', 'core', 'crypto15mSignalScore'));

function readJson(file, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function normalizeMarkets(state) {
  const markets = Array.isArray(state?.markets) ? state.markets : [];
  return markets
    .filter((m) => String(m?.source || '') === 'crypto15m' && m?.enabled !== false)
    .map((m) => ({
      name: m.name,
      asset: m.asset || null,
      yes_token_id: String(m.yesTokenId || m.yes_token_id || ''),
      no_token_id: String(m.noTokenId || m.no_token_id || ''),
    }))
    .filter((m) => m.name && m.yes_token_id && m.no_token_id);
}

function fmt(n, digits = 4) {
  return Number.isFinite(Number(n)) ? Number(n).toFixed(digits) : '';
}

async function main() {
  const state = readJson(DATA_FILE, {});
  const markets = normalizeMarkets(state);
  if (!markets.length) {
    console.log('no crypto15m markets in state');
    process.exit(0);
  }

  const scored = await scoreCrypto15mSignals(markets, { limit: 24, concurrency: 4 });
  for (const item of scored) {
    console.log(`${item.quality_tier || ''} | ${fmt(item.signal_score, 2)} | gross=${fmt(item.gross_edge)} | spread=${fmt(item.spread_total)} | ${item.name}`);
  }
}

main().catch((e) => {
  console.error(e?.stack || e?.message || String(e));
  process.exit(1);
});
