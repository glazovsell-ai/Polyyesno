const { sendWithMenu } = require("../telegram/send");
const dataApi = require("../core/dataApi");

function walletInline(addr) {
  return {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "✏️ Задать адрес", callback_data: "wallet:set" },
          { text: "🔄 Обновить", callback_data: "wallet:refresh" },
        ],
      ],
    },
  };
}

function renderWallet(store) {
  const w = store.get("wallet", {});
  const addr = w.address || "не задан";

  // Data API exposes holdings value publicly; cash/free USDC is not available without CLOB auth.
  const pos = w.positionsUsdc != null ? `$${Number(w.positionsUsdc).toFixed(2)}` : "n/a";
  const cnt = Number.isFinite(Number(w.positionsCount)) ? String(w.positionsCount) : "n/a";
  const upd = w.updatedAt ? new Date(w.updatedAt).toISOString().replace("T", " ").slice(0, 19) : "n/a";

  const top = Array.isArray(w.topPositions) ? w.topPositions : [];
  const topLines = top.length
    ? "\n\nТОП позиций:\n" +
      top
        .slice(0, 5)
        .map((p, i) => {
          const v = Number(p.currentValue);
          const vv = Number.isFinite(v) ? v.toFixed(2) : "?";
          const title = String(p.title || "").slice(0, 42);
          const out = p.outcome ? ` (${String(p.outcome).slice(0, 10)})` : "";
          return `${i + 1}) $${vv} ${title}${out}`;
        })
        .join("\n")
    : "";

  return {
    addr,
    text:
      `💼 Мой кошелек\n` +
      `Адрес: ${addr}\n\n` +
      `ПОЗИЦИИ (value): ${pos}\n` +
      `Кол-во позиций: ${cnt}\n` +
      `Обновлено: ${upd}` +
      `${topLines}` +
      `\n\n(Кэш/свободный USDC добавим позже через CLOB auth)`,
  };
}

function walletBlock({ store, log }) {
  return {
    name: "wallet",
    handlers: [
      {
        name: "menu",
        match: ({ kind, text }) => kind === "message" && text === "Мойкош",
        handle: async ({ bot, chatId }) => {
          const { addr, text } = renderWallet(store);
          await sendWithMenu(bot, chatId, text, walletInline(addr));
        },
      },

      // inline actions
      {
        name: "cb_set",
        match: ({ kind, text }) => kind === "callback" && text === "wallet:set",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("pending", { type: "setwallet", ts: Date.now() });
          await answerCb("Ок");
          await sendWithMenu(
            bot,
            chatId,
            "Отправь адрес Polygon в формате 0x<40hex>\n\nПример: 0x11aef4...",
          );
        },
      },
      {
        name: "cb_refresh",
        match: ({ kind, text }) => kind === "callback" && text === "wallet:refresh",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("OK");
          const w = store.get("wallet", {});
          const addr = (w.address || "").trim();
          if (!/^0x[a-fA-F0-9]{40}$/.test(addr)) {
            await sendWithMenu(bot, chatId, "Сначала задай адрес (✏️ Задать адрес).", walletInline(""));
            return;
          }

          await sendWithMenu(bot, chatId, "Обновляю позиции…", walletInline(addr));
          try {
            const [value, positions] = await Promise.all([
              dataApi.getValue(addr),
              dataApi.getPositions(addr, { limit: 200, sizeThreshold: 1 }),
            ]);

            const top = (Array.isArray(positions) ? positions : [])
              .map((p) => ({
                title: p?.title,
                outcome: p?.outcome,
                currentValue: Number(p?.currentValue),
              }))
              .filter((p) => Number.isFinite(p.currentValue))
              .sort((a, b) => b.currentValue - a.currentValue)
              .slice(0, 8);

            store.set("wallet", {
              ...(store.get("wallet", {}) || {}),
              address: addr,
              positionsUsdc: value,
              positionsCount: Array.isArray(positions) ? positions.length : 0,
              updatedAt: Date.now(),
              topPositions: top,
            });

            const { addr: a2, text: t2 } = renderWallet(store);
            await sendWithMenu(bot, chatId, t2, walletInline(a2));
          } catch (e) {
            const msg = e?.message ? String(e.message) : String(e);
            await sendWithMenu(bot, chatId, `Ошибка обновления: ${msg}`.slice(0, 3500), walletInline(addr));
          }
        },
      },

      // pending input for /setwallet flow (works even without command)
      {
        name: "pending_setwallet",
        match: ({ kind, text }) => {
          if (kind !== "message") return false;
          // Let bottom panel buttons pass through to their own handlers
          if (["Мойкош", "Запуск", "Настр"].includes(text)) return false;
          const p = store.get("pending", null);
          if (!p || p.type !== "setwallet") return false;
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
            await sendWithMenu(bot, chatId, "Ввод адреса отменён.");
            return;
          }
          const addr = (text || "").trim();
          const ok = /^0x[a-fA-F0-9]{40}$/.test(addr);
          if (!ok) {
            await sendWithMenu(bot, chatId, "Неверный адрес. Формат: 0x<40hex>. Отправь ещё раз или напиши «отмена».");
            return;
          }
          store.set("wallet", { ...(store.get("wallet", {})), address: addr });
          store.del("pending");
          const { addr: a2, text: t2 } = renderWallet(store);
          await sendWithMenu(bot, chatId, `OK. Кошелек сохранен: ${addr}`);
          await sendWithMenu(bot, chatId, t2, walletInline(a2));
        },
      },

      // keep compatibility with old commands
      {
        name: "mywallet",
        match: ({ kind, text }) => kind === "message" && text === "/mywallet",
        handle: async ({ bot, chatId }) => {
          const { addr, text } = renderWallet(store);
          await sendWithMenu(bot, chatId, text, walletInline(addr));
        },
      },
      {
        name: "setwallet",
        match: ({ kind, text }) => kind === "message" && text.startsWith("/setwallet"),
        handle: async ({ bot, chatId, text }) => {
          const parts = text.split(/\s+/).filter(Boolean);
          const addr = parts[1] || "";
          const ok = /^0x[a-fA-F0-9]{40}$/.test(addr);
          if (!ok) {
            await sendWithMenu(bot, chatId, "Неверный адрес. Формат: 0x<40hex>");
            return;
          }
          store.set("wallet", { ...(store.get("wallet", {})), address: addr });
          const { addr: a2, text: t2 } = renderWallet(store);
          await sendWithMenu(bot, chatId, t2, walletInline(a2));
        },
      },
    ],
  };
}

module.exports = { walletBlock };
