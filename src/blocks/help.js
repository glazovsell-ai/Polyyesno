const { sendWithMenu } = require("../telegram/send");

function helpBlock() {
  return {
    name: "help",
    handlers: [
      {
        name: "start",
        match: ({ kind, text }) => kind === "message" && text.startsWith("/start"),
        handle: async ({ bot, chatId }) => {
          await sendWithMenu(
            bot,
            chatId,
            "poly-arby запущен. Нижняя панель всегда доступна.\n\n" +
              "✅ Каркас + сканер: orderbook + fee-rate (CLOB).\n" +
              "1) Настр → 🗂 Рынки → добавь рынки (YES/NO token_id).\n" +
              "2) Запуск → ✅ Старт (SCAN) или 🔎 Scan once.\n" +
              "3) Запуск → 📈 Сигналы.\n\n" +
              "TRADE пока не реализован."
          );
        },
      },
      {
        name: "fallback",
        match: ({ text }) => text === "/help",
        handle: async ({ bot, chatId }) => {
          await sendWithMenu(
            bot,
            chatId,
            "Команды:\n" +
              "/start\n" +
              "/help\n" +
              "/mywallet\n" +
              "/setwallet 0x...\n" +
              "/run_on /run_off /status\n" +
              "/signals\n" +
              "/markets\n" +
              "/set /get"
          );
        },
      },
    ],
  };
}

module.exports = { helpBlock };
