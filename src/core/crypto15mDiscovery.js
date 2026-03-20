const BASE = 'https://clob.polymarket.com';
const GAMMA = 'https://gamma-api.polymarket.com';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, { timeoutMs = 5000, retries = 0 } = {}) {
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
      if (i < retries) await sleep(150);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

function toNum(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseClobTokenIds(raw) {
  return parseJsonArray(raw).map((v) => String(v));
}

function parseOutcomes(raw) {
  return parseJsonArray(raw).map((v) => String(v || '').trim().toLowerCase());
}

function compactText(...parts) {
  return parts
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' | ')
    .replace(/\s+/g, ' ')
    .trim();
}

function marketText(market) {
  return compactText(
    market?.question,
    market?.title,
    market?.slug,
    market?.event_title,
    market?.event_slug,
    market?.description,
    market?.subtitle,
    market?.ticker,
    market?.groupItemTitle,
  );
}

function detectCryptoAsset(text) {
  const normalized = String(text || '').toLowerCase();
  if (normalized.includes('bitcoin') || /\bbtc\b/.test(normalized)) return 'BTC';
  if (normalized.includes('ethereum') || /\beth\b/.test(normalized)) return 'ETH';
  return null;
}

function parseShortCryptoSlug(slugLike) {
  const normalized = String(slugLike || '').toLowerCase().trim();
  const match = /\b(btc|eth)-up(?:-?or-?)?down-15m-(\d{10})\b/.exec(normalized);
  if (!match) return null;
  const ts = Number(match[2]);
  if (!Number.isFinite(ts)) return null;
  const startMs = ts * 1000;
  return {
    asset: match[1] === 'btc' ? 'BTC' : 'ETH',
    ts,
    startMs,
    endMs: startMs + 15 * 60 * 1000,
  };
}

function resolveShortCryptoWindowMeta(market) {
  const slugInfo =
    parseShortCryptoSlug(market?.slug) ||
    parseShortCryptoSlug(market?.event_slug) ||
    parseShortCryptoSlug(market?.question) ||
    parseShortCryptoSlug(market?.title);

  if (slugInfo) {
    const startMins = (slugInfo.startMs - Date.now()) / 60000;
    const endMins = (slugInfo.endMs - Date.now()) / 60000;
    return {
      matched: true,
      asset: slugInfo.asset,
      startMins,
      endMins,
      windowMins: 15,
      startIso: new Date(slugInfo.startMs).toISOString(),
      endIso: new Date(slugInfo.endMs).toISOString(),
      via: 'slug',
    };
  }

  const text = marketText(market);
  const asset = detectCryptoAsset(text);
  if (!asset) return { matched: false };
  if (!looksLikePriceBinary(text) && !hasUpDownOutcomes(market)) return { matched: false };

  const windowMins = durationMinutes(market);
  const startMins = minutesUntil(market?.startDate ?? market?.start_date);
  const endMins = minutesUntil(market?.endDate ?? market?.end_date);
  return {
    matched: true,
    asset,
    startMins,
    endMins,
    windowMins,
    via: 'metadata',
  };
}

function looksLikePriceBinary(text) {
  const normalized = String(text || '').toLowerCase();
  return [
    'greater than',
    'less than',
    'above',
    'below',
    'higher than',
    'lower than',
    'up or down',
    'up-or-down',
    'price action',
    'price movement',
    'finish up',
    'finish down',
    'end up',
    'end down',
    'will btc be up or down',
    'will eth be up or down',
  ].some((token) => normalized.includes(token)) || /\bup\s*\/\s*down\b/.test(normalized) || normalized.includes('updown');
}

function hasUpDownOutcomes(market) {
  const outcomes = parseOutcomes(market?.outcomes);
  return outcomes.length === 2 && outcomes.includes('up') && outcomes.includes('down');
}

function minutesUntil(dateLike) {
  if (!dateLike) return null;
  const ts = Date.parse(dateLike);
  if (!Number.isFinite(ts)) return null;
  return (ts - Date.now()) / 60000;
}

function durationMinutes(market) {
  const startTs = Date.parse(market?.startDate ?? market?.start_date ?? '');
  const endTs = Date.parse(market?.endDate ?? market?.end_date ?? '');
  if (!Number.isFinite(startTs) || !Number.isFinite(endTs)) return null;
  return (endTs - startTs) / 60000;
}

function isShortCryptoWindow(market) {
  const meta = resolveShortCryptoWindowMeta(market);
  if (!meta?.matched) return false;

  if (meta.startMins != null) {
    if (meta.startMins < -30) return false;
    if (meta.startMins > 240) return false;
  }

  if (meta.endMins != null) {
    if (meta.endMins < -15) return false;
    if (meta.endMins > 255) return false;
  }

  if (meta.windowMins != null) {
    return meta.windowMins >= 5 && meta.windowMins <= 25;
  }

  return true;
}

function bestDisplayName(market) {
  return compactText(market?.question, market?.title, market?.slug, market?.event_title).slice(0, 180);
}

function normalizeMarket(market, idx = 0) {
  const name = bestDisplayName(market);
  if (!name) return { ok: false, reason: 'no_title' };
  if (market?.enableOrderBook === false) return { ok: false, reason: 'disabled_ob', name };
  if (!isShortCryptoWindow(market)) return { ok: false, reason: 'not_short_crypto', name };

  const tokens = parseClobTokenIds(market?.clobTokenIds);
  if (!Array.isArray(tokens) || tokens.length !== 2 || !tokens[0] || !tokens[1]) {
    return { ok: false, reason: 'bad_clob_ids', name };
  }

  const text = marketText(market);
  const shortMeta = resolveShortCryptoWindowMeta(market);
  const asset = shortMeta?.asset || detectCryptoAsset(text) || 'CRYPTO';
  const liquidity = toNum(market?.liquidityClob ?? market?.liquidity, 0);
  const volume = toNum(market?.volume24hr ?? market?.volume24h ?? market?.volume, 0);
  const minsLeftRaw = shortMeta?.endMins ?? minutesUntil(market?.endDate ?? market?.end_date);
  const minsLeft = minsLeftRaw == null ? null : Math.max(0, minsLeftRaw);
  const startMinsRaw = shortMeta?.startMins ?? minutesUntil(market?.startDate ?? market?.start_date);
  const startMins = startMinsRaw == null ? null : Math.max(0, startMinsRaw);
  const windowMins = shortMeta?.windowMins ?? durationMinutes(market);
  const startBoost = startMins == null ? 0 : Math.max(0, 90 - startMins) * 80;
  const urgencyBoost = minsLeft == null ? 0 : Math.max(0, 45 - minsLeft) * 200;

  return {
    ok: true,
    market: {
      name,
      yes_token_id: tokens[0],
      no_token_id: tokens[1],
      enabled: true,
      source: 'crypto15m',
      strategy: 'crypto15m',
      auto_rank: idx + 1,
      fee_exponent: null,
      liquidity_clob: liquidity,
      volume_hint: volume,
      priority_hint: liquidity + volume * 0.08 + urgencyBoost + startBoost,
      gamma_id: market?.id ?? null,
      category: market?.category ?? market?.event_category ?? null,
      asset,
      end_date: shortMeta?.endIso ?? market?.endDate ?? market?.end_date ?? null,
      start_date: shortMeta?.startIso ?? market?.startDate ?? market?.start_date ?? null,
      window_mins_hint: windowMins,
      mins_left_hint: minsLeft,
      start_mins_hint: startMins,
      enable_order_book: market?.enableOrderBook !== false,
      fees_enabled: market?.feesEnabled === true,
      event_title: market?.event_title ?? null,
      event_slug: market?.event_slug ?? null,
      slug: market?.slug ?? null,
    },
  };
}

function countLevels(side) {
  return Array.isArray(side) ? side.length : 0;
}

function hasAnyDepth(book) {
  return countLevels(book?.asks) + countLevels(book?.bids) > 0;
}

async function getBook(tokenId) {
  return fetchJson(`${BASE}/book?token_id=${encodeURIComponent(tokenId)}`, {
    timeoutMs: 2500,
    retries: 0,
  });
}

function classifyBookError(error) {
  const message = String(error?.message || error || '').toLowerCase();
  if (message.includes('http 404')) return 'http_404';
  if (message.includes('timeout')) return 'timeout';
  return 'book_error';
}

async function validateMarketBooks(market) {
  try {
    const [yesBook, noBook] = await Promise.all([
      getBook(market.yes_token_id),
      getBook(market.no_token_id),
    ]);

    const yesAskCount = countLevels(yesBook?.asks);
    const yesBidCount = countLevels(yesBook?.bids);
    const noAskCount = countLevels(noBook?.asks);
    const noBidCount = countLevels(noBook?.bids);

    if (!hasAnyDepth(yesBook)) {
      return { ok: false, reason: 'empty_yes_book', yesAskCount, yesBidCount, noAskCount, noBidCount };
    }
    if (!hasAnyDepth(noBook)) {
      return { ok: false, reason: 'empty_no_book', yesAskCount, yesBidCount, noAskCount, noBidCount };
    }

    return { ok: true, yesAskCount, yesBidCount, noAskCount, noBidCount };
  } catch (error) {
    return { ok: false, reason: classifyBookError(error), detail: String(error?.message || error || '') };
  }
}

async function queryGammaMarkets(url) {
  try {
    const data = await fetchJson(url, { timeoutMs: 9000, retries: 2 });
    return Array.isArray(data) ? data : (data?.markets ?? []);
  } catch {
    return [];
  }
}

async function queryGammaEvents(url) {
  try {
    const data = await fetchJson(url, { timeoutMs: 9000, retries: 2 });
    return Array.isArray(data) ? data : (data?.events ?? []);
  } catch {
    return [];
  }
}

async function queryBySlug(slug, kind = 'markets') {
  const url = `${GAMMA}/${kind}?slug=${encodeURIComponent(slug)}`;
  try {
    const data = await fetchJson(url, { timeoutMs: 7000, retries: 1 });
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.markets)) return data.markets;
    if (Array.isArray(data?.events)) return data.events;
    return [];
  } catch {
    return [];
  }
}

