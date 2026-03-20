function bottomKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: "Мойкош" }, { text: "Запуск" }, { text: "Настр" }],
      ],
      resize_keyboard: true,
      is_persistent: true,
      one_time_keyboard: false,
    },
  };
}

module.exports = { bottomKeyboard };
