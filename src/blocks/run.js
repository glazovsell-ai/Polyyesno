const { sendWithMenu } = require("../telegram/send");

function runInline(enabled) {
  return {
    reply_markup: {
      inline_keyboard: [
        [
          enabled
            ? { text: "⛔ Стоп", callback_data: "run:off" }
            : { text: "✅ Старт", callback_data: "run:on" },
          { text: "📊 Статус", callback_data: "run:status" },
        ],
        [
          { text: "🔎 Scan once", callback_data: "run:scan_once" },
          { text: "📈 Сигналы", callback_data: "run:signals" },
        ],
        [
          { text: "🧪 Режим: SCAN", callback_data: "run:mode_scan" },
          { text: "💥 Режим: TRADE", callback_data: "run:mode_trade" },
        ],
        [{ text: "🧹 Очистить сигналы", callback_data: "run:clear_signals" }],
      ],
    },
  };
}

function renderRun(store) {
  const st = store.get("run", { enabled: false, mode: "scan" });
  const s = st.enabled ? "✅ ВКЛ" : "⛔ ВЫКЛ";
  const mode = (st.mode || "scan").toUpperCase();

  const scan = store.get("scan", {});
  const last = scan?.last;
  let lastLine = "";
  if (last && last.ok) {
    const net = Number(last.netEdge);
    const sum = Number(last.sumAsk);
    const mk = last.marketName || scan.lastMarket || "";
    if (Number.isFinite(net) && Number.isFinite(sum)) {
      lastLine = `\nПоследний скан: ${mk}\nsum=${sum.toFixed(4)} net=${net.toFixed(6)}`;
    }
  }

  const mkCount = Array.isArray(store.get("markets", [])) ? store.get("markets", []).length : 0;
  const sigCount = Array.isArray(store.get("signals", [])) ? store.get("signals", []).length : 0;

  return {
    st,
    text:
      `🚀 Запуск\nСтатус: ${s}\nРежим: ${mode}\n` +
      `Рынков: ${mkCount}   Сигналов: ${sigCount}` +
      `${lastLine}\n\n` +
      `SCAN: работает (пуллит orderbook + fee-rate).\n` +
      `TRADE: пока не реализован (каркас).`,
  };
}

function renderSignals(store) {
  const arr = store.get("signals", []);
  const a = Array.isArray(arr) ? arr : [];
  if (!a.length) return "📈 Сигналы\n(пока пусто)";
  const top = a.slice(0, 10);
  const lines = top.map((s, i) => {
    const dt = new Date(s.ts).toISOString().replace("T", " ").slice(0, 19);
    return (
      `${i + 1}) ${dt}\n` +
      `   ${s.market}\n` +
      `   YES=${Number(s.yesAsk).toFixed(4)} NO=${Number(s.noAsk).toFixed(4)} sum=${Number(s.sumAsk).toFixed(4)}\n` +
      `   net=${Number(s.netEdge).toFixed(6)} fee=${Number(s.feeUsdc).toFixed(6)} buf=${Number(s.buffersUsdc).toFixed(6)}\n` +
      `   minSize≈${Number(s.minSize).toFixed(2)} feeBps(Y/N)=${s.yesFeeBps}/${s.noFeeBps} exp=${s.feeExponent}`
    );
  });
  return `📈 Сигналы (последние ${top.length} из ${a.length})\n\n` + lines.join("\n\n");
}

function runBlock({ store, log }) {
  return {
    name: "run",
    handlers: [
      {
        name: "menu",
        match: ({ kind, text }) => kind === "message" && text === "Запуск",
        handle: async ({ bot, chatId }) => {
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },

      // callbacks
      {
        name: "cb_on",
        match: ({ kind, text }) => kind === "callback" && text === "run:on",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("run", { ...(store.get("run", {})), enabled: true, ts: Date.now() });
          await answerCb("Запуск");
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },
      {
        name: "cb_off",
        match: ({ kind, text }) => kind === "callback" && text === "run:off",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("run", { ...(store.get("run", {})), enabled: false, ts: Date.now() });
          await answerCb("Остановлено");
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },
      {
        name: "cb_status",
        match: ({ kind, text }) => kind === "callback" && text === "run:status",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("OK");
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },
      {
        name: "cb_scan_once",
        match: ({ kind, text }) => kind === "callback" && text === "run:scan_once",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("scanOnce", Date.now());
          await answerCb("scan");
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },
      {
        name: "cb_signals",
        match: ({ kind, text }) => kind === "callback" && text === "run:signals",
        handle: async ({ bot, chatId, answerCb }) => {
          await answerCb("OK");
          const { st } = renderRun(store);
          await sendWithMenu(bot, chatId, renderSignals(store), runInline(!!st.enabled));
        },
      },
      {
        name: "cb_clear_signals",
        match: ({ kind, text }) => kind === "callback" && text === "run:clear_signals",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("signals", []);
          await answerCb("cleared");
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },
      {
        name: "cb_mode_scan",
        match: ({ kind, text }) => kind === "callback" && text === "run:mode_scan",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("run", { ...(store.get("run", {})), mode: "scan" });
          await answerCb("SCAN");
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },
      {
        name: "cb_mode_trade",
        match: ({ kind, text }) => kind === "callback" && text === "run:mode_trade",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("run", { ...(store.get("run", {})), mode: "trade" });
          await answerCb("TRADE (каркас)");
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },

      // compatibility commands
      {
        name: "run_on",
        match: ({ kind, text }) => kind === "message" && text === "/run_on",
        handle: async ({ bot, chatId }) => {
          store.set("run", { ...(store.get("run", {})), enabled: true, ts: Date.now() });
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },
      {
        name: "run_off",
        match: ({ kind, text }) => kind === "message" && text === "/run_off",
        handle: async ({ bot, chatId }) => {
          store.set("run", { ...(store.get("run", {})), enabled: false, ts: Date.now() });
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },
      {
        name: "status",
        match: ({ kind, text }) => kind === "message" && text === "/status",
        handle: async ({ bot, chatId }) => {
          const { st, text: t } = renderRun(store);
          await sendWithMenu(bot, chatId, t, runInline(!!st.enabled));
        },
      },

      // shortcuts
      {
        name: "signals",
        match: ({ kind, text }) => kind === "message" && text === "/signals",
        handle: async ({ bot, chatId }) => {
          const { st } = renderRun(store);
          await sendWithMenu(bot, chatId, renderSignals(store), runInline(!!st.enabled));
        },
      },
    ],
  };
}

module.exports = { runBlock };
