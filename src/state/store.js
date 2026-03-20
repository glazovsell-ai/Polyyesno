const fs = require("fs");
const path = require("path");

function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function readJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, "utf-8");
    if (!raw.trim()) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function writeJsonAtomic(filePath, obj) {
  ensureDir(filePath);
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", "utf-8");
  fs.renameSync(tmp, filePath);
}

function createStore(filePath) {
  let cache = readJson(filePath);
  let _saveTimer = null;

  function scheduleSave() {
    if (_saveTimer) return;
    _saveTimer = setTimeout(() => {
      _saveTimer = null;
      writeJsonAtomic(filePath, cache);
    }, 1000);
  }

  // Flush pending write on process exit (setTimeout may not fire in time)
  process.on("exit", () => {
    if (_saveTimer) {
      clearTimeout(_saveTimer);
      _saveTimer = null;
      writeJsonAtomic(filePath, cache);
    }
  });

  const get = (key, def = null) => {
    const v = cache[key];
    return v === undefined ? def : v;
  };

  const set = (key, val) => {
    cache[key] = val;
    scheduleSave();
  };

  const del = (key) => {
    if (key in cache) {
      delete cache[key];
      scheduleSave();
    }
  };

  const patch = (key, fn) => {
    const prev = get(key, {});
    const next = fn(prev);
    cache[key] = next;
    scheduleSave();
    return next;
  };

  return { get, set, del, patch };
}

module.exports = { createStore };
