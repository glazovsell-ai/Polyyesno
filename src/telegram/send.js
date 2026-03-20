const { bottomKeyboard } = require("./keyboard");

async function sendWithMenu(bot, chatId, text, extra = {}) {
  // Telegram reply_markup can't include both reply keyboard and inline keyboard.
  // Reply keyboard persists on client until removed; so for inline keyboards we omit bottom keyboard.
  const base = bottomKeyboard();
  const hasInline = !!(extra.reply_markup && extra.reply_markup.inline_keyboard);

  const opts = { ...extra };
  if (!hasInline) {
    opts.reply_markup = extra.reply_markup || base.reply_markup;
  } else {
    opts.reply_markup = extra.reply_markup;
  }

  return bot.sendMessage(chatId, text, opts);
}

module.exports = { sendWithMenu };