function eventMarkets(event) {
  const markets = Array.isArray(event?.markets) ? event.markets : [];
  return markets.map((market) => ({
    ...market,
    event_title: event?.title ?? null,
    event_slug: event?.slug ?? null,
    event_category: event?.category ?? null,
    startDate: market?.startDate ?? market?.start_date ?? event?.startDate ?? event?.start_date ?? null,
    endDate: market?.endDate ?? market?.end_date ?? event?.endDate ?? event?.end_date ?? null,
    enableOrderBook: market?.enableOrderBook ?? event?.enableOrderBook,
  }));
}

function pushReject(rejects, entry, maxSamples) {
  if (rejects.length >= maxSamples) return;
  rejects.push(entry);
}

function bump(stats, key, value = 1) {
  stats[key] = (stats[key] || 0) + value;
}

function pushUnique(raw, seen, market) {
  const key = String(market?.id ?? '') || `${market?.slug ?? market?.question ?? market?.title ?? ''}|${market?.clobTokenIds ?? ''}`;
  if (!key || seen.has(key)) return false;
  seen.add(key);
  raw.push(market);
  return true;
}

function buildEventUrls() {
  const pages = [0, 100, 200, 300, 400, 500];
  const urls = [];
  for (const offset of pages) {
    urls.push(`${GAMMA}/events?active=true&closed=false&limit=100&offset=${offset}&order=start_date&ascending=true`);
  }
  for (const offset of pages) {
    urls.push(`${GAMMA}/events?active=true&closed=false&limit=100&offset=${offset}&order=end_date&ascending=true`);
  }
  for (const offset of [0, 100, 200]) {
    urls.push(`${GAMMA}/events?active=true&closed=false&limit=100&offset=${offset}&order=volume_24hr&ascending=false`);
  }
  return urls;
}

