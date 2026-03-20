const { sendWithMenu } = require("../telegram/send");

function defaultSettings() {
  return {
    minEdge: 0.003, // 0.3%
    maxUsdPerMarket: 50,
    maxNakedSec: 2,
    slippageBuffer: 0.002, // 0.2%
    feeBuffer: 0.0,

    scanIntervalMs: 1200,
    feeExponentDefault: 2,
    notifySignals: false,
  };
}

function clamp(n, lo, hi) {
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

function renderSettings(store) {
  const s = { ...defaultSettings(), ...(store.get("settings", {})) };
  store.set("settings", s); // ensure persisted with new defaults

  const t =
    `⚙️ Настройки\n` +
    `minEdge: ${s.minEdge}  (edge, доля)\n` +
    `slippageBuffer: ${s.slippageBuffer}\n` +
    `feeBuffer: ${s.feeBuffer}\n` +
    `maxUsdPerMarket: ${s.maxUsdPerMarket}\n` +
    `maxNakedSec: ${s.maxNakedSec}\n\n` +
    `scanIntervalMs: ${s.scanIntervalMs}\n` +
    `feeExponentDefault: ${s.feeExponentDefault}\n` +
    `notifySignals: ${s.notifySignals ? "ON" : "OFF"}\n\n` +
    `Команды (по желанию):\n` +
    `- /set minEdge 0.003\n` +
    `- /set maxUsdPerMarket 50\n` +
    `- /set maxNakedSec 2\n` +
    `- /get`;

  const inline = {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "🗂 Рынки", callback_data: "settings:markets" },
          { text: s.notifySignals ? "🔔 Notify: ON" : "🔕 Notify: OFF", callback_data: "settings:notify" },
        ],
        [
          { text: "edge -", callback_data: "settings:edge_dn" },
          { text: "edge +", callback_data: "settings:edge_up" },
          { text: "reset", callback_data: "settings:reset" },
        ],
        [
          { text: "⏱ interval -", callback_data: "settings:int_dn" },
          { text: "⏱ interval +", callback_data: "settings:int_up" },
          { text: "exp +", callback_data: "settings:exp_up" },
        ],
        [
          { text: "USD/market -", callback_data: "settings:usd_dn" },
          { text: "USD/market +", callback_data: "settings:usd_up" },
        ],
        [
          { text: "nakedSec -", callback_data: "settings:naked_dn" },
          { text: "nakedSec +", callback_data: "settings:naked_up" },
        ],
        [
          { text: "slip -", callback_data: "settings:slip_dn" },
          { text: "slip +", callback_data: "settings:slip_up" },
          { text: "feeB -", callback_data: "settings:feeb_dn" },
          { text: "feeB +", callback_data: "settings:feeb_up" },
        ],
      ],
    },
  };

  return { s, text: t, inline };
}

