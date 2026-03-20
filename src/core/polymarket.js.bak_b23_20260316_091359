const BASE = "https://clob.polymarket.com";
const { discoverCrypto15mWatchlist } = require('./crypto15mDiscovery');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJson(url, { timeoutMs = 5000, retries = 0 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(new Error("timeout")), timeoutMs);
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: ac.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status} ${res.statusText} ${body}`.trim());
      }
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (i < retries) await sleep(150);
    } finally {
      clearTimeout(t);
    }
  }
  throw lastErr;
}

async function getOrderBook(tokenId) {
  const url = `${BASE}/book?token_id=${encodeURIComponent(tokenId)}`;
  return fetchJson(url, { timeoutMs: 5000, retries: 1 });
}

async function getFeeRateBps(tokenId) {
  const url = `${BASE}/fee-rate?token_id=${encodeURIComponent(tokenId)}`;
  const j = await fetchJson(url, { timeoutMs: 5000, retries: 1 });
  const bps = Number(j?.fee_rate_bps ?? j?.base_fee ?? j?.feeRateBps);
  return Number.isFinite(bps) ? bps : 0;
}

async function getTopCrypto15mMarkets({ limit = 72 } = {}) {
  return discoverCrypto15mWatchlist({ limit, includeDiagnostics: false });
}

async function getTopBinaryMarkets(opts = {}) {
  return getTopCrypto15mMarkets(opts);
}

module.exports = {
  getOrderBook,
  getFeeRateBps,
  getTopBinaryMarkets,
  getTopCrypto15mMarkets,
};