function buildSlugPlans() {
  const intervalSec = 15 * 60;
  const nowSec = Math.floor(Date.now() / 1000);
  const base = Math.floor(nowSec / intervalSec) * intervalSec;
  const offsets = [];
  for (let i = -4; i <= 12; i += 1) offsets.push(i);
  const plans = [];
  for (const asset of ['btc', 'eth']) {
    for (const off of offsets) {
      const ts = base + off * intervalSec;
      plans.push({ asset, slug: `${asset}-updown-15m-${ts}`, ts });
      plans.push({ asset, slug: `${asset}-up-or-down-15m-${ts}`, ts });
    }
  }
  return plans;
}

function buildSearchPlans() {
  return [
    { q: 'btc 15m up down', pages: [1] },
    { q: 'eth 15m up down', pages: [1] },
    { q: 'btc updown 15m', pages: [1] },
    { q: 'eth updown 15m', pages: [1] },
  ];
}

async function queryPublicSearch(q, page) {
  const url = `${GAMMA}/public-search?q=${encodeURIComponent(q)}&page=${page}&limit_per_type=15&search_tags=false&search_profiles=false&optimized=true&cache=true`;
  try {
    return await fetchJson(url, { timeoutMs: 9000, retries: 1 });
  } catch {
    return null;
  }
}

