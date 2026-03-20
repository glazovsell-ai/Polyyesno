const { sendWithMenu } = require("../telegram/send");
const { renderSettings } = require("./settings");
const { getTopCrypto15mMarkets } = require("../core/polymarket");

function defaultMarket() {
  return {
    name: "",
    yes_token_id: "",
    no_token_id: "",
    enabled: true,
    fee_exponent: null,
    source: "manual",
  };
}

function marketsInline(markets) {
  const rows = [];
  const top = (Array.isArray(markets) ? markets : []).slice(0, 20);
  for (let i = 0; i < top.length; i++) {
    const m = top[i];
    const en = m.enabled !== false;
    const name = (m.name || "(no name)").slice(0, 30);
    const label = `${en ? "✅ " : "⛔ "} ${i}: ${name}`;
    rows.push([{ text: label, callback_data: `markets:detail:${i}` }]);
  }
  rows.push([
    { text: "➕  Добавить", callback_data: "markets:add" },
    { text: "⏱ 15m Crypto", callback_data: "markets:auto" },
  ]);
  if ((Array.isArray(markets) ? markets : []).length > 0) {
    rows.push([
      { text: "🗑 Очистить все", callback_data: "markets:clearall:ask" },
      { text: "⬅️ Назад", callback_data: "markets:back" },
    ]);
  } else {
    rows.push([{ text: "⬅️ Назад", callback_data: "markets:back" }]);
  }
  return { reply_markup: { inline_keyboard: rows } };
}

function marketDetailInline(idx, enabled) {
  return {
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: enabled ? "⛔  Выключить" : "✅  Включить",
            callback_data: `markets:toggle:${idx}`,
          },
          { text: "🗑 Удалить", callback_data: `markets:del:${idx}` },
        ],
        [{ text: "⬅️ К списку", callback_data: "markets:refresh" }],
      ],
    },
  };
}

function clearAllConfirmInline() {
  return {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "✅ Да, удалить все", callback_data: "markets:clearall:confirm" },
          { text: "❌ Отмена", callback_data: "markets:refresh" },
        ],
      ],
    },
  };
}

function renderMarkets(store) {
  const arr = store.get("markets", []);
  const markets = Array.isArray(arr) ? arr : [];
  const scan = store.get("scan", {});
  if (!markets.length) {
    return {
      markets,
      text:
        "🗂 Рынки\n\n" +
        "Режим сфокусирован только на 15m crypto windows (BTC/ETH short-duration).\n\n" +
        "Нажми ⏱ 15m Crypto — бот заменит старый auto-universe на узкий список коротких crypto-рынков.\n" +
        "Спорт/политика/широкий скан для этой ветки заглушены.\n\n" +
        "Или добавь вручную через ➕  Добавить:\n" +
        "NAME | YES_TOKEN_ID | NO_TOKEN_ID | [EXP]",
    };
  }
  const enabled = markets.filter((m) => m.enabled !== false).length;
  const lines = markets.slice(0, 20).map((m, i) => {
    const en = m.enabled !== false ? "✅ " : "⛔ ";
    const src = m.source === "auto" ? "A" : "M";
    const asset = m.asset ? ` ${m.asset}` : "";
    const name = (m.name || "(no name)").slice(0, 40);
    return `${en}[${i}] (${src}${asset}) ${name}`;
  });
  const extra = markets.length > 20 ? `\n...ещё ${markets.length - 20}` : "";
  const tiers =
    scan && (scan.hotCount || scan.warmCount || scan.coldCount)
      ? `\n\nTiered scan: hot=${scan.hotCount || 0}, warm=${scan.warmCount || 0}, cold=${scan.coldCount || 0}`
      : "";
  return {
    markets,
    text:
      `🗂 Рынки (${enabled} активных / ${markets.length} всего)\n\n` +
      lines.join("\n") +
      extra +
      tiers +
      "\n\nРежим: 15m crypto only. Нажми на рынок чтобы включить/выключить или удалить.",
  };
}

function renderMarketDetail(m, idx) {
  const en = m.enabled !== false ? "✅  Включён" : "⛔  Выключен";
  const exp = m.fee_exponent == null ? "default" : String(m.fee_exponent);
  const yes = m.yes_token_id ? m.yes_token_id.slice(0, 16) + "..." : "—";
  const no = m.no_token_id ? m.no_token_id.slice(0, 16) + "..." : "—";
  const src = m.source || "manual";
  const strategy = m.strategy || (src === "auto" ? "crypto15m" : "manual");
  return (
    `📌 Рынок [${idx}]\n\n` +
    `Название: ${m.name || "(no name)"}\n` +
    `Статус: ${en}\n` +
    `Источник: ${src}\n` +
    `Режим: ${strategy}\n` +
    `YES token: ${yes}\n` +
    `NO  token: ${no}\n` +
    `fee_exp: ${exp}`
  );
}

