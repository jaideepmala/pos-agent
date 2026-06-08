"use strict";

class TelegramService {
  constructor({ bot }) {
    this.bot = bot;
  }

  sendMessage(chatId, text, options) {
    return this.bot.sendMessage(chatId, text, options);
  }
}

module.exports = {
  TelegramService,
};
