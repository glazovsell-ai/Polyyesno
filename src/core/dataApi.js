const BASE = "https://data-api.polymarket.com";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJson(url, { timeoutMs = 8000, retries = 0 } = {}) {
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
      if (i < retries) await sleep(200);
    } finally {
      clearTimeout(t);
    }
  }
  throw lastErr;
}

function isAddr(a) {
  return /^0x[a-fA-F0-9]{40}$/.test(String(a || "").trim());
}

async function getValue(user) {
  if (!isAddr(user)) throw new Error("invalid user address");
  const url = `${BASE}/value?user=${encodeURIComponent(user)}`;
  const j = await fetchJson(url, { retries: 1 });
  // API returns an array even for 1 user
  const row = Array.isArray(j) ? j[0] : j;
  const v = Number(row?.value);
  return Number.isFinite(v) ? v : 0;
}

async function getPositions(user, { limit = 200, offset = 0, sizeThreshold = 1 } = {}) {
  if (!isAddr(user)) throw new Error("invalid user address");
  const qs = new URLSearchParams();
  qs.set("user", user);
  qs.set("limit", String(Math.max(1, Math.min(500, Number(limit) || 200))));
  qs.set("offset", String(Math.max(0, Number(offset) || 0)));
  qs.set("sizeThreshold", String(Math.max(0, Number(sizeThreshold) || 1)));
  const url = `${BASE}/positions?${qs.toString()}`;
  const j = await fetchJson(url, { retries: 1 });
  return Array.isArray(j) ? j : [];
}

module.exports = {
  getValue,
  getPositions,
};
