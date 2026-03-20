const BASE = 'https://clob.polymarket.com';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, { timeoutMs = 3500, retries = 0 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i += 1) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: ac.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status} ${res.statusText} ${body}`.trim());
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (i < retries) await sleep(120);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function getBook(tokenId) {
  return fetchJson(`${BASE}/book?token_id=${encodeURIComponent(tokenId)}`, {
    timeoutMs: 3500,
    retries: 1,
  });
}

function toNum(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseLevel(level) {
  if (Array.isArray(level)) {
    return {
      price: toNum(level[0], null),
      size: toNum(level[1], null),
    };
  }
  if (level && typeof level === 'object') {
    return {
      price: toNum(level.price ?? level[0], null),
      size: toNum(level.size ?? level.quantity ?? level[1], null),
    };
  }
  return { price: null, size: null };
}

function bestLevel(side) {
  if (!Array.isArray(side) || !side.length) return { price: null, size: null };
  return parseLevel(side[0]);
}

function safeDiff(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a - b;
}

function balanceRatio(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return 0;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (hi <= 0) return 0;
  return lo / hi;
}

function isRailBook({ yesAsk, yesBid, noAsk, noBid }) {
  return Number.isFinite(yesAsk) && Number.isFinite(yesBid) && Number.isFinite(noAsk) && Number.isFinite(noBid)
    && yesAsk >= 0.95 && noAsk >= 0.95 && yesBid <= 0.05 && noBid <= 0.05;
}

function isNearLive(market, { maxStartMins = 20, maxMinsLeft = 70 } = {}) {
  const start = Number(market?.start_mins_hint);
  const left = Number(market?.mins_left_hint);
  const startOk = !Number.isFinite(start) || start <= maxStartMins;
  const leftOk = !Number.isFinite(left) || (left >= -5 && left <= maxMinsLeft);
  return startOk && leftOk;
}

function midpoint(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return (a + b) / 2;
}

function qualityTier({ grossEdge, spreadTotal, askBalance, minAskSize, hasTwoSidedBooks, railBook, entryViable }) {
  if (!hasTwoSidedBooks) return 'X_one_sided';
  if (railBook) return 'R_locked';
  if (grossEdge == null) return 'Z_no_asks';
  if (entryViable && grossEdge >= 0.010 && spreadTotal != null && spreadTotal <= 0.060 && askBalance >= 0.40 && minAskSize >= 5) return 'A';
  if (entryViable && grossEdge >= 0.003 && spreadTotal != null && spreadTotal <= 0.120) return 'B';
  if (entryViable) return 'C';
  return 'N';
}

function buildScore({ grossEdge, spreadTotal, askBalance, minAskSize, hasTwoSidedBooks, railBook, entryViable, nearLive }) {
  let score = 0;
  if (grossEdge != null) score += grossEdge * 10000;
  if (spreadTotal != null) score -= spreadTotal * 1500;
  score += Math.min(askBalance, 1) * 120;
  score += Math.min(minAskSize || 0, 50) * 2;
  if (nearLive) score += 40;
  if (!hasTwoSidedBooks) score -= 200;
  if (railBook) score -= 400;
  if (!entryViable) score -= 150;
  return Math.round(score * 100) / 100;
}

function summarizeRisk({ grossEdge, spreadTotal, hasTwoSidedBooks, minAskSize, railBook, nearLive }) {
  const flags = [];
  if (!nearLive) flags.push('not-near-live');
  if (!hasTwoSidedBooks) flags.push('one-sided-book');
  if (railBook) flags.push('rail-book');
  if (grossEdge != null && grossEdge <= 0) flags.push('no-raw-arb');
  if (spreadTotal != null && spreadTotal > 0.10) flags.push('wide-spread');
  if (Number.isFinite(minAskSize) && minAskSize < 5) flags.push('thin-top-size');
  flags.push('fees-not-netted');
  return flags;
}

function scoreSnapshot(market, yesBook, noBook) {
  const yesAsk = bestLevel(yesBook?.asks);
  const yesBid = bestLevel(yesBook?.bids);
  const noAsk = bestLevel(noBook?.asks);
  const noBid = bestLevel(noBook?.bids);

  const grossEdge = Number.isFinite(yesAsk.price) && Number.isFinite(noAsk.price)
    ? 1 - (yesAsk.price + noAsk.price)
    : null;
  const yesSpread = safeDiff(yesAsk.price, yesBid.price);
  const noSpread = safeDiff(noAsk.price, noBid.price);
  const spreadTotal = Number.isFinite(yesSpread) && Number.isFinite(noSpread)
    ? yesSpread + noSpread
    : null;
  const midYes = midpoint(yesAsk.price, yesBid.price);
  const midNo = midpoint(noAsk.price, noBid.price);
  const midEdge = Number.isFinite(midYes) && Number.isFinite(midNo) ? 1 - (midYes + midNo) : null;
  const minAskSize = Number.isFinite(yesAsk.size) && Number.isFinite(noAsk.size)
    ? Math.min(yesAsk.size, noAsk.size)
    : 0;
  const askBalance = balanceRatio(yesAsk.size, noAsk.size);
  const hasTwoSidedBooks = Number.isFinite(yesAsk.price) && Number.isFinite(yesBid.price) && Number.isFinite(noAsk.price) && Number.isFinite(noBid.price);
  const railBook = isRailBook({ yesAsk: yesAsk.price, yesBid: yesBid.price, noAsk: noAsk.price, noBid: noBid.price });
  const nearLive = isNearLive(market);
  const entryViable = Boolean(nearLive && hasTwoSidedBooks && !railBook && Number.isFinite(grossEdge) && grossEdge > 0 && Number.isFinite(spreadTotal) && spreadTotal <= 0.25);

  return {
    name: market.name,
    asset: market.asset || null,
    yes_token_id: market.yes_token_id,
    no_token_id: market.no_token_id,
    start_date: market.start_date || null,
    end_date: market.end_date || null,
    mins_left_hint: market.mins_left_hint ?? null,
    start_mins_hint: market.start_mins_hint ?? null,
    yes_ask: yesAsk.price,
    yes_ask_size: yesAsk.size,
    yes_bid: yesBid.price,
    yes_bid_size: yesBid.size,
    no_ask: noAsk.price,
    no_ask_size: noAsk.size,
    no_bid: noBid.price,
    no_bid_size: noBid.size,
    gross_edge: grossEdge,
    mid_edge: midEdge,
    spread_total: spreadTotal,
    ask_balance: askBalance,
    min_ask_size: minAskSize,
    has_two_sided_books: hasTwoSidedBooks,
    rail_book: railBook,
    near_live: nearLive,
    entry_viable: entryViable,
    quality_tier: qualityTier({ grossEdge, spreadTotal, askBalance, minAskSize, hasTwoSidedBooks, railBook, entryViable }),
    signal_score: buildScore({ grossEdge, spreadTotal, askBalance, minAskSize, hasTwoSidedBooks, railBook, entryViable, nearLive }),
    risk_flags: summarizeRisk({ grossEdge, spreadTotal, hasTwoSidedBooks, minAskSize, railBook, nearLive }),
    generated_at: new Date().toISOString(),
  };
}

async function scoreOneMarket(market) {
  try {
    const [yesBook, noBook] = await Promise.all([
      getBook(market.yes_token_id),
      getBook(market.no_token_id),
    ]);
    return scoreSnapshot(market, yesBook, noBook);
  } catch (error) {
    return {
      name: market.name,
      asset: market.asset || null,
      yes_token_id: market.yes_token_id,
      no_token_id: market.no_token_id,
      quality_tier: 'E',
      signal_score: -999,
      entry_viable: false,
      risk_flags: ['book-fetch-error', 'fees-not-netted'],
      error: String(error?.message || error || ''),
      generated_at: new Date().toISOString(),
    };
  }
}

async function scoreCrypto15mSignals(markets, { limit = 24, concurrency = 4 } = {}) {
  const filtered = Array.isArray(markets)
    ? markets.filter((market) => isNearLive(market, { maxStartMins: 20, maxMinsLeft: 70 }))
    : [];
  const items = filtered.slice(0, Math.max(1, limit));
  const out = [];
  const safeConcurrency = Math.max(1, Math.min(8, Number(concurrency) || 4));
  for (let i = 0; i < items.length; i += safeConcurrency) {
    const batch = items.slice(i, i + safeConcurrency);
    const scored = await Promise.all(batch.map((market) => scoreOneMarket(market)));
    out.push(...scored);
  }
  out.sort((a, b) => {
    const entryCmp = Number(Boolean(b.entry_viable)) - Number(Boolean(a.entry_viable));
    if (entryCmp !== 0) return entryCmp;
    const tierCmp = String(a.quality_tier || 'Z').localeCompare(String(b.quality_tier || 'Z'));
    if (tierCmp !== 0) return tierCmp;
    return (b.signal_score || 0) - (a.signal_score || 0);
  });
  return out;
}

module.exports = {
  scoreCrypto15mSignals,
};
