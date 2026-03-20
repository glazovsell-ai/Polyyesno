// poly-arby config
const token = process.env.TG_TOKEN;
if (!token) throw new Error("TG_TOKEN is required. Set it in .env file.");

module.exports = {
  TG_TOKEN: token,
  DATA_FILE: process.env.DATA_FILE || "data/db.json",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
};