function settingsBlock({ store, log }) {
  return {
    name: "settings",
    handlers: [
      {
        name: "menu",
        match: ({ kind, text }) => kind === "message" && text === "Настр",
        handle: async ({ bot, chatId }) => {
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },

      // callbacks
      {
        name: "cb_edge_up",
        match: ({ kind, text }) => kind === "callback" && text === "settings:edge_up",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.minEdge = clamp(Number(s.minEdge) + 0.0005, 0, 0.05);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_edge_dn",
        match: ({ kind, text }) => kind === "callback" && text === "settings:edge_dn",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.minEdge = clamp(Number(s.minEdge) - 0.0005, 0, 0.05);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_usd_up",
        match: ({ kind, text }) => kind === "callback" && text === "settings:usd_up",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.maxUsdPerMarket = clamp(Number(s.maxUsdPerMarket) + 10, 1, 50000);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_usd_dn",
        match: ({ kind, text }) => kind === "callback" && text === "settings:usd_dn",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.maxUsdPerMarket = clamp(Number(s.maxUsdPerMarket) - 10, 1, 50000);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_naked_up",
        match: ({ kind, text }) => kind === "callback" && text === "settings:naked_up",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.maxNakedSec = clamp(Number(s.maxNakedSec) + 1, 0, 60);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_naked_dn",
        match: ({ kind, text }) => kind === "callback" && text === "settings:naked_dn",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.maxNakedSec = clamp(Number(s.maxNakedSec) - 1, 0, 60);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_slip_up",
        match: ({ kind, text }) => kind === "callback" && text === "settings:slip_up",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.slippageBuffer = clamp(Number(s.slippageBuffer) + 0.0005, 0, 0.05);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_slip_dn",
        match: ({ kind, text }) => kind === "callback" && text === "settings:slip_dn",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.slippageBuffer = clamp(Number(s.slippageBuffer) - 0.0005, 0, 0.05);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
        {
          name: "cb_feeb_dn",
          match: ({ kind, text }) => kind === "callback" && text === "settings:feeb_dn",
          handle: async ({ bot, chatId, answerCb }) => {
            store.patch("settings", (p) => {
              const s = { ...defaultSettings(), ...p };
              s.feeBuffer = clamp(Number(s.feeBuffer) - 0.0005, 0, 0.05);
              return s;
            });
            await answerCb("OK");
            const { text: t, inline } = renderSettings(store);
            await sendWithMenu(bot, chatId, t, inline);
          },
        },
      {
        name: "cb_feeb_up",
        
        match: ({ kind, text }) => kind === "callback" && text === "settings:feeb_up",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.feeBuffer = clamp(Number(s.feeBuffer) + 0.0005, 0, 0.05);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_notify",
        match: ({ kind, text }) => kind === "callback" && text === "settings:notify",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.notifySignals = !s.notifySignals;
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_int_up",
        match: ({ kind, text }) => kind === "callback" && text === "settings:int_up",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.scanIntervalMs = clamp(Number(s.scanIntervalMs) + 200, 250, 60000);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_int_dn",
        match: ({ kind, text }) => kind === "callback" && text === "settings:int_dn",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.scanIntervalMs = clamp(Number(s.scanIntervalMs) - 200, 250, 60000);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_exp_up",
        match: ({ kind, text }) => kind === "callback" && text === "settings:exp_up",
        handle: async ({ bot, chatId, answerCb }) => {
          store.patch("settings", (p) => {
            const s = { ...defaultSettings(), ...p };
            s.feeExponentDefault = clamp(Number(s.feeExponentDefault) + 1, 0, 5);
            return s;
          });
          await answerCb("OK");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
      {
        name: "cb_reset",
        match: ({ kind, text }) => kind === "callback" && text === "settings:reset",
        handle: async ({ bot, chatId, answerCb }) => {
          store.set("settings", defaultSettings());
          await answerCb("reset");
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },

      // text commands
      {
        name: "get",
        match: ({ kind, text }) => kind === "message" && text === "/get",
        handle: async ({ bot, chatId }) => {
          const s = store.get("settings", {});
          await sendWithMenu(bot, chatId, `settings:\n${JSON.stringify(s, null, 2)}`);
        },
      },
      {
        name: "set",
        match: ({ kind, text }) => kind === "message" && text.startsWith("/set "),
        handle: async ({ bot, chatId, text }) => {
          const parts = text.split(/\s+/).filter(Boolean);
          const key = parts[1];
          const valRaw = parts[2];
          if (!key || valRaw === undefined) {
            await sendWithMenu(bot, chatId, "Формат: /set <key> <value>");
            return;
          }
          const num = Number(valRaw);
          const val = Number.isFinite(num) ? num : valRaw;
          store.patch("settings", (prev) => ({ ...defaultSettings(), ...prev, [key]: val }));
          const { text: t, inline } = renderSettings(store);
          await sendWithMenu(bot, chatId, `OK. ${key}=${valRaw}`);
          await sendWithMenu(bot, chatId, t, inline);
        },
      },
    ],
  };
}

module.exports = { settingsBlock, defaultSettings, renderSettings };
