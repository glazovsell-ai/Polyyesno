const levels = { error: 0, warn: 1, info: 2, debug: 3 };

function createLogger(level = "info") {
  const min = levels[level] ?? 2;
  const log = (lvl, ...args) => {
    if ((levels[lvl] ?? 2) <= min) {
      const ts = new Date().toISOString();
      // eslint-disable-next-line no-console
      console.log(`[${ts}] [${lvl.toUpperCase()}]`, ...args);
    }
  };
  return {
    error: (...a) => log("error", ...a),
    warn: (...a) => log("warn", ...a),
    info: (...a) => log("info", ...a),
    debug: (...a) => log("debug", ...a),
  };
}

module.exports = { createLogger };
