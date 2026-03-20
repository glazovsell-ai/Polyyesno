function num(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

function bestAsk(book) {
  const a = Array.isArray(book?.asks) ? book.asks[0] : null;
  if (!a) return null;
  const price = num(a.price);
  const size = num(a.size);
  if (price == null || size == null) return null;
  return { price, size };
}

// feeRateBps -> 0.25 (for crypto) is 2500 bps
function effectiveFeeRateFraction(price, feeRateBps, exponent) {
  const feeRate = (Number(feeRateBps) || 0) / 10000;
  if (!Number.isFinite(price) || price <= 0 || price >= 1) return 0;
  const exp = Number.isFinite(exponent) ? exponent : 2;
  const core = price * (1 - price);
  return feeRate * Math.pow(core, exp);
}

async function scanMarket({ api, feeCache, market, settings, nowMs }) {
  const yesId = market.yes_token_id;
  const noId = market.no_token_id;
  const exp = market.fee_exponent ?? settings.feeExponentDefault ?? 2;

  const [yesBook, noBook] = await Promise.all([
    api.getOrderBook(yesId),
    api.getOrderBook(noId),
  ]);

  const yesAsk = bestAsk(yesBook);
  const noAsk = bestAsk(noBook);
  if (!yesAsk || !noAsk) {
    return {
      ok: false,
      reason: "no asks",
      marketName: market.name,
      ts: nowMs,
    };
  }

  // fee rate cache (5 min)
  const ttlMs = 5 * 60 * 1000;
  async function feeBpsCached(tokenId) {
    const cur = feeCache.get(tokenId);
    if (cur && nowMs - cur.ts < ttlMs) return cur.bps;
    const bps = await api.getFeeRateBps(tokenId);
    feeCache.set(tokenId, { bps, ts: nowMs });
    return bps;
  }

  const [yesFeeBps, noFeeBps] = await Promise.all([
    feeBpsCached(yesId),
    feeBpsCached(noId),
  ]);

  const pY = yesAsk.price;
  const pN = noAsk.price;
  const sum = pY + pN;

  // profit per 1 share of YES + 1 share of NO (payout = 1 USDC at resolution)
  const gross = 1 - sum;

  const feeFracY = effectiveFeeRateFraction(pY, yesFeeBps, exp);
  const feeFracN = effectiveFeeRateFraction(pN, noFeeBps, exp);
  const feeY = pY * feeFracY;
  const feeN = pN * feeFracN;

  const slippageBuffer = Number(settings.slippageBuffer) || 0;
  const feeBuffer = Number(settings.feeBuffer) || 0;
  const net = gross - feeY - feeN - slippageBuffer - feeBuffer;

  const minSize = Math.min(yesAsk.size, noAsk.size);
  const ok = net >= (Number(settings.minEdge) || 0);

  return {
    ok: true,
    pass: ok,
    ts: nowMs,
    marketName: market.name,
    yes: { token_id: yesId, ask: yesAsk.price, size: yesAsk.size, fee_bps: yesFeeBps },
    no: { token_id: noId, ask: noAsk.price, size: noAsk.size, fee_bps: noFeeBps },
    feeExponent: exp,
    sumAsk: sum,
    grossEdge: gross,
    feeUsdc: feeY + feeN,
    buffersUsdc: slippageBuffer + feeBuffer,
    netEdge: net,
    minSize,
  };
}

module.exports = {
  scanMarket,
  effectiveFeeRateFraction,
};
