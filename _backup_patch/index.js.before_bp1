const { TG_TOKEN, DATA_FILE, LOG_LEVEL } = require("./config");
const { createLogger } = require("./utils/logger");
const { createStore } = require("./state/store");
const { createTgBot } = require("./telegram/bot");
const { sendWithMenu } = require("./telegram/send");
const { createRouter } = require("./telegram/router");
const { buildBlocks } = require("./blocks");
const { createScanWorker } = require("./worker/scanWorker");

async function main() {
  const log = createLogger(LOG_LEVEL);
  const store = createStore(DATA_FILE);

  const bot = createTgBot(TG_TOKEN);
  log.info("telegram bot started (polling)");

  // background worker (scan mode)
  const scanWorker = createScanWorker({ store, log, bot });
  scanWorker.start();

  const blocks = buildBlocks({ store, log });
  const router = createRouter(blocks);

  bot.on("message", async (msg) => {
    const chatId = msg.chat.id;
    const text = (msg.text || "").toString();

    // last chatId (for optional notifications)
    store.patch("meta", (p) => ({ ...(p || {}), lastChatId: chatId }));

    const ctx = {
      kind: "message",
      bot,
      chatId,
      text,
      store,
      log,
      send: (t, extra) => sendWithMenu(bot, chatId, t, extra),
      msg,
    };

    const handled = await router.route(ctx);
    if (!handled) {
      await ctx.send("Команда не распознана. /help");
    }
  });

  bot.on("callback_query", async (q) => {
    const chatId = q.message?.chat?.id;
    if (!chatId) return;
    const data = (q.data || "").toString();

    const ctx = {
      kind: "callback",
      bot,
      chatId,
      text: data,
      data,
      store,
      log,
      send: (t, extra) => sendWithMenu(bot, chatId, t, extra),
      msg: q.message,
      answerCb: async (text) => {
        try {
          await bot.answerCallbackQuery(q.id, text ? { text, show_alert: false } : {});
        } catch (e) {
          log.warn("answerCallbackQuery failed", e?.message || e);
        }
      },
    };

    const handled = await router.route(ctx);
    if (!handled) {
      await ctx.answerCb();
    }
  });

  bot.on("polling_error", (err) => {
    // eslint-disable-next-line no-console
    console.error("polling_error", err?.message || err);
  });
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});
