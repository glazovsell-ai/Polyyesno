#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = process.env.POLYYESNO_ROOT || path.resolve(__dirname, '..');
const DATA_DIR = process.env.POLYYESNO_DATA_DIR || path.join(PROJECT_ROOT, 'data');
const explicit = process.env.MICROBREACH_WATCHLIST_FILE || '';

const files = [
  explicit,
  path.join(DATA_DIR, 'crypto15m_watchlist.json'),
  path.join(DATA_DIR, 'crypto15m_watchlist.latest.json'),
  path.join(DATA_DIR, 'crypto15m_watchlist_current.json'),
  path.join(DATA_DIR, 'crypto15m_watchlist_state.json'),
  path.join(DATA_DIR, 'watchlist.json'),
].filter(Boolean);

const unique = [...new Set(files)].filter((file) => {
  try { return fs.statSync(file).isFile(); } catch (_) { return false; }
});

function parseTs(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d{10,16}$/.test(value)) return Number(value);
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function pickFirst(obj, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] != null && obj[key] !== '') return obj[key];
  }
  return null;
}

function norm(x) {
  return x == null ? null : String(x).trim() || null;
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

function tryLoad(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const parsed = JSON.parse(raw);
  const arrays = deepCollectArrays(parsed);
  const out = [];
  const byMarket = new Map();

  for (const arr of arrays) {
    for (let i = 0; i < arr.length; i += 1) {
      const row = arr[i];
      if (!row || typeof row !== 'object') continue;
      let yes = norm(pickFirst(row, ['yesAssetId','yes_asset_id','yesTokenId','yes_token_id','yesClobTokenId']));
      let no = norm(pickFirst(row, ['noAssetId','no_asset_id','noTokenId','no_token_id','noClobTokenId']));
      if ((!yes || !no) && Array.isArray(row.clobTokenIds) && row.clobTokenIds.length >= 2) {
        yes = yes || norm(row.clobTokenIds[0]);
        no = no || norm(row.clobTokenIds[1]);
      }
      if (yes && no) {
        out.push({
          pairKey: norm(pickFirst(row, ['pairKey','conditionId','condition_id','market','marketId','slug']) || `${yes}:${no}`),
          label: String(pickFirst(row, ['question','title','slug']) || `pair_${i+1}`),
          yesAssetId: yes,
          noAssetId: no,
          startMs: parseTs(pickFirst(row, ['startTime','start_time','startDate','start_date','windowStart'])),
          endMs: parseTs(pickFirst(row, ['endTime','end_time','endDate','end_date','windowEnd','closeTime'])),
          kind: 'direct',
        });
      }

      const outcome = String(pickFirst(row, ['outcome','side','position','name']) || '').trim().toLowerCase();
      const tokenId = norm(pickFirst(row, ['asset_id','assetId','token_id','tokenId','clobTokenId']));
      const marketId = norm(pickFirst(row, ['market','marketId','conditionId','condition_id','slug','question']));
      if (marketId && tokenId && (outcome === 'yes' || outcome === 'no')) {
        const slot = byMarket.get(marketId) || {
          pairKey: marketId,
          label: String(pickFirst(row, ['question','title','slug']) || marketId),
          startMs: parseTs(pickFirst(row, ['startTime','start_time','startDate','start_date','windowStart'])),
          endMs: parseTs(pickFirst(row, ['endTime','end_time','endDate','end_date','windowEnd','closeTime'])),
          kind: 'outcome_rows',
        };
        if (outcome === 'yes') slot.yesAssetId = tokenId;
        if (outcome === 'no') slot.noAssetId = tokenId;
        byMarket.set(marketId, slot);
      }
    }
  }

  for (const value of byMarket.values()) {
    if (value.yesAssetId && value.noAssetId) out.push(value);
  }

  const uniq = new Map();
  for (const row of out) {
    const key = row.pairKey || `${row.yesAssetId}:${row.noAssetId}`;
    if (!uniq.has(key)) uniq.set(key, row);
  }
  return [...uniq.values()];
}

if (!unique.length) {
  console.error(`watchlist not found under ${DATA_DIR}`);
  process.exit(1);
}

for (const file of unique) {
  try {
    const pairs = tryLoad(file);
    console.log(`FILE ${file}`);
    console.log(`PAIRS ${pairs.length}`);
    for (const row of pairs.slice(0, 12)) {
      console.log(JSON.stringify(row));
    }
    console.log('');
  } catch (err) {
    console.error(`FILE ${file}`);
    console.error(`ERROR ${String(err && err.message || err)}`);
    console.error('');
  }
}
