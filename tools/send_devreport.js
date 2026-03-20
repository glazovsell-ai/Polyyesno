const fs = require("fs");
const path = require("path");
const https = require("https");
const { TG_TOKEN, DATA_FILE } = require("../src/config");

function readJsonSafe(p, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}
function readTextSafe(p, fallback = "") {
  try {
    return fs.readFileSync(p, "utf8");
  } catch {
    return fallback;
  }
}
function toNum(v, d = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
function sendTelegram(chatId, text) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    });
    const req = https.request(
      {
        hostname: "api.telegram.org",
        path: `/bot${TG_TOKEN}/sendMessage`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) return resolve(data);
          reject(new Error(`telegram ${res.statusCode}: ${data}`));
        });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

(async () => {
  const root = process.cwd();
  const db = readJsonSafe(DATA_FILE || path.join(root, "data/db.json"), {});
  const chatId = db?.meta?.lastChatId;
  if (!chatId) {
    console.log("skip: no meta.lastChatId");
    process.exit(0);
  }

  const snap = readJsonSafe(path.join(root, "data/crypto15m_signal_snapshot.json"), {});
  const items = Array.isArray(snap?.items) ? snap.items : (Array.isArray(snap?.markets) ? snap.markets : []);
  const softTxt = readTextSafe(path.join(root, "data/crypto15m_observe_soft_report.txt"), "");
  const burstTxt = readTextSafe(path.join(root, "data/crypto15m_observe_burst_report.txt"), "");

  function pickLine(src, key) {
    const m = src.match(new RegExp(`^${key}=(.*)$`, "m"));
    return m ? m[1].trim() : "n/a";
  }

  let best = null;
  let bestSum = Infinity;
  for (const it of items) {
    const yesAsk = toNum(it.yesAsk ?? it.yes_ask, 999);
    const noAsk = toNum(it.noAsk ?? it.no_ask, 999);
    const sumAsk = yesAsk + noAsk;
    if (sumAsk < bestSum) {
      bestSum = sumAsk;
      best = it;
    }
  }

  const snapshotCount = items.length;
  const softRaw = pickLine(softTxt, "raw_arb_ticks");
  const softNear = pickLine(softTxt, "near_arb_ticks");
  const softDerail = pickLine(softTxt, "de_rail_ticks");
  const softMinSum = pickLine(softTxt, "min_sum_ask");
  const burstTicks = pickLine(burstTxt, "sampled_ticks");
  const burstRaw = pickLine(burstTxt, "raw_arb_ticks");
  const burstRail = pickLine(burstTxt, "rail_ticks");

  let bestBlock = "BEST WINDOW\nn/a";
  if (best) {
    const name = best.name || best.title || best.market || "unknown";
    const slug = best.market_slug || best.slug || "";
    const yesAsk = toNum(best.yesAsk ?? best.yes_ask, 0);
    const noAsk = toNum(best.noAsk ?? best.no_ask, 0);
    const sumAsk = yesAsk + noAsk;
    const gross = 1 - sumAsk;
    const score = best.score ?? "n/a";
    const near = best.near_live ?? best.nearLive ?? "n/a";
    const rail = best.rail_book ?? best.railBook ?? "n/a";
    bestBlock =
      `BEST WINDOW\n` +
      `${name}\n` +
      `${slug ? slug + "\n" : ""}` +
      `YES=${yesAsk.toFixed(4)}  NO=${noAsk.toFixed(4)}\n` +
      `SUM=${sumAsk.toFixed(4)}  GROSS=${gross.toFixed(4)}\n` +
      `SCORE=${score}  NEAR=${near}  RAIL=${rail}`;
  }

  const text =
    `🛠 DEV REPORT 5m\n` +
    `snapshot_count=${snapshotCount}\n` +
    `soft_raw=${softRaw}  soft_near=${softNear}  soft_derail=${softDerail}\n` +
    `soft_min_sum=${softMinSum}\n` +
    `burst_ticks=${burstTicks}  burst_raw=${burstRaw}  burst_rail=${burstRail}\n\n` +
    `${bestBlock}`;

  try {
    await sendTelegram(chatId, text);
    console.log("devreport_sent");
  } catch (e) {
    console.error("devreport_send_failed", e.message || e);
    process.exit(1);
  }
})();
