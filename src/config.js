// poly-arby config (override by env where possible)
const DEFAULT_TELEGRAM_TOKEN = "8725446051:AAEP9-iWA0EsuyYBF4yAMJeA28l1ZLBahPo";

module.exports = {
  TG_TOKEN: process.env.TG_TOKEN || DEFAULT_TELEGRAM_TOKEN,
  DATA_FILE: process.env.DATA_FILE || "data/db.json",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
};