function parseAddLine(line) {
  const parts = String(line || "")
    .split("|")
    .map((s) => s.trim())
    .filter((s) => s.length);
  if (parts.length < 3) return null;
  const name = parts[0];
  const yes = parts[1];
  const no = parts[2];
  const exp = parts[3] != null ? Number(parts[3]) : null;
  if (!name || !yes || !no) return null;
  return { name, yes, no, exp: Number.isFinite(exp) ? exp : null };
}

function mergeAutoMarkets(prev, fetched) {
  const arr = Array.isArray(prev) ? prev : [];
  const manual = arr.filter((m) => m?.source !== "auto");
  const prevById = new Map(arr.map((m) => [m?.yes_token_id, m]));
  const freshAuto = fetched.map((m, idx) => {
    const old = prevById.get(m.yes_token_id);
    return {
      ...defaultMarket(),
      ...m,
      source: "auto",
      strategy: "crypto15m",
      auto_rank: idx + 1,
      enabled: old ? old.enabled !== false : true,
      fee_exponent: old && old.fee_exponent != null ? old.fee_exponent : null,
    };
  });
  return [...manual, ...freshAuto];
}

function marketsBlock({ store, log }) {
  return {
    name: "markets",
    handlers: [
      {
        name: "open_from_settings",
        match: ({ kind, text }) => kind === "callback" && text === "settings:markets",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("OK");
          const { markets, text: t } = renderMarkets(store);
          await sendWithMenu(bot, chatId, t, marketsInline(markets));
        },
      },
      {
        name: "refresh",
        match: ({ kind, text }) => kind === "callback" && text === "markets:refresh",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("OK");
          const { markets, text: t } = renderMarkets(store);
          await sendWithMenu(bot, chatId, t, marketsInline(markets));
        },
      },
      {
        name: "clearall_ask",
        match: ({ kind, text }) => kind === "callback" && text === "markets:clearall:ask",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("OK");
          const markets = store.get("markets", []);
          const total = Array.isArray(markets) ? markets.length : 0;
          await sendWithMenu(
            bot,
            chatId,
            `⚠️ Удалить все ${total} рынков из списка?\nЭто действие нельзя отменить.`,
            clearAllConfirmInline()
          );
        },
      },
      {
        name: "clearall_confirm",
        match: ({ kind, text }) => kind === "callback" && text === "markets:clearall:confirm",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("Очищаю...");
          store.set("markets", []);
          const { markets, text: t } = renderMarkets(store);
          await sendWithMenu(bot, chatId, "🗑 Все рынки удалены.");
          await sendWithMenu(bot, chatId, t, marketsInline(markets));
        },
      },
      {
        name: "detail",
        match: ({ kind, text }) => kind === "callback" && text.startsWith("markets:detail:"),
        handle: async ({ bot, chatId, text, answerCb }) => {
          const idx = Number(text.split(":").pop());
          await answerCb("OK");
          const markets = store.get("markets", []);
          const m = markets[idx];
          if (!m) {
            await sendWithMenu(bot, chatId, "Рынок не найден.");
            return;
          }
          await sendWithMenu(bot, chatId, renderMarketDetail(m, idx), marketDetailInline(idx, m.enabled !== false));
        },
      },
      {
        name: "auto",
        match: ({ kind, text }) => kind === "callback" && text === "markets:auto",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("Загружаю...");
          await sendWithMenu(
            bot,
            chatId,
            "⏱ Загружаю 15m crypto windows (BTC/ETH). Бот переключится на узкий crypto15m discovery, broad-ветка будет отключена. Если сейчас окон нет, бот продолжит периодически перепроверять и подхватит новые окна автоматически."
          );
          try {
            const fetched = await getTopCrypto15mMarkets({ limit: 72 });
            if (!fetched.length) {
              store.patch("markets", (prev) => {
                const arr = Array.isArray(prev) ? prev : [];
                return arr.filter((m) => m?.source !== "auto");
              });
              store.patch("scan", (prev) => ({
                ...(prev || {}),
                strategyMode: "crypto15m",
                universeLastErr: "no active or near-term crypto15m windows",
                universeCount: 0,
                universeLastRefreshTs: Date.now(),
                crypto15mDiscoveryWanted: true,
              }));
              await sendWithMenu(bot, chatId, "⚠️ Сейчас не найдено активных или ближайших 15m crypto windows. Режим crypto15m включён, broad-ветка заглушена, бот будет периодически перепроверять и сам подхватит новые окна.");
              return;
            }
            let total = 0;
            store.patch("markets", (prev) => {
              const next = mergeAutoMarkets(prev, fetched);
              total = next.length;
              return next;
            });
            store.patch("scan", (prev) => ({
              ...(prev || {}),
              strategyMode: "crypto15m",
              universeLastErr: null,
              universeCount: fetched.length,
              universeLastRefreshTs: Date.now(),
              crypto15mDiscoveryWanted: true,
            }));
            const { markets } = renderMarkets(store);
            await sendWithMenu(
              bot,
              chatId,
              `✅ 15m crypto universe обновлён.\nAuto-пул: ${fetched.length}\nВсего в списке: ${total}\n\nШирокая ветка спорт/политика для этой стратегии заглушена.`,
              marketsInline(markets)
            );
          } catch (e) {
            log.warn("crypto15m auto-markets error", e?.message);
            await sendWithMenu(bot, chatId, `❌ Ошибка загрузки 15m crypto windows: ${e?.message || e}`);
          }
        },
      },
      {
        name: "add",
        match: ({ kind, text }) => kind === "callback" && text === "markets:add",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("pending", { type: "addMarket", ts: Date.now() });
          await answerCb("Ок");
          await sendWithMenu(
            bot,
            chatId,
            "Отправь строку:\nNAME | YES_TOKEN_ID | NO_TOKEN_ID | [EXP]\n\nПример:\nBTC 15m | 0x...yes | 0x...no | 2"
          );
        },
      },
      {
        name: "pending_add",
        match: ({ kind, text }) => {
          if (kind !== "message") return false;
          // Let bottom panel buttons pass through to their own handlers
          if (["Мойкош", "Запуск", "Настр"].includes(text)) return false;
          const p = store.get("pending", null);
          if (!p || p.type !== "addMarket") return false;
          // Auto-expire after 5 minutes
          if (Date.now() - Number(p.ts || 0) > 5 * 60 * 1000) {
            store.del("pending");
            return false;
          }
          return true;
        },
        handle: async ({ bot, chatId, text }) => {
          if (text.toLowerCase() === "отмена") {
            store.del("pending");
            await sendWithMenu(bot, chatId, "Добавление рынка отменено.");
            return;
          }
          const parsed = parseAddLine(text);
          if (!parsed) {
            await sendWithMenu(bot, chatId, "Неверный формат. Нужно: NAME | YES_TOKEN_ID | NO_TOKEN_ID | [EXP]\n\nИли напиши «отмена» для отмены.");
            return;
          }
          const m = {
            ...defaultMarket(),
            name: parsed.name,
            yes_token_id: parsed.yes,
            no_token_id: parsed.no,
            fee_exponent: parsed.exp,
            enabled: true,
            source: "manual",
          };
          store.patch("markets", (prev) => {
            const arr = Array.isArray(prev) ? prev : [];
            return [...arr, m];
          });
          store.del("pending");
          const { markets, text: t } = renderMarkets(store);
          await sendWithMenu(bot, chatId, "✅ Рынок добавлен.");
          await sendWithMenu(bot, chatId, t, marketsInline(markets));
        },
      },
      {
        name: "toggle",
        match: ({ kind, text }) => kind === "callback" && text.startsWith("markets:toggle:"),
        handle: async ({ bot, chatId, text, answerCb }) => {
          const idx = Number(text.split(":").pop());
          await answerCb("Ок");
          store.patch("markets", (prev) => {
            const arr = Array.isArray(prev) ? [...prev] : [];
            if (!arr[idx]) return arr;
            arr[idx] = { ...arr[idx], enabled: arr[idx].enabled === false };
            return arr;
          });
          const markets = store.get("markets", []);
          const m = markets[idx];
          if (!m) {
            await sendWithMenu(bot, chatId, "Рынок не найден.");
            return;
          }
          await sendWithMenu(bot, chatId, renderMarketDetail(m, idx), marketDetailInline(idx, m.enabled !== false));
        },
      },
      {
        name: "delete",
        match: ({ kind, text }) => kind === "callback" && text.startsWith("markets:del:"),
        handle: async ({ bot, chatId, text, answerCb }) => {
          const idx = Number(text.split(":").pop());
          await answerCb("Ок");
          let removed = false;
          store.patch("markets", (prev) => {
            const arr = Array.isArray(prev) ? [...prev] : [];
            if (idx >= 0 && idx < arr.length) {
              arr.splice(idx, 1);
              removed = true;
            }
            return arr;
          });
          const { markets, text: t } = renderMarkets(store);
          await sendWithMenu(bot, chatId, removed ? "🗑 Рынок удалён." : "Рынок не найден.");
          await sendWithMenu(bot, chatId, t, marketsInline(markets));
        },
      },
      {
        name: "back",
        match: ({ kind, text }) => kind === "callback" && text === "markets:back",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("OK");
          await sendWithMenu(bot, chatId, renderSettings(store));
        },
      },
    ],
  };
}

module.exports = { marketsBlock, renderMarkets };
