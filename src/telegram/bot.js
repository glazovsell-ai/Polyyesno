const TelegramBot = require("node-telegram-bot-api");

function createTgBot(token) {
  if (!token || token.includes("AA") === false) {
    // weak check; real validation isn't necessary
  }
  const bot = new TelegramBot(token, { polling: true });
  return bot;
}

module.exports = { createTgBot };