async function fetchEventById(id) {
  try {
    return await fetchJson(`${GAMMA}/events/${encodeURIComponent(id)}`, { timeoutMs: 9000, retries: 1 });
  } catch {
    return null;
  }
}

function buildMarketFallbackUrls() {
  return [
    `${GAMMA}/markets?active=true&closed=false&limit=1000&order=endDate&ascending=true`,
    `${GAMMA}/markets?active=true&closed=false&limit=1000&order=startDate&ascending=true`,
    `${GAMMA}/markets?active=true&closed=false&limit=1000&order=liquidityClob&ascending=false`,
  ];
}

async function discoverCrypto15mWatchlist({
  limit = 72,
  includeDiagnostics = false,
  maxRejectSamples = 32,
} = {}) {
  const safeLimit = Math.max(12, Math.min(144, Number(limit) || 72));
  const stats = {
    gamma_slug_queries: 0,
    gamma_slug_hits: 0,
    gamma_search_queries: 0,
    gamma_search_event_hits: 0,
    gamma_search_event_fetches: 0,
    gamma_search_market_rows: 0,
    gamma_event_batches: 0,
    gamma_event_rows: 0,
    gamma_event_market_rows: 0,
    gamma_market_fallback_batches: 0,
    gamma_market_fallback_rows: 0,
    gamma_raw: 0,
    gamma_unique: 0,
    normalized_ok: 0,
    inspected: 0,
    accepted: 0,
  };
  const rejects = [];
  const seen = new Set();
  const raw = [];

  const slugPlans = buildSlugPlans();
  for (const plan of slugPlans) {
    for (const kind of ['markets', 'events']) {
      const rows = await queryBySlug(plan.slug, kind);
      stats.gamma_slug_queries += 1;
      if (!rows.length) continue;
      stats.gamma_slug_hits += rows.length;
      if (kind === 'events') {
        for (const event of rows) {
          const markets = eventMarkets(event);
          for (const market of markets) pushUnique(raw, seen, market);
        }
      } else {
        for (const market of rows) pushUnique(raw, seen, market);
      }
    }
  }

  if (raw.length < safeLimit) {
    const searchPlans = buildSearchPlans();
    const eventSearchSeen = new Set();
    for (const plan of searchPlans) {
      for (const page of plan.pages) {
        const payload = await queryPublicSearch(plan.q, page);
        stats.gamma_search_queries += 1;
        const events = Array.isArray(payload?.events) ? payload.events : [];
        stats.gamma_search_event_hits += events.length;
        for (const event of events) {
          const id = String(event?.id ?? '').trim();
          if (!id || eventSearchSeen.has(id)) continue;
          eventSearchSeen.add(id);
          stats.gamma_search_event_fetches += 1;
          const fullEvent = await fetchEventById(id);
          if (!fullEvent) continue;
          const markets = eventMarkets(fullEvent);
          stats.gamma_search_market_rows += markets.length;
          for (const market of markets) pushUnique(raw, seen, market);
        }
      }
    }
  }

  if (raw.length < safeLimit) {
    const eventUrls = buildEventUrls();
    for (const url of eventUrls) {
      const events = await queryGammaEvents(url);
      stats.gamma_event_batches += 1;
      stats.gamma_event_rows += events.length;
      let flattenedCount = 0;
      for (const event of events) {
        const markets = eventMarkets(event);
        flattenedCount += markets.length;
        for (const market of markets) pushUnique(raw, seen, market);
      }
      stats.gamma_event_market_rows += flattenedCount;
    }
  }

  if (raw.length < safeLimit) {
    const fallbackUrls = buildMarketFallbackUrls();
    const batches = await Promise.all(fallbackUrls.map((url) => queryGammaMarkets(url)));
    stats.gamma_market_fallback_batches = batches.length;
    stats.gamma_market_fallback_rows = batches.reduce((sum, batch) => sum + batch.length, 0);
    for (const batch of batches) {
      for (const market of batch) pushUnique(raw, seen, market);
    }
  }

  stats.gamma_raw = raw.length;
  stats.gamma_unique = raw.length;

  const normalized = [];
  for (let i = 0; i < raw.length; i += 1) {
    const result = normalizeMarket(raw[i], i);
    if (!result.ok) {
      bump(stats, `reject_${result.reason}`);
      pushReject(rejects, {
        stage: 'normalize',
        reason: result.reason,
        name: result.name || bestDisplayName(raw[i]),
        gamma_id: raw[i]?.id ?? null,
      }, maxRejectSamples);
      continue;
    }
    normalized.push(result.market);
  }
  stats.normalized_ok = normalized.length;

  normalized.sort((a, b) => {
    const aStart = Number.isFinite(a.start_mins_hint) ? a.start_mins_hint : Number.MAX_SAFE_INTEGER;
    const bStart = Number.isFinite(b.start_mins_hint) ? b.start_mins_hint : Number.MAX_SAFE_INTEGER;
    if (aStart !== bStart) return aStart - bStart;
    const aEnd = Number.isFinite(a.mins_left_hint) ? a.mins_left_hint : Number.MAX_SAFE_INTEGER;
    const bEnd = Number.isFinite(b.mins_left_hint) ? b.mins_left_hint : Number.MAX_SAFE_INTEGER;
    if (aEnd !== bEnd) return aEnd - bEnd;
    return (b.priority_hint || 0) - (a.priority_hint || 0);
  });

  const accepted = [];
  const selectedByName = new Set();
  const inspectCap = Math.min(normalized.length, Math.max(safeLimit * 6, 144));
  const candidates = normalized.slice(0, inspectCap);
  const batchSize = 6;

  for (let i = 0; i < candidates.length && accepted.length < safeLimit; i += batchSize) {
    const batch = candidates.slice(i, i + batchSize);
    const checks = await Promise.all(batch.map((market) => validateMarketBooks(market)));
    stats.inspected += batch.length;

    for (let j = 0; j < batch.length && accepted.length < safeLimit; j += 1) {
      const market = batch[j];
      const check = checks[j] || { ok: false, reason: 'unknown' };
      const dedupeKey = `${market.name}|${market.yes_token_id}|${market.no_token_id}`;

      if (selectedByName.has(dedupeKey)) {
        bump(stats, 'reject_duplicate_market');
        pushReject(rejects, {
          stage: 'select',
          reason: 'duplicate_market',
          name: market.name,
          gamma_id: market.gamma_id,
        }, maxRejectSamples);
        continue;
      }

      if (!check.ok) {
        bump(stats, `reject_${check.reason || 'book_invalid'}`);
        pushReject(rejects, {
          stage: 'validate',
          reason: check.reason || 'book_invalid',
          detail: check.detail || null,
          name: market.name,
          gamma_id: market.gamma_id,
          yes_token_id: market.yes_token_id,
          no_token_id: market.no_token_id,
        }, maxRejectSamples);
        continue;
      }

      selectedByName.add(dedupeKey);
      accepted.push({
        ...market,
        auto_rank: accepted.length + 1,
        book_validated: true,
        validated_at: new Date().toISOString(),
        yes_ask_count: check.yesAskCount || 0,
        yes_bid_count: check.yesBidCount || 0,
        no_ask_count: check.noAskCount || 0,
        no_bid_count: check.noBidCount || 0,
        live_score: (check.yesAskCount || 0) + (check.yesBidCount || 0) + (check.noAskCount || 0) + (check.noBidCount || 0),
      });
    }
  }

  stats.accepted = accepted.length;

  if (includeDiagnostics) {
    return { items: accepted, stats, rejects };
  }
  return accepted;
}

module.exports = {
  discoverCrypto15mWatchlist,
  parseClobTokenIds,
  normalizeMarket,
};
