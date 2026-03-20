const { scanMarket } = require("../core/scan");
const api = require("../core/polymarket");

function pickEnabledMarkets(all) {
  const nowMs = Date.now();
  return (Array.isArray(all) ? all : []).filter((m) => {
    if (!m) return false;
    if (m.enabled !== false) return true;

    const isCrypto15m =
      m.source === "crypto15m" ||
      m.strategy === "crypto15m" ||
      m.strategyMode === "crypto15m";

    if (!isCrypto15m) return false;

    const validatedTs = Date.parse(m.validatedAt || m.validated_at || "");
    const endTs = Date.parse(m.endDate || m.end_date || "");

    if (Number.isFinite(endTs) && endTs < nowMs - 20 * 60000) return false;

    return Number.isFinite(validatedTs);
  });
}

function makeRollingAvg(n) {
  const buf = [];
  return function push(val) {
    buf.push(val);
    if (buf.length > n) buf.shift();
    return buf.reduce((a, b) => a + b, 0) / buf.length;
  };
}

const MAX_404S = 3;

function toNum(v, fallback = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function marketKey(m) {
  return m?.yes_token_id || m?.id || m?.name || "unknown";
}

function normalizeScore(m, statsForMarket) {
  const lastNet = toNum(statsForMarket?.lastNetEdge, null);
  const bestNet = toNum(statsForMarket?.bestNetEdge, null);
  const hint = toNum(m?.priority_hint, 0) || 0;
  const liquidity = toNum(m?.liquidity_clob, 0) || 0;
  const volume = toNum(m?.volume_hint, 0) || 0;
  const okCount = toNum(statsForMarket?.okCount, 0) || 0;
  const err404 = toNum(statsForMarket?.err404Count, 0) || 0;
  const softHits = toNum(statsForMarket?.softHitCount, 0) || 0;
  const nearHits = toNum(statsForMarket?.nearHitCount, 0) || 0;
  const realHits = toNum(statsForMarket?.realHitCount, 0) || 0;
  const lastSoftTs = toNum(statsForMarket?.lastSoftTs, 0) || 0;
  const lastRealTs = toNum(statsForMarket?.lastRealTs, 0) || 0;

  let score = 0;
  if (lastNet != null) score += lastNet * 100000;
  if (bestNet != null) score += bestNet * 80000;
  score += Math.min(hint, 1_000_000) / 250;
  score += Math.min(liquidity, 100_000) / 120;
  score += Math.min(volume, 1_000_000) / 6000;
  score += okCount * 2;
  score += softHits * 10;
  score += nearHits * 18;
  score += realHits * 100;
  score -= err404 * 120;

  const nowMs = Date.now();
  if (lastSoftTs && nowMs - lastSoftTs < 6 * 3600 * 1000) score += 80;
  if (lastRealTs && nowMs - lastRealTs < 24 * 3600 * 1000) score += 250;

  if (okCount >= 6 && bestNet != null && bestNet < -0.70) score -= 150000;
  if (okCount >= 10 && bestNet != null && bestNet < -0.90) score -= 250000;

  return score;
}

function createScanWorker({ store, log, bot }) {
  const feeCache = new Map();
  const errorCounts = new Map();
  let timer = null;
  let lastAt = 0;
  let lastSoftNotifyTs = 0;
  let softWindow = null;
  let lastUniverseRefreshAt = 0;
  let hotCursor = 0;
  let warmCursor = 0;
  let coldCursor = 0;
  const pushAvgLatency = makeRollingAvg(20);
  let tickCount = 0;

  function settingsNow() {
    const s = store.get("settings", {});
    const legacyMin = Number(s.testSignalMinEdge);
    const legacyEnabled = s.testNotifySignals;
    const legacyCooldown = Number(s.testNotifyCooldownMs);
    return {
      minEdge: Number.isFinite(Number(s.minEdge)) ? Number(s.minEdge) : 0.003,
      slippageBuffer: Number.isFinite(Number(s.slippageBuffer)) ? Number(s.slippageBuffer) : 0.002,
      feeBuffer: Number.isFinite(Number(s.feeBuffer)) ? Number(s.feeBuffer) : 0,
      scanIntervalMs: Number.isFinite(Number(s.scanIntervalMs)) ? Number(s.scanIntervalMs) : 1200,
      feeExponentDefault: Number.isFinite(Number(s.feeExponentDefault)) ? Number(s.feeExponentDefault) : 2,
      notifySignals: s.notifySignals == null ? true : !!s.notifySignals,
      softNotifySignals:
        s.softNotifySignals == null
          ? (legacyEnabled == null ? true : !!legacyEnabled)
          : !!s.softNotifySignals,
      softSignalMinEdge: Number.isFinite(Number(s.softSignalMinEdge))
        ? Number(s.softSignalMinEdge)
        : (Number.isFinite(legacyMin) ? legacyMin : -1.05),
      softNotifyCooldownMs: Number.isFinite(Number(s.softNotifyCooldownMs))
        ? Number(s.softNotifyCooldownMs)
        : (Number.isFinite(legacyCooldown) ? legacyCooldown : 300000),
      hotCount: Number.isFinite(Number(s.hotCount)) ? Number(s.hotCount) : 24,
      warmCount: Number.isFinite(Number(s.warmCount)) ? Number(s.warmCount) : 24,
      warmEvery: Number.isFinite(Number(s.warmEvery)) ? Number(s.warmEvery) : 4,
      coldEvery: Number.isFinite(Number(s.coldEvery)) ? Number(s.coldEvery) : 12,
      universeRefreshMs: Number.isFinite(Number(s.universeRefreshMs)) ? Number(s.universeRefreshMs) : 180000,
      autoUniverseLimit: Number.isFinite(Number(s.autoUniverseLimit)) ? Number(s.autoUniverseLimit) : 72,
      reportEnabled: s.reportEnabled == null ? true : !!s.reportEnabled,
      reportIntervalMs: Number.isFinite(Number(s.reportIntervalMs)) ? Number(s.reportIntervalMs) : 10800000,
      reportTopN: Number.isFinite(Number(s.reportTopN)) ? Number(s.reportTopN) : 7,
      nearEdgeBand: Number.isFinite(Number(s.nearEdgeBand)) ? Number(s.nearEdgeBand) : 0.08,
    };
  }

  function reportStateNow(nowMs) {
    const cur = store.get("scanReport", null);
    if (cur && typeof cur === "object") return cur;
    const init = {
      startedAt: nowMs,
      ticks: 0,
      okCount: 0,
      errCount: 0,
      softCandidateCount: 0,
      softSentCount: 0,
      realCount: 0,
      bestNetEdge: null,
      bestMarket: null,
      lastSentTs: 0,
    };
    store.set("scanReport", init);
    return init;
  }

  function bumpReport(nowMs, patch) {
    const cur = reportStateNow(nowMs);
    const next = { ...cur, ...patch };
    store.set("scanReport", next);
    return next;
  }

  function pruneScanStats(activeMarkets) {
    const keys = new Set((Array.isArray(activeMarkets) ? activeMarkets : []).map((m) => marketKey(m)));
    store.patch("scanStats", (prev) => {
      const obj = prev && typeof prev === "object" ? prev : {};
      const next = {};
      for (const [k, v] of Object.entries(obj)) {
        if (keys.has(k)) next[k] = v;
      }
      return next;
    });
  }

  async function sendPeriodicReportIfDue(nowMs, settings, markets) {
    if (!settings.reportEnabled || !bot) return;
    const meta = store.get("meta", {});
    if (!meta.lastChatId) return;

    const rep = reportStateNow(nowMs);
    const lastSentTs = Number(rep.lastSentTs || 0);
    const intervalMs = Math.max(3600000, Number(settings.reportIntervalMs || 10800000));
    const startedAt = Number(rep.startedAt || nowMs);
    const basisTs = lastSentTs || startedAt;
    if (nowMs - basisTs < intervalMs) return;

    const stats = store.get("scanStats", {});
    const { hot, warm, cold } = buildPriorityBuckets(markets, settings, nowMs);
    const hotKeys = new Set(hot.map((m) => marketKey(m)));
    const warmKeys = new Set(warm.map((m) => marketKey(m)));

    const ranked = (Array.isArray(markets) ? markets : [])
      .map((m) => {
        const st = stats[marketKey(m)] || {};
        const tier = hotKeys.has(marketKey(m)) ? "hot" : (warmKeys.has(marketKey(m)) ? "warm" : "cold");
        return {
          market: m,
          tier,
          score: normalizeScore(m, st),
          bestNet: toNum(st.bestNetEdge, null),
          lastNet: toNum(st.lastNetEdge, null),
          softHits: toNum(st.softHitCount, 0) || 0,
          realHits: toNum(st.realHitCount, 0) || 0,
          nearHits: toNum(st.nearHitCount, 0) || 0,
        };
      })
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (b.bestNet ?? -Infinity) - (a.bestNet ?? -Infinity);
      })
      .slice(0, Math.max(3, Math.min(12, Number(settings.reportTopN || 7))));

    const lines = ranked.map((x, i) => {
      const best = x.bestNet == null ? "n/a" : x.bestNet.toFixed(4);
      const last = x.lastNet == null ? "n/a" : x.lastNet.toFixed(4);
      return `${i + 1}) [${x.tier}] ${x.market.name}\nbest=${best} last=${last} soft=${x.softHits} near=${x.nearHits} real=${x.realHits}`;
    });

    const hours = Math.max(1, Math.round((nowMs - startedAt) / 3600000));
    const text =
      `📊 SCAN REPORT\n` +
      `окно≈${hours}ч  ticks=${Number(rep.ticks || 0)}  ok=${Number(rep.okCount || 0)}  err=${Number(rep.errCount || 0)}\n` +
      `soft-кандидатов=${Number(rep.softCandidateCount || 0)}  soft-отправок=${Number(rep.softSentCount || 0)}  real=${Number(rep.realCount || 0)}\n` +
      `лучший net за окно=${rep.bestNetEdge == null ? 'n/a' : Number(rep.bestNetEdge).toFixed(6)}\n` +
      `markets=${markets.length} hot=${hot.length} warm=${warm.length} cold=${cold.length}\n\n` +
      `Перспективные рынки сейчас:\n${lines.join("\n\n")}`;

    try {
      await bot.sendMessage(meta.lastChatId, text);
    } catch (_) {
      return;
    }

    store.set("scanReport", {
      startedAt: nowMs,
      ticks: 0,
      okCount: 0,
      errCount: 0,
      softCandidateCount: 0,
      softSentCount: 0,
      realCount: 0,
      bestNetEdge: null,
      bestMarket: null,
      lastSentTs: nowMs,
    });
  }

  function shouldRun() {
    const run = store.get("run", { enabled: false, mode: "scan" });
    return !!run.enabled && (run.mode || "scan") === "scan";
  }

  function is404(errMsg) {
    return typeof errMsg === "string" && errMsg.includes("404");
  }

  function migrateLegacyAutoMarkets() {
    const all = store.get("markets", []);
    if (!Array.isArray(all) || all.length < 10) return;
    const hasSource = all.some((m) => m && m.source);
    if (hasSource) return;
    store.patch("markets", (prev) => {
      const arr = Array.isArray(prev) ? prev : [];
      return arr.map((m, i) => ({ ...m, source: "auto", auto_rank: i + 1 }));
    });
    log.info(`legacy markets migrated to auto-source: ${all.length}`);
  }

  function strategyModeNow() {
    const scan = store.get("scan", {});
    const settings = store.get("settings", {});
    return String(scan?.strategyMode || settings?.strategyMode || "broad");
  }

  function isFreshCrypto15mAuto(m, nowMs) {
    if (!m || m.source !== "auto") return false;
    if ((m.strategy || "") !== "crypto15m") return false;
    if (m.enabled === false) return false;
    const endTs = Date.parse(m.end_date || "");
    if (Number.isFinite(endTs) && endTs < nowMs - 20 * 60000) return false;
    const validatedTs = Date.parse(m.validated_at || "");
    if (Number.isFinite(validatedTs) && validatedTs < nowMs - 6 * 3600000) return false;
    return true;
  }

  async function refreshAutoUniverseIfDue(nowMs, settings) {
    migrateLegacyAutoMarkets();
    const markets = store.get("markets", []);
    const scan = store.get("scan", {});
    const mode = strategyModeNow();
    const hasAutoUniverse = Array.isArray(markets) && markets.some((m) => m?.source === "auto");
    const discoveryWanted = !!scan?.crypto15mDiscoveryWanted;
    if (!hasAutoUniverse && !(mode === "crypto15m" && discoveryWanted)) return;
    if (nowMs - lastUniverseRefreshAt < Math.max(60000, settings.universeRefreshMs)) return;

    const fetchFn = mode === "crypto15m"
      ? (api.getTopCrypto15mMarkets || api.getTopBinaryMarkets)
      : api.getTopBinaryMarkets;

    try {
      const fetchedRaw = await fetchFn({ limit: settings.autoUniverseLimit });
      const fetched = (Array.isArray(fetchedRaw) ? fetchedRaw : []).filter((m) => {
        if (mode !== "crypto15m") return true;
        return (m?.strategy === "crypto15m") || (m?.asset === "BTC") || (m?.asset === "ETH");
      });
      lastUniverseRefreshAt = nowMs;
      let total = 0;
      let keptCount = 0;
      let freshCount = fetched.length;
      store.patch("markets", (prev) => {
        const arr = Array.isArray(prev) ? prev : [];
        const manual = arr.filter((m) => m?.source !== "auto");
        const existingAuto = arr.filter((m) => m?.source === "auto");
        const keepOld = mode === "crypto15m" ? existingAuto.filter((m) => isFreshCrypto15mAuto(m, nowMs)) : [];
        keptCount = keepOld.length;
        const byKey = new Map();
        for (const m of keepOld) byKey.set(marketKey(m), m);
        for (const m of fetched) byKey.set(marketKey(m), {
          ...m,
          source: "auto",
          strategy: mode === "crypto15m" ? "crypto15m" : (m.strategy || "broad"),
          enabled: byKey.get(marketKey(m)) ? byKey.get(marketKey(m)).enabled !== false : true,
          fee_exponent: byKey.get(marketKey(m))?.fee_exponent ?? (m.fee_exponent ?? null),
          validated_at: m.validated_at || new Date(nowMs).toISOString(),
        });
        const mergedAuto = [...byKey.values()]
          .filter((m) => mode !== "crypto15m" || isFreshCrypto15mAuto(m, nowMs))
          .sort((a, b) => {
            const aEnd = Date.parse(a.end_date || "");
            const bEnd = Date.parse(b.end_date || "");
            const aa = Number.isFinite(aEnd) ? aEnd : Number.MAX_SAFE_INTEGER;
            const bb = Number.isFinite(bEnd) ? bEnd : Number.MAX_SAFE_INTEGER;
            if (aa !== bb) return aa - bb;
            return (b.priority_hint || 0) - (a.priority_hint || 0);
          })
          .map((m, idx) => ({ ...m, auto_rank: idx + 1 }));
        total = mergedAuto.length;
        return [...manual, ...mergedAuto];
      });
      store.patch("scan", (prev) => ({
        ...(prev || {}),
        strategyMode: mode,
        universeLastRefreshTs: nowMs,
        universeCount: total,
        universeLastErr: total ? null : (mode === "crypto15m" ? "no live crypto15m watchlist yet" : null),
        crypto15mDiscoveryWanted: mode === "crypto15m" ? true : !!prev?.crypto15mDiscoveryWanted,
      }));
      log.info(`${mode} live-watchlist refreshed: ${total} (fresh=${freshCount}, kept=${keptCount})`);
    } catch (e) {
      lastUniverseRefreshAt = nowMs;
      const msg = e?.message ? String(e.message) : String(e);
      store.patch("scan", (prev) => ({
        ...(prev || {}),
        strategyMode: mode,
        universeLastRefreshTs: nowMs,
        universeLastErr: msg,
        crypto15mDiscoveryWanted: mode === "crypto15m" ? true : !!prev?.crypto15mDiscoveryWanted,
      }));
      log.warn(`${mode} auto-universe refresh error`, msg);
    }
  }

  function updateMarketStats(market, patch) {
    const key = marketKey(market);
    store.patch("scanStats", (prev) => {
      const obj = prev && typeof prev === "object" ? { ...prev } : {};
      const cur = obj[key] && typeof obj[key] === "object" ? obj[key] : {};
      const next = { ...cur, ...patch };
      if (patch.lastNetEdge != null) {
        const best = toNum(cur.bestNetEdge, null);
        const curNet = Number(patch.lastNetEdge);
        next.bestNetEdge = best == null ? curNet : Math.max(best, curNet);
      }
      obj[key] = next;
      return obj;
    });
  }

  function buildPriorityBuckets(markets, settings, nowMs) {
    const stats = store.get("scanStats", {});
    const ranked = markets
      .map((m, idx) => {
        const st = stats[marketKey(m)] || {};
        return {
          market: m,
          idx,
          score: normalizeScore(m, st),
          lastNetEdge: toNum(st.lastNetEdge, null),
        };
      })
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.idx - b.idx;
      });

    const hotCount = Math.max(8, Math.min(60, settings.hotCount));
    const warmCount = Math.max(0, Math.min(180, settings.warmCount));

    const hot = ranked.slice(0, hotCount).map((x) => x.market);
    const warm = ranked.slice(hotCount, hotCount + warmCount).map((x) => x.market);
    const cold = ranked.slice(hotCount + warmCount).map((x) => x.market);

    store.patch("scan", (prev) => ({
      ...(prev || {}),
      hotCount: hot.length,
      warmCount: warm.length,
      coldCount: cold.length,
      priorityBuiltTs: nowMs,
      hotPreview: hot.slice(0, 5).map((m) => m.name),
    }));

    return { hot, warm, cold };
  }

  function nextFromBucket(bucket, cursorRefName) {
    if (!bucket.length) return null;
    if (cursorRefName === "hot") {
      const m = bucket[hotCursor % bucket.length];
      hotCursor = (hotCursor + 1) % 1000000;
      return m;
    }
    if (cursorRefName === "warm") {
      const m = bucket[warmCursor % bucket.length];
      warmCursor = (warmCursor + 1) % 1000000;
      return m;
    }
    const m = bucket[coldCursor % bucket.length];
    coldCursor = (coldCursor + 1) % 1000000;
    return m;
  }

  function pickNextMarket(markets, settings, nowMs) {
    const { hot, warm, cold } = buildPriorityBuckets(markets, settings, nowMs);
    const tickNo = Number(store.get("scanTickNo", 0)) || 0;
    store.set("scanTickNo", (tickNo + 1) % 1000000);

    let tier = "hot";
    let market = null;

    const warmEvery = Math.max(2, settings.warmEvery);
    const coldEvery = Math.max(warmEvery + 1, settings.coldEvery);

    if (cold.length && tickNo % coldEvery === coldEvery - 1) {
      tier = "cold";
      market = nextFromBucket(cold, "cold");
    } else if (warm.length && tickNo % warmEvery === warmEvery - 1) {
      tier = "warm";
      market = nextFromBucket(warm, "warm");
    } else {
      tier = "hot";
      market = nextFromBucket(hot, "hot");
    }

    if (!market && hot.length) {
      tier = "hot";
      market = nextFromBucket(hot, "hot");
    }
    if (!market && warm.length) {
      tier = "warm";
      market = nextFromBucket(warm, "warm");
    }
    if (!market && cold.length) {
      tier = "cold";
      market = nextFromBucket(cold, "cold");
    }

    return { market, tier, hotCount: hot.length, warmCount: warm.length, coldCount: cold.length };
  }

  async function sendBestSoftNotification(meta, payload, settings) {
    if (!bot || !meta.lastChatId || !payload || !payload.sig) return null;
    const sig = payload.sig;
    const gap = Number(settings.minEdge) - Number(sig.netEdge);
    const windowMin = Math.max(1, Math.round(Number(payload.windowMs || 0) / 60000));
    const text =
      `🟡 SOFT SIGNAL (best of window)\n` +
      `${sig.market}\n` +
      `tier=${sig.tier}  окно≈${windowMin}м  кандидатов=${Number(payload.count || 1)}\n` +
      `YES ask=${sig.yesAsk.toFixed(4)}  NO ask=${sig.noAsk.toFixed(4)}\n` +
      `sum=${sig.sumAsk.toFixed(4)}  net=${sig.netEdge.toFixed(6)}\n` +
      `до real-порога: ${gap.toFixed(6)}\n` +
      `reason=best soft of window\n` +
      `Это мягкий сигнал для проверки сканера, не реальный вход.`;
    try {
      await bot.sendMessage(meta.lastChatId, text);
    } catch (_) {
      return null;
    }
    return null;
  }

  async function sendSoftNotification(meta, sig, settings) {
    if (!bot || !meta.lastChatId) return null;
    const gap = Number(settings.minEdge) - Number(sig.netEdge);
    const text =
      `🟡 SOFT SIGNAL\n` +
      `${sig.market}\n` +
      `YES ask=${sig.yesAsk.toFixed(4)}  NO ask=${sig.noAsk.toFixed(4)}\n` +
      `sum=${sig.sumAsk.toFixed(4)}  net=${sig.netEdge.toFixed(6)}\n` +
      `до real-порога: ${gap.toFixed(6)}\n` +
      `reason=soft threshold\n` +
      `Это мягкий сигнал для проверки сканера, не реальный вход.`;
    try {
      await bot.sendMessage(meta.lastChatId, text);
    } catch (_) {
      return null;
    }
    return null;
  }

  function considerSoftCandidate(sig, nowMs, settings) {
    if (!Number.isFinite(Number(sig?.netEdge))) return;
    if (Number(sig.netEdge) < Number(settings.softSignalMinEdge)) return;

    if (!softWindow) {
      softWindow = {
        startedAt: nowMs,
        bestAt: nowMs,
        count: 1,
        sig,
      };
      return;
    }

    softWindow.count += 1;
    if (Number(sig.netEdge) > Number(softWindow.sig?.netEdge ?? -Infinity)) {
      softWindow.sig = sig;
      softWindow.bestAt = nowMs;
    }
  }

  async function flushSoftWindowIfDue(nowMs, settings) {
    if (!softWindow) return;
    const cooldownMs = Math.max(60000, Number(settings.softNotifyCooldownMs));
    const elapsed = nowMs - Number(softWindow.startedAt || nowMs);
    if (elapsed < cooldownMs) return;

    const meta = store.get("meta", {});
    const payload = {
      ...softWindow,
      windowMs: elapsed,
    };
    lastSoftNotifyTs = nowMs;
    store.patch("signals", (prev) => {
      const arr = Array.isArray(prev) ? prev : [];
      return [{ ...payload.sig, test: false, soft: true, windowMs: elapsed, candidateCount: payload.count }, ...arr].slice(0, 50);
    });
    await sendBestSoftNotification(meta, payload, settings);
    bumpReport(nowMs, { softSentCount: Number(reportStateNow(nowMs).softSentCount || 0) + 1 });
    softWindow = null;
  }

  function autoDisableMarket(tokenId, name) {
    store.patch("markets", (prev) => {
      const arr = Array.isArray(prev) ? prev : [];
      return arr.map((m) => (m.yes_token_id === tokenId ? { ...m, enabled: false } : m));
    });
    log.warn(`auto-disabled market (404x${MAX_404S}): ${name}`);
  }

  async function scanTick() {
    const nowMs = Date.now();
    const once = store.get("scanOnce", null);
    const doOnce = once && Number.isFinite(Number(once)) && nowMs - Number(once) < 30000;
    if (doOnce) store.del("scanOnce");
    if (!doOnce && !shouldRun()) return;

    const settings = settingsNow();
    await flushSoftWindowIfDue(nowMs, settings);
    const intervalMs = Math.max(250, Math.min(60000, settings.scanIntervalMs));
    if (!doOnce && nowMs - lastAt < intervalMs) return;
    lastAt = nowMs;
    tickCount++;

    await refreshAutoUniverseIfDue(nowMs, settings);

    const marketsAll = store.get("markets", []);
    const mode = strategyModeNow();
    const markets = pickEnabledMarkets(marketsAll).filter((m) => {
      if (mode !== "crypto15m") return true;
      if (m?.source === "manual") return true;
      return m?.strategy === "crypto15m" || m?.asset === "BTC" || m?.asset === "ETH";
    });
    pruneScanStats(markets);
    const marketsCount = markets.length;
    await sendPeriodicReportIfDue(nowMs, settings, markets);
    if (!marketsCount) {
      bumpReport(nowMs, { errCount: Number(reportStateNow(nowMs).errCount || 0) + 1 });
      store.set("scan", {
        ...(store.get("scan", {})),
        lastTs: nowMs,
        marketsCount: 0,
        lastReason: mode === "crypto15m" ? "no crypto15m markets" : "no markets",
        strategyMode: mode,
      });
      return;
    }

    const picked = pickNextMarket(markets, settings, nowMs);
    const m = picked.market;
    if (!m) {
      store.patch("scan", (prev) => ({
        ...(prev || {}),
        lastTs: nowMs,
        marketsCount,
        lastReason: "no candidate",
      }));
      return;
    }

    bumpReport(nowMs, { ticks: Number(reportStateNow(nowMs).ticks || 0) + 1 });

    log.debug(`tick #${tickCount} market=${m.name} tier=${picked.tier} markets=${marketsCount}`);
    if (tickCount % 50 === 0) {
      const scan = store.get("scan", {});
      log.info(`heartbeat tick=${tickCount} markets=${marketsCount} hot=${picked.hotCount} warm=${picked.warmCount} cold=${picked.coldCount} avgLatency=${scan.avgLatencyMs || 0}ms`);
    }

    const t0 = Date.now();

    try {
      const r = await scanMarket({ api, feeCache, market: m, settings, nowMs });
      const latencyMs = Date.now() - t0;
      const avgLatencyMs = Math.round(pushAvgLatency(latencyMs));

      errorCounts.delete(m.yes_token_id);
      const currentStats = store.get("scanStats", {})[marketKey(m)] || {};
      updateMarketStats(m, {
        lastSeenTs: nowMs,
        okCount: (toNum(currentStats?.okCount, 0) || 0) + 1,
        lastLatencyMs: latencyMs,
        lastNetEdge: r.ok ? r.netEdge : null,
        err404Count: 0,
        lastTier: picked.tier,
      });

      const reason = !r.ok
        ? (r.reason || "scan error")
        : r.pass
          ? "signal"
          : `no edge (net=${Number(r.netEdge).toFixed(5)})`;

      store.set("scan", {
        lastTs: nowMs,
        lastOkTs: nowMs,
        lastMarket: m.name,
        marketsCount,
        lastLatencyMs: latencyMs,
        avgLatencyMs,
        lastIntervalMs: intervalMs,
        lastReason: reason,
        lastNetEdge: r.ok ? r.netEdge : null,
        lastErr: null,
        lastTier: picked.tier,
        hotCount: picked.hotCount,
        warmCount: picked.warmCount,
        coldCount: picked.coldCount,
        last: r,
        strategyMode: mode,
      });

      bumpReport(nowMs, {
        okCount: Number(reportStateNow(nowMs).okCount || 0) + 1,
        bestNetEdge: reportStateNow(nowMs).bestNetEdge == null ? Number(r.netEdge) : Math.max(Number(reportStateNow(nowMs).bestNetEdge), Number(r.netEdge)),
        bestMarket: reportStateNow(nowMs).bestNetEdge == null || Number(r.netEdge) >= Number(reportStateNow(nowMs).bestNetEdge) ? m.name : reportStateNow(nowMs).bestMarket,
      });

      if (r.ok) {
        const sig = {
          ts: nowMs,
          market: r.marketName,
          yesAsk: r.yes.ask,
          noAsk: r.no.ask,
          sumAsk: r.sumAsk,
          grossEdge: r.grossEdge,
          feeUsdc: r.feeUsdc,
          buffersUsdc: r.buffersUsdc,
          netEdge: r.netEdge,
          minSize: r.minSize,
          yesFeeBps: r.yes.fee_bps,
          noFeeBps: r.no.fee_bps,
          feeExponent: r.feeExponent,
          tier: picked.tier,
        };
        const meta = store.get("meta", {});

        if (r.pass) {
          const st = store.get("scanStats", {})[marketKey(m)] || {};
          updateMarketStats(m, {
            realHitCount: (toNum(st.realHitCount, 0) || 0) + 1,
            lastRealTs: nowMs,
          });
          bumpReport(nowMs, { realCount: Number(reportStateNow(nowMs).realCount || 0) + 1 });
          store.patch("signals", (prev) => {
            const arr = Array.isArray(prev) ? prev : [];
            return [{ ...sig, test: false, soft: false }, ...arr].slice(0, 50);
          });
          if (settings.notifySignals && bot && meta.lastChatId) {
            const t =
              `🟢 REAL SIGNAL: ${sig.market}\n` +
              `tier=${sig.tier}\n` +
              `YES ask=${sig.yesAsk.toFixed(4)}  NO ask=${sig.noAsk.toFixed(4)}\n` +
              `sum=${sig.sumAsk.toFixed(4)}  net=${sig.netEdge.toFixed(6)}\n` +
              `fee=${sig.feeUsdc.toFixed(6)}  minSize≈${sig.minSize.toFixed(2)}`;
            bot.sendMessage(meta.lastChatId, t).catch(() => null);
          }
        } else if (
          settings.softNotifySignals &&
          bot &&
          meta.lastChatId &&
          Number.isFinite(Number(sig.netEdge)) &&
          Number(sig.netEdge) >= Number(settings.softSignalMinEdge)
        ) {
          const st = store.get("scanStats", {})[marketKey(m)] || {};
          const nearBand = Math.max(0.01, Number(settings.nearEdgeBand || 0.08));
          updateMarketStats(m, {
            softHitCount: (toNum(st.softHitCount, 0) || 0) + 1,
            lastSoftTs: nowMs,
            nearHitCount: Number(sig.netEdge) >= (Number(settings.minEdge) - nearBand) ? (toNum(st.nearHitCount, 0) || 0) + 1 : (toNum(st.nearHitCount, 0) || 0),
          });
          bumpReport(nowMs, { softCandidateCount: Number(reportStateNow(nowMs).softCandidateCount || 0) + 1 });
          considerSoftCandidate(sig, nowMs, settings);
          if (!Number.isFinite(lastSoftNotifyTs) || nowMs - lastSoftNotifyTs >= Math.max(60000, Number(settings.softNotifyCooldownMs))) {
            await flushSoftWindowIfDue(nowMs, settings);
          }
        }
      }
    } catch (e) {
      const latencyMs = Date.now() - t0;
      pushAvgLatency(latencyMs);
      const msg = e?.message ? String(e.message) : String(e);
      const prev404 = errorCounts.get(m.yes_token_id) || 0;

      if (is404(msg)) {
        const next404 = prev404 + 1;
        errorCounts.set(m.yes_token_id, next404);
        updateMarketStats(m, {
          lastSeenTs: nowMs,
          lastErrTs: nowMs,
          lastErr: msg,
          err404Count: next404,
        });
        if (next404 >= MAX_404S) {
          errorCounts.delete(m.yes_token_id);
          autoDisableMarket(m.yes_token_id, m.name);
        }
      } else {
        errorCounts.delete(m.yes_token_id);
        updateMarketStats(m, {
          lastSeenTs: nowMs,
          lastErrTs: nowMs,
          lastErr: msg,
        });
      }

      store.set("scan", {
        ...(store.get("scan", {})),
        lastTs: nowMs,
        lastErrTs: nowMs,
        lastErr: msg,
        lastMarket: m.name,
        marketsCount,
        lastLatencyMs: latencyMs,
        lastReason: "error",
        lastTier: picked.tier,
        hotCount: picked.hotCount,
        warmCount: picked.warmCount,
        coldCount: picked.coldCount,
      });
      log.warn(`scanTick error tick=#${tickCount} market=${m.name} tier=${picked.tier} is404=${is404(msg)} msg=${msg}`);
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(scanTick, 250);
    timer.unref?.();
    log.info("scan worker started");
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { start, stop };
}

module.exports = { createScanWorker };
